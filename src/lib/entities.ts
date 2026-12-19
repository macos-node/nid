// Decode and encode the NIP-19 forms (npub, nprofile, nevent, naddr…) and the
// `kind:pubkey:identifier` coordinate used in `a` tags.
import { decode, naddrEncode, neventEncode, nprofileEncode, npubEncode } from "nostr-tools/nip19";
import { getPublicKey } from "nostr-tools/pure";
import { kindName } from "./kinds";
import { toHex } from "./nostr";
import { normalizeRelay, type Filter } from "./relay";

export type Field = { label: string; value: string; hint?: string };
export type Decoded = { type: string; what: string; fields: Field[]; note?: string };
export type Result<T> = { ok: T } | { error: string };

const HEX64 = /^[0-9a-f]{64}$/i;
const CODE = /(?:npub|nprofile|note|nevent|naddr|nsec|ncryptsec)1[a-z\d]+/i;

const kindField = (kind: number): Field => ({ label: "kind", value: String(kind), hint: kindName(kind) });
const author = (pubkey: string): Field[] => [
  { label: "author", value: npubEncode(pubkey) },
  { label: "author hex", value: pubkey },
];
const relayFields = (relays: string[] = []): Field[] => relays.map((value) => ({ label: "relay", value }));

/** Replaceable kinds are one per author; addressable ones add an identifier. */
const replaceable = (k: number) => k === 0 || k === 3 || (k >= 10000 && k < 20000);
export const addressable = (k: number) => k >= 30000 && k < 40000;
export const hasAddress = (k: number) => replaceable(k) || addressable(k);

const COORDINATE = /^(\d+):([0-9a-f]{64}):(.*)$/is;

/** The first code in `s`, with the checks nostr-tools leaves out. */
function readCode(s: string): Result<ReturnType<typeof decode>> | null {
  const code = CODE.exec(s)?.[0];
  if (!code) return null;
  // bech32 may be all upper case, as QR codes have it, but never mixed.
  const lower = code === code.toUpperCase() ? code.toLowerCase() : code;
  let d: ReturnType<typeof decode>;
  try {
    d = decode(lower);
  } catch {
    return { error: "not a valid code: it may be mistyped or cut short" };
  }
  // nostr-tools checks the lengths inside the longer forms, but not of these.
  const bare = d.type === "nsec" ? d.data.length * 2 : typeof d.data === "string" ? d.data.length : 64;
  if (bare !== 64) return { error: `not a valid ${d.type}: it holds the wrong number of bytes` };
  return { ok: d };
}

/** What to ask relays for, and the relays the code itself names. */
export type Target = { filter: Filter; relays: string[] };

/** The event a code points at: a nevent, note, naddr, `a` tag or hex id. */
export function eventTarget(input: string): Result<Target> | null {
  const s = input.trim();
  if (!s) return null;
  const byId = (id: string, relays: string[] = []) => ({ ok: { filter: { ids: [id] }, relays: hints(relays) } });
  const byAddress = (kind: number, pubkey: string, identifier: string, relays: string[] = []) => ({
    ok: { filter: { kinds: [kind], authors: [pubkey], ...(addressable(kind) ? { "#d": [identifier] } : {}) }, relays: hints(relays) },
  });

  if (HEX64.test(s)) return byId(s.toLowerCase());
  const at = COORDINATE.exec(s);
  if (at) {
    const kind = Number(at[1]);
    return hasAddress(kind) ? byAddress(kind, at[2].toLowerCase(), at[3]) : { error: `kind ${at[1]} has no address` };
  }
  const read = readCode(s);
  if (!read) return { error: "paste an event, or a nevent, naddr or event id to fetch" };
  if ("error" in read) return read;
  const d = read.ok;
  if (d.type === "note") return byId(d.data);
  if (d.type === "nevent") return byId(d.data.id, d.data.relays);
  if (d.type === "naddr") return byAddress(d.data.kind, d.data.pubkey, d.data.identifier, d.data.relays);
  if (d.type === "nsec") return { error: "that is a secret key, not an event" };
  return { error: `${d.type} names a person, not an event` };
}

/** A code can name any number of relays, and any address: keep a few real ones. */
const hints = (relays: string[]) => [...new Set(relays.map(normalizeRelay).filter((r) => r !== null))].slice(0, 5);

/** Whatever was pasted: a bare code, a nostr: link, a web address holding one,
    a coordinate, or hex. */
export function decodeEntity(input: string): Result<Decoded> | null {
  const s = input.trim();
  if (!s) return null;

  if (HEX64.test(s)) {
    const hex = s.toLowerCase();
    return {
      ok: {
        type: "hex",
        what: "32 bytes of hex",
        fields: [
          { label: "as npub", value: npubEncode(hex) },
          { label: "as nevent", value: neventEncode({ id: hex }) },
        ],
        note: "Hex doesn't say what it is: a public key, an event id and a secret key all look the same.",
      },
    };
  }

  const at = COORDINATE.exec(s);
  if (at) return encodeAddress({ kind: at[1], author: at[2], identifier: at[3], relays: "" }, (naddr) => ({
    type: "a tag",
    what: "Address of a replaceable event",
    fields: [{ label: "naddr", value: naddr }, kindField(Number(at[1])), { label: "identifier", value: at[3] }, ...author(at[2].toLowerCase())],
  }));

  const code = CODE.exec(s)?.[0];
  if (!code) return { error: "nothing to decode here: paste an npub, nprofile, nevent, naddr or hex" };
  if (/^ncryptsec1/i.test(code)) {
    return { ok: { type: "ncryptsec", what: "Secret key, locked with a password", fields: [], note: "Nothing inside can be read without the password, and nid doesn't ask for it." } };
  }

  const read = readCode(code)!;
  if ("error" in read) return read;
  const d = read.ok;

  switch (d.type) {
    case "npub":
      return { ok: { type: "npub", what: "Public key", fields: [{ label: "hex", value: d.data }] } };
    case "nprofile":
      return { ok: { type: "nprofile", what: "Public key, with relays to find it on", fields: [
        { label: "npub", value: npubEncode(d.data.pubkey) },
        { label: "hex", value: d.data.pubkey },
        ...relayFields(d.data.relays),
      ] } };
    case "note":
      return { ok: { type: "note", what: "Event id", fields: [
        { label: "id", value: d.data },
        { label: "as nevent", value: neventEncode({ id: d.data }) },
      ], note: "note is an older form; nevent does the same and can carry relays." } };
    case "nevent":
      return { ok: { type: "nevent", what: "Event", fields: [
        { label: "id", value: d.data.id },
        ...(d.data.kind === undefined ? [] : [kindField(d.data.kind)]),
        ...(d.data.author ? author(d.data.author) : []),
        ...relayFields(d.data.relays),
      ] } };
    case "naddr": {
      const { kind, pubkey, identifier, relays } = d.data;
      return { ok: { type: "naddr", what: "Address of a replaceable event", fields: [
        kindField(kind),
        { label: "identifier", value: identifier },
        ...author(pubkey),
        { label: "a tag", value: `${kind}:${pubkey}:${identifier}` },
        ...relayFields(relays),
      ] } };
    }
    case "nsec":
      // Say whose it is; don't spell the secret out a second way.
      try {
        const hex = getPublicKey(d.data);
        return { ok: { type: "nsec", what: "Secret key", fields: [{ label: "npub", value: npubEncode(hex) }, { label: "npub hex", value: hex }], note: "This is a secret key: anyone who has it can post as this npub. nid hasn't stored it." } };
      } catch {
        return { error: "not a usable secret key" };
      }
    default:
      return { error: "a form nid doesn't know" };
  }
}

export const FORMS = ["nprofile", "nevent", "naddr"] as const;
export type Form = (typeof FORMS)[number];
/** As typed. `relays` is separated by spaces, commas or lines. */
export type Draft = { pubkey: string; id: string; kind: string; author: string; identifier: string; relays: string };
export const EMPTY_DRAFT: Draft = { pubkey: "", id: "", kind: "", author: "", identifier: "", relays: "" };

class Bad extends Error {}
const bytes = (s: string) => new TextEncoder().encode(s).length;

function readRelays(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    const url = normalizeRelay(raw);
    if (!url) throw new Bad(`not a relay address: ${raw}`);
    if (bytes(url) > 255) throw new Bad("a relay address is too long");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

function readKey(text: string, what: string): string {
  const hex = toHex(text);
  if (!hex) throw new Bad(`${what} is not an npub or hex`);
  return hex;
}

/** The encoder would wrap a larger kind round to another one. */
function readKind(text: string): number {
  const s = text.trim();
  if (!/^\d+$/.test(s) || Number(s) > 65535) throw new Bad("kind is a whole number from 0 to 65535");
  return Number(s);
}

function attempt<T>(f: () => T): Result<T> {
  try {
    return { ok: f() };
  } catch (e) {
    return { error: e instanceof Bad ? e.message : "could not be encoded" };
  }
}

function encodeAddress<T>(d: Pick<Draft, "kind" | "author" | "identifier" | "relays">, then: (naddr: string) => T): Result<T> {
  return attempt(() => {
    const kind = readKind(d.kind);
    if (!hasAddress(kind)) throw new Bad(`kind ${kind} has no address: only replaceable kinds do (0, 3, 10000–19999, 30000–39999)`);
    if (replaceable(kind) && d.identifier) throw new Bad(`kind ${kind} takes no identifier: there is only one per author`);
    if (bytes(d.identifier) > 255) throw new Bad("the identifier is too long: 255 bytes at most");
    return then(naddrEncode({ kind, pubkey: readKey(d.author, "author"), identifier: d.identifier, relays: readRelays(d.relays) }));
  });
}

/** `null` until the fields the form can't do without are filled in. */
export function encodeEntity(form: Form, d: Draft): Result<string> | null {
  if (form === "nprofile") {
    if (!d.pubkey.trim()) return null;
    return attempt(() => nprofileEncode({ pubkey: readKey(d.pubkey, "public key"), relays: readRelays(d.relays) }));
  }
  if (form === "nevent") {
    if (!d.id.trim()) return null;
    return attempt(() => {
      const id = d.id.trim().toLowerCase();
      if (!HEX64.test(id)) throw new Bad("event id is 64 hex digits");
      return neventEncode({
        id,
        relays: readRelays(d.relays),
        author: d.author.trim() ? readKey(d.author, "author") : undefined,
        kind: d.kind.trim() ? readKind(d.kind) : undefined,
      });
    });
  }
  if (!d.kind.trim() || !d.author.trim()) return null;
  return encodeAddress(d, (naddr) => naddr);
}
