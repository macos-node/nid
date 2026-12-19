# Changelog

## Unreleased

- New **tools** tab, for helpers when building Nostr apps. The first makes
  throwaway keys: nsec, npub and hex, each with a copy button. Nothing is saved.
- **Decode** reads an npub, nprofile, note, nevent, naddr, hex, or a link holding
  one. **Encode** makes an nprofile, nevent or naddr, with relay hints.
- **Inspect** takes an event as JSON, or fetches one by nevent, naddr or id. It
  lays it out, says whether the id and signature hold up and if not what is
  wrong, and shows which relays have it.

## 0.1.0 (2026-12-13)

First version: npub scan, blst republisher, nprofile publisher, and remembered
keys with the nsec in the OS keychain. Looking up an npub also shows it as hex,
and the other way round.

The tests pass on Linux, macOS and Windows. Only the macOS app has been opened
and used so far.
