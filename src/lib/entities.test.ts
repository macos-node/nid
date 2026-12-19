import { describe, expect, it } from "vitest";
import { nsecEncode } from "nostr-tools/nip19";
import { decodeEntity, EMPTY_DRAFT, encodeEntity, type Draft, type Form } from "./entities";
import { makeThrowaway } from "./throwaway";

const PK = "7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e";
const ID = "a889df6a387419ff204305f4c2d296ee328c3cd4f8b62f205648a541b4554dfb";
// Made with nak, so that this is checked against another implementation.
const NPUB = "npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg";
const NPROFILE = "nprofile1qqs8ul5ug253hlh3n75jne0a5xmjur4urfxpzst88cnegg6ds6ka7nspz4mhxue69uhhyetvv9ujumnxw4hxxtnc09aqzrthwden5te0dehhxtnvdakqyhxvae";
const NEVENT = "nevent1qqs23zwldgu8gx0lyppstaxz62twuv5v8n203d30ypty3f2pk325m7cpp4mhxue69uhkummn9ekx7mqzypl8a8zz4ydlauvl4y57tldpkuhqa0q6fsg5zee7y72zxnvx4h05u69r4q2";
const NEVENT_BARE = "nevent1qqs23zwldgu8gx0lyppstaxz62twuv5v8n203d30ypty3f2pk325m7cz5j8tn";
const NADDR = "naddr1qqg89sak094hxmmswqax6etvdaj8jqg4waehxw309aex2mrp0yhxuen4de3ju7re0gpzqln7n3p2jxl77x06j209lksmwtswhsdycy2pvulz09prfkr2mh6wqvzqqqr6q5mw4sg0";
/** A relay list: one per author, so its identifier is empty. */
const NADDR_LIST = "naddr1qqqqygr706wy92gmlmcel2ffuh76rdewp67p5nq3g9nnufu5ydxcdtwlfcpsgqqqyufq8ahnuj";
const D_TAG = "röyksopp:melody";
/** A correct checksum over 31 bytes: well formed, but not a key. */
const SHORT = "npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqkxnxjx";

const read = (s: string) => {
  const r = decodeEntity(s);
  if (!r || !("ok" in r)) throw new Error(`did not decode: ${JSON.stringify(r)}`);
  return r.ok;
};
const pairs = (s: string) => read(s).fields.map((f) => [f.label, f.value]);
const failed = (s: string) => {
  const r = decodeEntity(s);
  return r && "error" in r ? r.error : null;
};
const make = (form: Form, d: Partial<Draft>) => encodeEntity(form, { ...EMPTY_DRAFT, ...d });

describe("decode", () => {
  it("reads what nak writes", () => {
    expect(pairs(NPUB)).toEqual([["hex", PK]]);
    expect(pairs(NPROFILE)).toEqual([["npub", NPUB], ["hex", PK], ["relay", "wss://relay.nfunc.xyz"], ["relay", "wss://nos.lol"]]);
    expect(pairs(NEVENT)).toEqual([["id", ID], ["author", NPUB], ["author hex", PK], ["relay", "wss://nos.lol"]]);
    expect(pairs(NEVENT_BARE)).toEqual([["id", ID]]);
    expect(pairs(NADDR)).toEqual([
      ["kind", "31237"], ["identifier", D_TAG], ["author", NPUB], ["author hex", PK],
      ["a tag", `31237:${PK}:${D_TAG}`], ["relay", "wss://relay.nfunc.xyz"],
    ]);
  });
  it("finds a code in a link, and takes capitals", () => {
    for (const s of [`nostr:${NPUB}`, `https://njump.me/${NPUB}?x=1`, `  ${NPUB}\n`, NPUB.toUpperCase()]) {
      expect(pairs(s)).toEqual([["hex", PK]]);
    }
  });
  it("offers both readings of hex, and says it can't tell", () => {
    const d = read(PK.toUpperCase());
    expect(d.fields[0].value).toBe(NPUB);
    expect(d.note).toMatch(/public key, an event id and a secret key/);
  });
  it("turns an a tag into an naddr", () => {
    const naddr = read(`31237:${PK}:${D_TAG}`).fields[0].value;
    expect(pairs(naddr)).toEqual(pairs(NADDR).slice(0, -1));
    expect(failed(`1:${PK}:x`)).toMatch(/no address/);
  });
  it("says whose a secret key is without repeating it", () => {
    const k = makeThrowaway();
    const d = read(k.nsec);
    expect(d.fields.map((f) => f.value)).toEqual([k.npub, k.hex]);
    expect(JSON.stringify(d)).not.toContain(k.nsec);
    expect(failed(nsecEncode(new Uint8Array(32)))).toMatch(/not a usable secret key/);
  });
  it("refuses damage, wrong lengths and other text", () => {
    expect(decodeEntity("  ")).toBeNull();
    expect(failed(NEVENT.slice(0, -1))).toMatch(/mistyped/);
    expect(failed(NPUB.replace("10", "1O"))).toMatch(/mistyped/);
    expect(failed(SHORT)).toMatch(/wrong number of bytes/);
    expect(failed("hello")).toMatch(/nothing to decode/);
  });
});

describe("encode", () => {
  it("writes what nak writes", () => {
    const relays = "relay.nfunc.xyz, wss://nos.lol/\nwss://nos.lol";
    // Compared by content: nak puts the parts in another order, which is allowed.
    expect(pairs((make("nprofile", { pubkey: NPUB, relays }) as { ok: string }).ok)).toEqual(pairs(NPROFILE));
    expect(make("nevent", { id: ID })).toEqual({ ok: NEVENT_BARE });
    expect(pairs((make("nevent", { id: ID, author: PK, relays: "nos.lol" }) as { ok: string }).ok)).toEqual(pairs(NEVENT));
    const a = make("naddr", { kind: "31237", author: PK, identifier: D_TAG, relays: "relay.nfunc.xyz" }) as { ok: string };
    expect(pairs(a.ok)).toEqual(pairs(NADDR));
    const list = make("naddr", { kind: "10002", author: PK }) as { ok: string };
    expect(pairs(list.ok)).toEqual(pairs(NADDR_LIST));
  });
  it("keeps kind 0, which is easy to lose", () => {
    const e = make("nevent", { id: ID, kind: "0" }) as { ok: string };
    expect(pairs(e.ok)).toContainEqual(["kind", "0"]);
  });
  it("waits for what it needs", () => {
    expect(make("nprofile", {})).toBeNull();
    expect(make("nevent", { author: PK })).toBeNull();
    expect(make("naddr", { kind: "31237" })).toBeNull();
  });
  it("refuses what would encode to something else", () => {
    const error = (f: Form, d: Partial<Draft>) => (make(f, d) as { error: string }).error;
    expect(error("nevent", { id: ID, kind: "4294967296" })).toMatch(/0 to 65535/);
    expect(error("nevent", { id: ID, kind: "1.5" })).toMatch(/whole number/);
    expect(error("nevent", { id: NPUB })).toMatch(/64 hex/);
    expect(error("nevent", { id: ID, author: "me" })).toMatch(/author/);
    expect(error("nprofile", { pubkey: PK, relays: "https://nos.lol" })).toMatch(/not a relay/);
    expect(error("naddr", { kind: "1", author: PK })).toMatch(/no address/);
    expect(error("naddr", { kind: "10002", author: PK, identifier: "x" })).toMatch(/no identifier/);
    expect(error("naddr", { kind: "31237", author: PK, identifier: "é".repeat(128) })).toMatch(/too long/);
  });
});
