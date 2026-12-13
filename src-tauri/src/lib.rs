// nid — npub scan, event republisher and profile publisher for the n-suite.
//
// The webview talks to relays directly, as the blst and npub web apps do. Rust
// holds what a web page can't: the keychain, the remembered npubs, and signing.
// No command returns a secret key, and the only event Rust will sign is a kind:0
// it assembled itself (sign.rs).

mod secrets;
mod sign;
mod store;

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use sign::ProfileFields;
use store::{Config, Identity, Relays, Signer};

/// Serialises read-modify-write of the config file between commands.
#[derive(Default)]
struct ConfigLock(Mutex<()>);

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("no config directory available: {e}"))
}

fn update<T>(
    app: &AppHandle,
    lock: &ConfigLock,
    f: impl FnOnce(&mut Config) -> Result<T, String>,
) -> Result<T, String> {
    let _guard = lock.0.lock().unwrap_or_else(|e| e.into_inner());
    let dir = config_dir(app)?;
    let mut cfg = store::load(&dir)?;
    let out = f(&mut cfg)?;
    store::save(&dir, &cfg)?;
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppState {
    #[serde(flatten)]
    config: Config,
    /// `null` when the OS credential store is healthy, else why it is not.
    keychain_error: Option<String>,
    /// Where the settings file is on this machine, shown in Keys.
    config_path: String,
}

#[tauri::command]
fn load_state(app: AppHandle) -> Result<AppState, String> {
    let dir = config_dir(&app)?;
    Ok(AppState {
        config: store::load(&dir)?,
        config_path: store::config_path(&dir).display().to_string(),
        keychain_error: secrets::store_available().err(),
    })
}

// The commands that reach the keychain are `async` so they run off the main
// thread: the OS may answer with a modal prompt, and blocking the main thread
// behind one freezes the webview (learned in nchat).

/// Remember a key. `key` is an nsec (stored in the keychain) or an npub / hex
/// pubkey (remembered without a key). Adding the nsec for an npub already on the
/// list upgrades that entry. A bare 64-char hex string is read as a *public* key.
#[tauri::command]
async fn add_identity(
    app: AppHandle,
    lock: State<'_, ConfigLock>,
    key: String,
    label: String,
) -> Result<Identity, String> {
    let key = key.trim();
    let label = label.trim().to_string();
    let (npub, pubkey, signer) = if key.starts_with("nsec1") {
        let (nsec, npub, pubkey) = sign::parse_secret(key)?;
        secrets::put(&npub, &nsec)?;
        (npub, pubkey, Signer::Keychain)
    } else {
        let (npub, pubkey) = sign::parse_public(key)?;
        (npub, pubkey, Signer::None)
    };

    update(&app, &lock, |cfg| {
        cfg.active = Some(pubkey.clone());
        if let Some(known) = cfg.identities.iter_mut().find(|i| i.pubkey == pubkey) {
            if signer == Signer::Keychain {
                known.signer = signer;
            }
            if !label.is_empty() {
                known.label = label;
            }
            return Ok(known.clone());
        }
        let identity = Identity { npub, pubkey, label, signer };
        cfg.identities.push(identity.clone());
        Ok(identity)
    })
}

#[tauri::command]
fn rename_identity(
    app: AppHandle,
    lock: State<'_, ConfigLock>,
    pubkey: String,
    label: String,
) -> Result<(), String> {
    update(&app, &lock, |cfg| cfg.rename(&pubkey, &label))
}

/// Forget an npub, config first then key: an orphaned keychain entry is
/// harmless, a listed identity whose key vanished is not.
#[tauri::command]
async fn remove_identity(
    app: AppHandle,
    lock: State<'_, ConfigLock>,
    pubkey: String,
) -> Result<(), String> {
    let removed = update(&app, &lock, |cfg| {
        let at = cfg
            .identities
            .iter()
            .position(|i| i.pubkey == pubkey)
            .ok_or("no such npub")?;
        let removed = cfg.identities.remove(at);
        if cfg.active.as_deref() == Some(pubkey.as_str()) {
            cfg.active = None;
        }
        Ok(removed)
    })?;
    match removed.signer {
        Signer::Keychain => secrets::delete(&removed.npub),
        Signer::None => Ok(()),
    }
}

#[tauri::command]
fn set_active(
    app: AppHandle,
    lock: State<'_, ConfigLock>,
    pubkey: Option<String>,
) -> Result<(), String> {
    update(&app, &lock, |cfg| {
        if let Some(pk) = &pubkey {
            if !cfg.identities.iter().any(|i| &i.pubkey == pk) {
                return Err("no such npub".into());
            }
        }
        cfg.active = pubkey;
        Ok(())
    })
}

#[tauri::command]
fn set_relays(app: AppHandle, lock: State<'_, ConfigLock>, relays: Relays) -> Result<(), String> {
    let all = [&relays.read, &relays.blst_targets, &relays.profile_targets];
    if let Some(bad) = all
        .into_iter()
        .flatten()
        .find(|u| !u.starts_with("wss://") && !u.starts_with("ws://"))
    {
        return Err(format!("not a relay address: {bad}"));
    }
    update(&app, &lock, |cfg| {
        cfg.relays = relays;
        Ok(())
    })
}

/// Build and sign a kind:0 that replaces `base`, changing only `fields`.
#[tauri::command]
async fn sign_profile(
    app: AppHandle,
    pubkey: String,
    base: Option<Value>,
    fields: ProfileFields,
) -> Result<Value, String> {
    let cfg = store::load(&config_dir(&app)?)?;
    let identity = cfg
        .identities
        .iter()
        .find(|i| i.pubkey == pubkey)
        .ok_or("no such npub")?;
    sign::sign_profile(identity, base, &fields)
}

/// One expansion only: the macro embeds a symbol that can't be defined twice.
fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The settings file must stay in each OS's usual config folder, where nchat
    /// and gtrack keep theirs. Checks the rule for whichever OS runs the test.
    #[test]
    fn settings_live_in_the_platform_config_folder() {
        let app = tauri::test::mock_builder()
            .build(context())
            .unwrap();
        let dir = app.path().app_config_dir().unwrap();
        let var = |k: &str| std::env::var_os(k).map(PathBuf::from);
        let base = if cfg!(target_os = "macos") {
            var("HOME").unwrap().join("Library/Application Support")
        } else if cfg!(windows) {
            var("APPDATA").unwrap()
        } else {
            var("XDG_CONFIG_HOME").unwrap_or_else(|| var("HOME").unwrap().join(".config"))
        };
        assert_eq!(dir, base.join("uk.fizx.nid"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(ConfigLock::default())
        .invoke_handler(tauri::generate_handler![
            load_state,
            add_identity,
            rename_identity,
            remove_identity,
            set_active,
            set_relays,
            sign_profile,
        ])
        .run(context())
        .expect("error while running tauri application");
}
