import { npubEncode, nsecEncode } from "nostr-tools/nip19";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

/** A key for testing with. It is made in this window and lives only in it: never
    in the keychain, the settings file or Rust, so no stored key is involved. */
export type ThrowawayKey = { nsec: string; npub: string; hex: string };

export function makeThrowaway(): ThrowawayKey {
  const secret = generateSecretKey();
  const hex = getPublicKey(secret);
  return { nsec: nsecEncode(secret), npub: npubEncode(hex), hex };
}
