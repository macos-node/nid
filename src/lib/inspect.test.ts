import { afterEach, describe, expect, it, vi } from "vitest";
import { decode } from "nostr-tools/nip19";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { eventTarget } from "./entities";
import { best, check, codeFor, compare, parseEvent, parseEventText, when } from "./inspect";
import { lookup, type Answer, type NostrEvent } from "./relay";

// The example in `nak verify --help`: signed by another implementation.
const NAK = '{"id":"a889df6a387419ff204305f4c2d296ee328c3cd4f8b62f205648a541b4554dfb","pubkey":"c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5","created_at":1698623783,"kind":1,"tags":[],"content":"hello from the nostr army knife","sig":"84876e1ee3e726da84e5d195eb79358b2b3eaa4d9bd38456fde3e8a2af3f1cd4cda23f23fda454869975b3688797d4c66e12f4c51c1b43c6d2997c5e61865661"}';
const read = (raw: unknown): NostrEvent => {
  const r = parseEvent(raw);
  if (!("ok" in r)) throw new Error(r.error);
  return r.ok;
};
const error = (raw: unknown) => (parseEvent(raw) as { error: string }).error;
const key = generateSecretKey();
const sign = (over: { kind?: number; tags?: string[][]; content?: string; created_at?: number } = {}) =>
  read(JSON.parse(JSON.stringify(finalizeEvent({ kind: 1, tags: [], content: "x", created_at: 1000, ...over }, key))));
const nak = read(JSON.parse(NAK));

describe("reading an event", () => {
  it("takes it bare, or as it travels", () => {
    expect(parseEventText(NAK)).toEqual({ ok: nak });
    expect(parseEventText(`["EVENT",${NAK}]`)).toEqual({ ok: nak });
    expect(parseEventText(`["EVENT","sub",${NAK}]`)).toEqual({ ok: nak });
  });
  it("says which part is wrong", () => {
    expect(parseEventText(NAK.slice(0, -5))).toHaveProperty("error");
    expect(error({ ...nak, pubkey: nak.pubkey.toUpperCase() })).toMatch(/pubkey/);
    expect(error({ ...nak, kind: "1" })).toMatch(/kind/);
    expect(error({ ...nak, created_at: 1.5 })).toMatch(/created_at/);
    expect(error({ ...nak, tags: [["e", 1]] })).toMatch(/tags/);
    expect(error({ ...nak, sig: "00" })).toMatch(/sig/);
    expect(error(["EOSE", "x"])).toMatch(/not an event/);
    expect(error(["EVENT"])).toMatch(/not an event/);
  });
});

describe("checking an event", () => {
  it("accepts a sound one", () => {
    expect(check(nak).state).toBe("valid");
    expect(check(sign({ tags: [["t", "é\n\""]], content: "\u2028 ✓" })).state).toBe("valid");
  });
  it("tells the faults apart, even after the sound one was checked", () => {
    expect(check(nak).state).toBe("valid");
    expect(check({ ...nak, content: "changed" }).text).toMatch(/changed since/);
    expect(check({ ...nak, id: "0".repeat(64) }).text).toMatch(/id is wrong/);
    expect(check({ ...nak, id: "" }).text).toMatch(/no id/);
    expect(check({ ...nak, sig: sign().sig }).text).toMatch(/isn't this author's/);
    expect(check({ ...nak, sig: "" }).state).toBe("unsigned");
    expect(check({ ...nak, sig: "", content: "changed" }).state).toBe("bad");
  });
});

describe("what to fetch", () => {
  const at = (s: string) => (eventTarget(s) as { ok: unknown }).ok;
  it("reads ids and addresses, with the relays they name", () => {
    expect(at(nak.id)).toEqual({ filter: { ids: [nak.id] }, relays: [] });
    expect(at(codeFor(nak, ["wss://nos.lol"])!.value)).toEqual({ filter: { ids: [nak.id] }, relays: ["wss://nos.lol"] });
    const r = sign({ kind: 31237, tags: [["d", "a:b"]] });
    const want = { filter: { kinds: [31237], authors: [r.pubkey], "#d": ["a:b"] }, relays: [] };
    expect(at(codeFor(r, [])!.value)).toEqual(want);
    expect(at(`31237:${r.pubkey}:a:b`)).toEqual(want);
    // One per author: asking for an empty d tag would find nothing.
    expect(at(`10002:${r.pubkey}:`)).toEqual({ filter: { kinds: [10002], authors: [r.pubkey] }, relays: [] });
  });
  it("keeps only a few real relays from a code", () => {
    const many = Array.from({ length: 3 }, (_, i) => `wss://r${i}.example`);
    const code = codeFor(nak, ["https://not.a.relay", ...many])!.value;
    expect((decode(code as `nevent1${string}`).data as { relays: string[] }).relays).toHaveLength(3);
    expect((at(code) as { relays: string[] }).relays).toEqual(many.slice(0, 2));
  });
  it("refuses people and secrets", () => {
    expect(eventTarget("npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg")).toEqual({ error: "npub names a person, not an event" });
    expect(eventTarget(`1:${nak.pubkey}:`)).toHaveProperty("error");
    expect(eventTarget("hello")).toHaveProperty("error");
  });
});

describe("comparing relays", () => {
  const old = sign({ kind: 0, created_at: 1 });
  const now = sign({ kind: 0, created_at: 2 });
  const forged = { ...now, created_at: 3 };
  const from = (event?: NostrEvent): Answer => ({ url: "wss://a", status: "answered", event });
  it("shows the newest sound copy", () => {
    expect(best([from(old), from(forged), from(now), from()])).toBe(now);
    expect(best([from(forged)])).toBe(forged);
    expect(best([from()])).toBeNull();
  });
  it("says how each compares", () => {
    const text = (a: Answer) => compare(a, now).text;
    expect([from(now), from(old), from(forged), from()].map(text)).toEqual(["has it", "has an older version", "sent a copy that isn't valid", "doesn't have it"]);
    expect(text({ url: "", status: "failed", detail: "no answer" })).toBe("no answer");
  });
});

describe("asking a relay", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A relay that answers the request with these frames. */
  const relay = (...frames: unknown[]) =>
    vi.stubGlobal("WebSocket", class {
      onopen?: () => void;
      onmessage?: (m: { data: string }) => void;
      onclose?: () => void;
      constructor() { queueMicrotask(() => this.onopen?.()); }
      send() { for (const f of frames) this.onmessage?.({ data: JSON.stringify(f) }); }
      close() { this.onclose?.(); }
    });
  const asEvent = (raw: unknown) => { const r = parseEvent(raw); return "ok" in r ? r.ok : null; };
  const ask = (signal = new AbortController().signal) => lookup("wss://a", { ids: [nak.id] }, asEvent, signal);

  it("takes only the event it asked for", async () => {
    relay(["EVENT", "inspect", sign()], ["EVENT", "inspect", { id: nak.id }], ["EVENT", "other", nak], ["EOSE", "inspect"]);
    expect(await ask()).toEqual({ url: "wss://a", status: "answered", detail: undefined });
    relay(["EVENT", "inspect", nak], ["EOSE", "inspect"]);
    expect((await ask()).event).toEqual(nak);
  });
  it("passes on a refusal, and stops when told", async () => {
    relay(["CLOSED", "inspect", "auth-required: log in"]);
    expect(await ask()).toMatchObject({ status: "failed", detail: "auth-required: log in" });
    relay();
    const ctl = new AbortController();
    const pending = ask(ctl.signal);
    ctl.abort();
    expect(await pending).toMatchObject({ status: "failed", detail: "stopped" });
  });
});

it("doesn't choke on an impossible date", () => {
  expect(when(Number.MAX_SAFE_INTEGER)).toMatch(/not a usable date/);
  expect(when(5000, 1000)).toMatch(/in the future/);
  expect(when(1000, 1000)).not.toMatch(/future/);
});
