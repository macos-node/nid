import { invoke, isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { NostrEvent } from "./relay";

export type Identity = {
  npub: string;
  /** Hex public key; also the identity's handle. */
  pubkey: string;
  label: string;
  /** Where signatures come from. A remote signer will be a third value. */
  signer: "none" | "keychain";
};

export type Relays = { read: string[]; blstTargets: string[]; profileTargets: string[] };

export type AppState = {
  identities: Identity[];
  active: string | null;
  relays: Relays;
  keychainError: string | null;
  /** The settings file on this machine. */
  configPath: string;
};

export type ProfileFields = { picture: string; about: string; website: string };

export const api = {
  loadState: () => invoke<AppState>("load_state"),
  addIdentity: (key: string, label: string) => invoke<Identity>("add_identity", { key, label }),
  renameIdentity: (pubkey: string, label: string) => invoke<void>("rename_identity", { pubkey, label }),
  removeIdentity: (pubkey: string) => invoke<void>("remove_identity", { pubkey }),
  setActive: (pubkey: string | null) => invoke<void>("set_active", { pubkey }),
  setRelays: (relays: Relays) => invoke<void>("set_relays", { relays }),
  signProfile: (pubkey: string, base: NostrEvent | null, fields: ProfileFields) =>
    invoke<NostrEvent>("sign_profile", { pubkey, base, fields }),
};

/** `npm run dev` in a plain browser has no Rust side: relays still work, keys don't. */
export const inApp = isTauri();

export function openExternal(url: string) {
  if (inApp) void openUrl(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}
