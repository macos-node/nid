// Read an event someone pasted or a relay sent, and say whether it is sound.
import { naddrEncode, neventEncode } from "nostr-tools/nip19";
import { getEventHash, verifyEvent } from "nostr-tools/pure";
import { addressable, hasAddress, type Result } from "./entities";
import { isNewer, type Answer, type NostrEvent } from "./relay";

/** `id` and `sig` are empty when the event came without them. */
export function parseEvent(raw: unknown): Result<NostrEvent> {
  // As it travels: ["EVENT", {…}] to a relay, ["EVENT", "sub", {…}] from one.
  if (Array.isArray(raw)) {
    const inner = raw[0] === "EVENT" ? raw[raw.length - 1] : undefined;
    return inner && typeof inner === "object" && !Array.isArray(inner) ? parseEvent(inner) : { error: "a list, not an event" };
  }
  if (!raw || typeof raw !== "object") return { error: "not an event" };
  const e = raw as Record<string, unknown>;
  const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const hex = (v: unknown, n: number): v is string => typeof v === "string" && v.length === n && /^[0-9a-f]+$/.test(v);

  if (!hex(e.pubkey, 64)) return { error: "pubkey should be 64 lower-case hex digits" };
  if (!whole(e.kind) || e.kind > 65535) return { error: "kind should be a whole number from 0 to 65535" };
  if (!whole(e.created_at)) return { error: "created_at should be a time in whole seconds" };
  if (typeof e.content !== "string") return { error: "content should be text" };
  if (!Array.isArray(e.tags) || !e.tags.every((t) => Array.isArray(t) && t.every((v) => typeof v === "string"))) {
    return { error: "tags should be lists of text" };
  }
  if (e.id !== undefined && e.id !== "" && !hex(e.id, 64)) return { error: "id should be 64 lower-case hex digits" };
  if (e.sig !== undefined && e.sig !== "" && !hex(e.sig, 128)) return { error: "sig should be 128 lower-case hex digits" };
  return {
    ok: {
      id: (e.id as string) || "",
      pubkey: e.pubkey,
      created_at: e.created_at,
      kind: e.kind,
      tags: e.tags as string[][],
      content: e.content,
      sig: (e.sig as string) || "",
    },
  };
}

export function parseEventText(text: string): Result<NostrEvent> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: "not complete JSON: some of it may be missing" };
  }
  return parseEvent(raw);
}

export type Verdict = { state: "valid" | "unsigned" | "bad"; text: string };

export function check(ev: NostrEvent): Verdict {
  const { pubkey, created_at, kind, tags, content, sig } = ev;
  const id = getEventHash({ pubkey, created_at, kind, tags, content });
  const idOk = ev.id === id;
  if (!sig) {
    return ev.id && !idOk
      ? { state: "bad", text: "no signature, and the id doesn't match the contents" }
      : { state: "unsigned", text: "not signed, so nothing shows who wrote it" };
  }
  // A new object each time: verifyEvent remembers its answer on the one it is
  // given. With the id worked out here, this tests the signature alone.
  const signed = verifyEvent({ id, pubkey, created_at, kind, tags, content, sig });
  if (signed && idOk) return { state: "valid", text: "id and signature match" };
  if (signed) return { state: "bad", text: ev.id ? "signed correctly, but the id is wrong" : "signed correctly, but it has no id" };
  if (idOk) return { state: "bad", text: "the signature isn't this author's" };
  return { state: "bad", text: "changed since it was signed: neither id nor signature match" };
}

/** The copy to show: a sound one before a newer unsound one. */
export function best(answers: Answer[]): NostrEvent | null {
  const events = answers.flatMap((a) => (a.event ? [a.event] : []));
  const sound = events.filter((e) => check(e).state === "valid");
  return (sound.length ? sound : events).reduce<NostrEvent | null>((b, e) => (isNewer(e, b) ? e : b), null);
}

/** How one relay's answer compares with the event on show. */
export function compare(a: Answer, shown: NostrEvent | null): { dot: "waiting" | "on" | "off" | "err"; text: string } {
  if (a.status === "asking") return { dot: "waiting", text: "asking…" };
  if (!a.event) return a.status === "failed" ? { dot: "err", text: a.detail ?? "failed" } : { dot: "off", text: "doesn't have it" };
  if (check(a.event).state !== "valid") return { dot: "err", text: "sent a copy that isn't valid" };
  if (shown && a.event.id !== shown.id) return { dot: "waiting", text: "has an older version" };
  return { dot: "on", text: "has it" };
}

/** A code for the event: its address if it can be replaced, else the event itself. */
export function codeFor(ev: NostrEvent, relays: string[]): { label: "naddr" | "nevent"; value: string } | null {
  const some = relays.slice(0, 3);
  try {
    if (hasAddress(ev.kind)) {
      const identifier = addressable(ev.kind) ? (ev.tags.find((t) => t[0] === "d")?.[1] ?? "") : "";
      return { label: "naddr", value: naddrEncode({ kind: ev.kind, pubkey: ev.pubkey, identifier, relays: some }) };
    }
    return ev.id ? { label: "nevent", value: neventEncode({ id: ev.id, author: ev.pubkey, kind: ev.kind, relays: some }) } : null;
  } catch {
    return null;
  }
}

/** Local time, or a word on why there isn't one. */
export function when(ts: number, now = Date.now() / 1000): string {
  const d = new Date(ts * 1000);
  if (Number.isNaN(d.getTime())) return "not a usable date";
  // A few minutes ahead is an ordinary clock difference.
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }) + (ts > now + 600 ? " · in the future" : "");
}
