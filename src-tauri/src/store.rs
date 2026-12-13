// On-disk configuration: remembered npubs and the relay lists. Plain JSON,
// public halves only — the matching nsec, when there is one, is in the OS
// keychain (secrets.rs).

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Where signatures for an identity come from. The remote signer (NIP-46 via
/// nsign, approvals in nbridge) becomes a third variant here, and a second arm
/// in sign.rs; nothing else needs to know.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Signer {
    /// Remembered npub with no key: can be scanned and republished, not signed for.
    None,
    Keychain,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub npub: String,
    /// Hex public key — the form filters use. Doubles as the identity's handle.
    pub pubkey: String,
    pub label: String,
    pub signer: Signer,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Relays {
    /// Shared by all three sections: what npub scans, blst ingests from and
    /// nprofile retrieves from.
    pub read: Vec<String>,
    pub blst_targets: Vec<String>,
    pub profile_targets: Vec<String>,
}

fn urls(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

impl Default for Relays {
    fn default() -> Self {
        Self {
            read: urls(&[
                "wss://relay.nfunc.xyz",
                "wss://nos.lol",
                "wss://relay.primal.net",
                "wss://relay.damus.io",
            ]),
            blst_targets: urls(&["wss://git.upleb.uk"]),
            profile_targets: urls(&[
                "wss://relay.nfunc.xyz",
                "wss://nos.lol",
                "wss://relay.primal.net",
                "wss://relay.damus.io",
            ]),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub identities: Vec<Identity>,
    /// Hex pubkey of the selected identity.
    pub active: Option<String>,
    pub relays: Relays,
}

impl Config {
    /// An empty label clears it, and the popup falls back to showing the npub.
    pub fn rename(&mut self, pubkey: &str, label: &str) -> Result<(), String> {
        let known = self
            .identities
            .iter_mut()
            .find(|i| i.pubkey == pubkey)
            .ok_or("no such npub")?;
        known.label = label.trim().to_string();
        Ok(())
    }
}

/// `dir` is Tauri's per-OS config folder, the same choice as nchat and gtrack:
///   macOS    ~/Library/Application Support/uk.fizx.nid/
///   Linux    $XDG_CONFIG_HOME/uk.fizx.nid/ (default ~/.config)
///   Windows  %APPDATA%\uk.fizx.nid\
///
/// Debug builds keep their own config beside the release one; pairs with the
/// keychain split in secrets.rs.
pub fn config_path(dir: &Path) -> PathBuf {
    dir.join(if cfg!(debug_assertions) {
        "nid.dev.json"
    } else {
        "nid.json"
    })
}

/// A malformed file is an error rather than a silent reset, so the remembered
/// npubs are never quietly discarded.
pub fn load(dir: &Path) -> Result<Config, String> {
    let path = config_path(dir);
    if !path.exists() {
        return Ok(Config::default());
    }
    let raw =
        fs::read_to_string(&path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    serde_json::from_str(&raw).map_err(|e| format!("{} is malformed: {e}", path.display()))
}

/// Written beside and renamed over, so a crash mid-write leaves the old file.
pub fn save(dir: &Path, cfg: &Config) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let path = config_path(dir);
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&tmp, body)
        .and_then(|_| fs::rename(&tmp, &path))
        .map_err(|e| format!("could not write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_builds_use_a_separate_config_file() {
        let p = config_path(Path::new("/tmp"));
        assert_eq!(p.file_name().unwrap(), "nid.dev.json");
    }

    #[test]
    fn rename_changes_only_the_label() {
        let mut cfg = Config::default();
        cfg.identities.push(Identity {
            npub: "npub1x".into(),
            pubkey: "ab".into(),
            label: String::new(),
            signer: Signer::Keychain,
        });
        cfg.rename("ab", "  main ").unwrap();
        assert_eq!(cfg.identities[0].label, "main");
        assert_eq!(cfg.identities[0].signer, Signer::Keychain);
        cfg.rename("ab", "").unwrap();
        assert_eq!(cfg.identities[0].label, "");
        assert!(cfg.rename("cd", "x").is_err());
    }

    #[test]
    fn saved_config_loads_back() {
        let dir = std::env::temp_dir().join(format!("nid-test-{}", std::process::id()));
        let mut cfg = Config::default();
        cfg.identities.push(Identity {
            npub: "npub1x".into(),
            pubkey: "ab".into(),
            label: "test".into(),
            signer: Signer::Keychain,
        });
        save(&dir, &cfg).unwrap();
        let back = load(&dir).unwrap();
        assert_eq!(back.identities[0].signer, Signer::Keychain);
        assert_eq!(back.relays.read, cfg.relays.read);
        fs::remove_dir_all(&dir).unwrap();
    }
}
