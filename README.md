# nid

Nostr identity tool for the desktop, part of the
[n-suite](https://github.com/xjmzx/ndisc/blob/main/SUITE.md). It brings the
[npub](https://github.com/macos-node/npub.upleb.uk) and
[blst](https://github.com/macos-node/blst.upleb.uk) web apps into one window and
adds a profile publisher.

| Section | What it does | Needs a key |
|---|---|---|
| **npub** | Looks up a profile and counts every event each relay holds for it, by kind | no |
| **blst** | Republishes those events from the source relays to the target relays, filtered by kind | no |
| **nprofile** | Retrieves a profile, edits its picture, description and url, and publishes it | to edit; republishing unchanged needs none |
| **tools** | Makes throwaway keys for testing other apps, decodes and encodes nprofile, nevent and naddr codes, and inspects an event and its signature | no |

**Keys** (top right) lists remembered npubs. Choosing one fills in npub,
blst and nprofile. An npub can be remembered on its own, or with its nsec, which is stored
in the OS keychain.

## How it behaves

- **npub shows a key both ways.** Enter an npub or hex and the other appears
  beneath it, each with a copy button.
- **One read list.** The relays npub scans are the ones blst ingests from and
  nprofile retrieves from. blst and nprofile each have their own target list.
- **blst counts what a relay accepted**, not what was sent. It waits out
  rate limits, reconnects, and shows why events were refused.
- **nprofile keeps the fields it doesn't edit.** A profile (kind 0) is replaced
  whole, so nid merges the edit into the newest one it can find and checks for a
  newer one just before signing.
- **The nsec never goes back to the window.** It is read in Rust, only to sign a
  profile.

- **The inspector checks an event itself**, rather than trusting the relay it came
  from. Fetching asks the read relays and up to five named in the code.
- **Throwaway keys are never saved.** They are made in the window, shown in
  full, and forgotten when nid closes. They don't touch the keychain.

## Where settings are kept

| OS | Settings (npubs, labels, relay lists) | nsec |
|---|---|---|
| macOS | `~/Library/Application Support/uk.fizx.nid/nid.json` | Keychain |
| Linux | `~/.config/uk.fizx.nid/nid.json` (or under `$XDG_CONFIG_HOME`) | Secret Service |
| Windows | `%APPDATA%\uk.fizx.nid\nid.json` | Credential Manager |

The file is plain JSON and never holds an nsec. Keys shows its path.

## Develop

```bash
make deps
make dev
make check
npm test && (cd src-tauri && cargo test)
```

## Download

[Releases](https://github.com/macos-node/nid/releases) carry a `.deb` (Linux
x86_64), a `.dmg` (macOS, Apple silicon) and an installer for Windows x86_64.

They are unsigned. macOS blocks the first launch until you allow it under System
Settings, Privacy & Security, or run
`xattr -dr com.apple.quarantine /Applications/nid.app`. Windows may show a
SmartScreen warning.

## Install on macOS

```bash
./install.sh
```

Built with Tauri 2, React and Tailwind, [nostr-tools](https://github.com/nbd-wtf/nostr-tools)
and [rust-nostr](https://github.com/rust-nostr/nostr).
