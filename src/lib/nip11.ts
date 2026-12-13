// NIP-11 capability probe, from the blst web app: one HTTPS fetch per relay, cached.
import { useEffect, useState } from "react";

export interface Nip11Info {
  name?: string;
  software?: string;
  version?: string;
  supported_nips?: number[];
  limitation?: { auth_required?: boolean; payment_required?: boolean; restricted_writes?: boolean };
}

const cache = new Map<string, Promise<Nip11Info | null>>();

function probe(wsUrl: string): Promise<Nip11Info | null> {
  let p = cache.get(wsUrl);
  if (!p) {
    p = fetch(wsUrl.replace(/^ws/, "http"), {
      headers: { Accept: "application/nostr+json" },
      signal: AbortSignal.timeout(8000),
    })
      .then((r) => (r.ok ? (r.json() as Promise<Nip11Info>) : null))
      .catch(() => null);
    cache.set(wsUrl, p);
  }
  return p;
}

export function useNip11(wsUrl: string): Nip11Info | null {
  const [info, setInfo] = useState<Nip11Info | null>(null);
  useEffect(() => {
    let cancelled = false;
    void probe(wsUrl).then((v) => !cancelled && setInfo(v));
    return () => {
      cancelled = true;
    };
  }, [wsUrl]);
  return info;
}
