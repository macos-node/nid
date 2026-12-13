import { decode, npubEncode } from "nostr-tools/nip19";
import type { NostrEvent } from "./relay";

/** npub, nprofile or 64-char hex → hex pubkey. An nsec is never accepted here. */
export function toHex(input: string): string | null {
  const s = input.trim().replace(/^nostr:/, "");
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  try {
    const d = decode(s as `npub1${string}`) as { type: string; data: unknown };
    if (d.type === "npub") return d.data as string;
    if (d.type === "nprofile") return (d.data as { pubkey: string }).pubkey;
  } catch {
    /* not bech32 */
  }
  return null;
}

export function toNpub(hex: string): string {
  return npubEncode(hex);
}

/** The key's other form: hex for an npub, npub for a hex. An nprofile is neither, so it gets both. */
export function twins(input: string): { label: "npub" | "hex"; value: string }[] {
  const hex = toHex(input);
  if (!hex) return [];
  const typed = input.trim().replace(/^nostr:/, "").toLowerCase();
  return [
    { label: "npub" as const, value: toNpub(hex) },
    { label: "hex" as const, value: hex },
  ].filter((t) => t.value !== typed);
}

export function shortNpub(npub: string): string {
  return `${npub.slice(0, 10)}…${npub.slice(-6)}`;
}

export type Profile = {
  name?: string;
  display_name?: string;
  about?: string;
  picture?: string;
  website?: string;
  nip05?: string;
  lud16?: string;
};

/** A kind:0's content, with anything that isn't a string dropped from the fields we show. */
export function parseProfile(ev: NostrEvent | null): Profile | null {
  if (!ev) return null;
  try {
    const raw = JSON.parse(ev.content);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const out: Profile = {};
    for (const k of ["name", "display_name", "about", "picture", "website", "nip05", "lud16"] as const) {
      if (typeof raw[k] === "string" && raw[k]) out[k] = raw[k];
    }
    return out;
  } catch {
    return null;
  }
}

export function relativeTime(ts: number): string {
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 60) return `${Math.max(diff, 0)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function day(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}
