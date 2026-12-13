// Secret-key storage. Same boundary as nchat's secrets.rs: an nsec is written to
// the OS credential store and read back only inside Rust, at the moment an event
// is signed. It is never returned over IPC and never reaches the webview.
//
// The account name is the npub, so a person looking in Keychain Access can tell
// which entry is which, and importing the same key twice lands on one entry.

use keyring::{Entry, Error as KeyringError};

const SERVICE_RELEASE: &str = "uk.fizx.nid";
const SERVICE_DEV: &str = "uk.fizx.nid-dev";

/// Debug builds use their own keychain service, so `tauri dev` never reads,
/// overwrites or deletes a key the installed app holds.
fn service() -> &'static str {
    if cfg!(debug_assertions) {
        SERVICE_DEV
    } else {
        SERVICE_RELEASE
    }
}

fn entry(npub: &str) -> Result<Entry, String> {
    Entry::new(service(), npub).map_err(|e| match e {
        KeyringError::NoDefaultStore => {
            "no OS credential store available (on Linux, is a Secret Service \
             provider such as gnome-keyring running?)"
                .to_string()
        }
        other => format!("keychain unavailable: {other}"),
    })
}

pub fn put(npub: &str, nsec: &str) -> Result<(), String> {
    entry(npub)?
        .set_password(nsec)
        .map_err(|e| format!("could not write the key to the keychain: {e}"))
}

pub fn get(npub: &str) -> Result<String, String> {
    match entry(npub)?.get_password() {
        Ok(v) => Ok(v),
        Err(KeyringError::NoEntry) => {
            Err("the keychain holds no key for this npub — add its nsec again".to_string())
        }
        Err(e) => Err(format!("could not read the key from the keychain: {e}")),
    }
}

/// Missing is not an error: forgetting an npub should succeed even if its key
/// is already gone.
pub fn delete(npub: &str) -> Result<(), String> {
    match entry(npub)?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(e) => Err(format!("could not delete the key from the keychain: {e}")),
    }
}

/// Whether the credential store came up at all, so a broken keychain shows in
/// the UI rather than surfacing on the first save.
pub fn store_available() -> Result<(), String> {
    Entry::store_status().as_ref().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_builds_use_a_separate_keychain_service() {
        assert_eq!(service(), SERVICE_DEV);
        assert_ne!(service(), SERVICE_RELEASE);
    }

    /// Touches the real credential store (dev service, throwaway entry), so it
    /// only runs on request: `cargo test -- --ignored`. It guards the trap in
    /// SUITE.md where `keyring` silently falls back to an in-memory mock.
    #[test]
    #[ignore]
    fn keychain_round_trip() {
        let account = "npub1-nid-self-test";
        put(account, "not-a-real-key").unwrap();
        assert_eq!(get(account).unwrap(), "not-a-real-key");
        #[cfg(target_os = "macos")]
        {
            let out = std::process::Command::new("security")
                .args(["find-generic-password", "-s", SERVICE_DEV, "-a", account])
                .output()
                .unwrap();
            assert!(out.status.success(), "entry is not in the real Keychain");
        }
        #[cfg(target_os = "linux")]
        {
            let out = std::process::Command::new("secret-tool")
                .args(["lookup", "service", SERVICE_DEV, "username", account])
                .output()
                .unwrap();
            assert_eq!(out.stdout, b"not-a-real-key", "entry is not in the Secret Service");
        }
        #[cfg(windows)]
        {
            let out = std::process::Command::new("cmdkey").arg("/list").output().unwrap();
            let list = String::from_utf8_lossy(&out.stdout);
            assert!(list.contains(account), "entry is not in Credential Manager");
        }
        delete(account).unwrap();
        assert!(get(account).is_err());
    }
}
