import { describe, expect, it } from "vitest";
import { isNewer, nextUntil, normalizeRelay, type NostrEvent } from "./relay";
import { parseProfile, toHex, toNpub } from "./nostr";

const ev = (over: Partial<NostrEvent>): NostrEvent => ({
  id: "b", pubkey: "", created_at: 10, kind: 0, tags: [], content: "{}", sig: "", ...over,
});

describe("relay addresses", () => {
  it("adds wss and drops the trailing slash", () => {
    expect(normalizeRelay(" nos.lol/ ")).toBe("wss://nos.lol");
    expect(normalizeRelay("ws://localhost:7777")).toBe("ws://localhost:7777");
    expect(normalizeRelay("wss://a.b/path/")).toBe("wss://a.b/path");
  });
  it("refuses anything that isn't a relay", () => {
    for (const bad of ["", "https://nos.lol", "not a host"]) expect(normalizeRelay(bad)).toBeNull();
  });
});

describe("paging", () => {
  it("stays on the oldest second while it yields, then steps past it", () => {
    expect(nextUntil(100, 3)).toBe(100);
    expect(nextUntil(100, 0)).toBe(99);
  });
});

describe("profiles", () => {
  it("prefers the later event, then the lower id", () => {
    expect(isNewer(ev({ created_at: 11 }), ev({}))).toBe(true);
    expect(isNewer(ev({ id: "a" }), ev({}))).toBe(true);
    expect(isNewer(ev({ id: "c" }), ev({}))).toBe(false);
  });
  it("ignores non-string fields and bad JSON", () => {
    expect(parseProfile(ev({ content: '{"name":"x","picture":{"a":1}}' }))).toEqual({ name: "x" });
    expect(parseProfile(ev({ content: "nope" }))).toBeNull();
  });
});

describe("keys", () => {
  const hex = "7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e";
  it("round-trips npub and hex", () => {
    expect(toHex(toNpub(hex))).toBe(hex);
    expect(toHex(hex.toUpperCase())).toBe(hex);
  });
  it("rejects a typo and an nsec", () => {
    expect(toHex(toNpub(hex).slice(0, -1) + "x")).toBeNull();
    expect(toHex("nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5")).toBeNull();
  });
});
