import { describe, expect, it } from "vitest";
import { decode } from "nostr-tools/nip19";
import { getPublicKey } from "nostr-tools/pure";
import { toHex } from "./nostr";
import { makeThrowaway } from "./throwaway";

describe("throwaway keys", () => {
  it("gives three forms of one key", () => {
    const k = makeThrowaway();
    const d = decode(k.nsec as `nsec1${string}`);
    expect(d.type).toBe("nsec");
    expect(getPublicKey(d.data as Uint8Array)).toBe(k.hex);
    expect(toHex(k.npub)).toBe(k.hex);
  });
  it("never repeats", () => {
    expect(new Set(Array.from({ length: 50 }, () => makeThrowaway().nsec)).size).toBe(50);
  });
});
