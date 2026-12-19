# nid — notes for Claude

npub scan, event republisher and profile publisher. Tauri 2 · React. Read
[`ndisc/SUITE.md`](https://github.com/xjmzx/ndisc/blob/main/SUITE.md) first: it is
authoritative for anything shared across the suite.

## Shape

- `src/sections/` — one file per tab. All stay mounted so a blst run
  survives a tab change. `ToolsSection` holds developer helpers, one panel each.
- `src/lib/relay.ts` — all relay traffic, from the webview: `readRelay` (paged),
  `fetchLatest` (signature checked), `publishOne`, `Target` (long runs).
- `src-tauri/src/` — `secrets.rs` (keychain), `store.rs` (npubs, relay lists),
  `sign.rs` (kind 0 only).

## Rules

- **No IPC command returns a secret key, and none signs an arbitrary event.**
  `sign_profile` assembles the kind 0 in Rust.
- **Throwaway keys stay in the webview** (`lib/throwaway.ts`). They are the one
  nsec a window may hold, because nid never stores them. Don't add an IPC command
  for them, or a path from a stored key to the tools tab.
- **Never publish a kind 0 that wasn't merged into the newest one found.** It is
  replaceable: a dropped field is deleted everywhere.
- **Remote signing (nsign, approved in nbridge)** goes in as a third `Signer` in
  `store.rs` and a second arm in `sign()` in `sign.rs`. Kind 0 always asks for
  approval there, so expect a wait of up to 120 s.
- Debug builds use `nid.dev.json` and the `uk.fizx.nid-dev` keychain service.

## Departures from SUITE.md

Layout and tokens follow the blst and npub web apps, by request: the selected key
sits in the nav (their login button), not the footer, and the top bar is their
nav, not the three-zone panel. Themes, version chip and status rules are the suite's.

## Icon

`icon.svg` is a vector redraw of `Figma/svg/nid.svg`, which holds a 160 px bitmap
on an 865 canvas. If the master is re-exported as vectors on the 1024 grid, copy
it over and run `make icons`.

**This repo is public-facing.** Machine paths, server details and keys stay out.
