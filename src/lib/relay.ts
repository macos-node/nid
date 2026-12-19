// Relay traffic, straight from the webview over WebSocket — the same approach as
// the blst and npub web apps, with paging, acknowledgements and retries added.

import { verifyEvent } from "nostr-tools/pure";

export type NostrEvent = {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
};

export type ReadStatus = "off" | "connecting" | "on" | "eose" | "err";

const CONNECT_TIMEOUT = 8_000;
const IDLE_TIMEOUT = 15_000;
const PAGE = 500;

export function host(url: string): string {
  return url.replace(/^wss?:\/\//, "").replace(/\/$/, "");
}

/** Accepts a bare host or a ws(s) URL; null when it can't be a relay address. */
export function normalizeRelay(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `wss://${raw}`);
    if (u.protocol !== "wss:" && u.protocol !== "ws:") return null;
    if (!u.hostname) return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/$/, "")}${u.search}`;
  } catch {
    return null;
  }
}

/**
 * Where the next page starts. Relays cap a reply (often at 500), so history is
 * walked backwards with `until`. It is inclusive: staying on the oldest second
 * picks up events that share it, and stepping past it when a page brings
 * nothing new is what ends the walk.
 */
export function nextUntil(oldest: number, fresh: number): number {
  return fresh > 0 ? oldest : oldest - 1;
}

export type ReadOptions = {
  author: string;
  kinds?: number[];
  signal: AbortSignal;
  onEvent: (ev: NostrEvent) => void;
  onStatus: (status: ReadStatus, detail?: string) => void;
  /** Stay subscribed for new events once history is read. */
  live?: boolean;
  /** Stop paging after this many events. */
  max?: number;
};

/** Read everything one relay holds by an author, newest first. */
export function readRelay(url: string, o: ReadOptions): void {
  const { author, kinds, signal, onEvent, onStatus, live = false, max = 20_000 } = o;
  const base = { authors: [author], ...(kinds ? { kinds } : {}) };
  const startedAt = Math.floor(Date.now() / 1000);
  const seen = new Set<string>();
  let until: number | undefined;
  let fresh = 0;
  let received = 0;
  let oldest = Infinity;
  let page = 0;
  let history = true;
  let settled = false;
  let timer = 0;
  let ws: WebSocket;

  if (signal.aborted) return;

  const close = () => {
    window.clearTimeout(timer);
    try {
      ws?.close();
    } catch {
      /* already closed */
    }
  };
  const settle = (status: ReadStatus, detail?: string) => {
    if (settled || signal.aborted) return;
    settled = true;
    window.clearTimeout(timer);
    onStatus(status, detail);
  };
  const fail = (detail: string) => {
    // Something arrived before it went wrong: say so rather than discard it.
    settle("err", seen.size ? `${detail} — incomplete` : detail);
    close();
  };
  const arm = (ms: number, why: string) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fail(why), ms);
  };
  const request = () => {
    fresh = 0;
    received = 0;
    oldest = Infinity;
    page++;
    ws.send(JSON.stringify(["REQ", `nid-${page}`, { ...base, limit: PAGE, ...(until !== undefined ? { until } : {}) }]));
    arm(IDLE_TIMEOUT, "no answer");
  };

  signal.addEventListener("abort", close, { once: true });
  onStatus("connecting");
  try {
    ws = new WebSocket(url);
  } catch {
    settle("err", "bad address");
    return;
  }
  arm(CONNECT_TIMEOUT, "timed out connecting");

  ws.onopen = () => {
    if (signal.aborted) return close();
    onStatus("on");
    request();
  };
  ws.onerror = () => settle("err", seen.size ? "connection lost — incomplete" : "could not connect");
  ws.onclose = () => settle("err", seen.size ? "connection closed — incomplete" : "closed before answering");
  ws.onmessage = (m) => {
    if (signal.aborted) return;
    let msg: unknown;
    try {
      msg = JSON.parse(m.data as string);
    } catch {
      return;
    }
    if (!Array.isArray(msg)) return;

    if (msg[0] === "EVENT") {
      const ev = msg[2] as NostrEvent | undefined;
      if (history) {
        if (msg[1] !== `nid-${page}`) return;
        arm(IDLE_TIMEOUT, "stopped answering");
      }
      // Ignore anything that isn't what was asked for.
      if (!ev?.id || ev.pubkey !== author || typeof ev.created_at !== "number") return;
      if (kinds && !kinds.includes(ev.kind)) return;
      received++;
      oldest = Math.min(oldest, ev.created_at);
      if (seen.has(ev.id)) return;
      seen.add(ev.id);
      fresh++;
      onEvent(ev);
    } else if (msg[0] === "EOSE" && history && msg[1] === `nid-${page}`) {
      ws.send(JSON.stringify(["CLOSE", `nid-${page}`]));
      const capped = seen.size >= max;
      if (received > 0 && !capped) {
        until = nextUntil(oldest, fresh);
        request();
        return;
      }
      history = false;
      settle("eose", capped ? `stopped at ${max} events` : undefined);
      if (live) ws.send(JSON.stringify(["REQ", "nid-live", { ...base, since: startedAt }]));
      else close();
    } else if (msg[0] === "CLOSED" && history && msg[1] === `nid-${page}`) {
      fail(String(msg[2] || "relay refused the request"));
    }
  };
}

export type Latest = { event: NostrEvent | null; answered: string[]; failed: string[] };

/**
 * The newest event of one kind across relays, signature checked: what comes back
 * is shown as someone's profile and may be signed over, so a relay's word for it
 * isn't enough.
 */
export async function fetchLatest(
  urls: string[],
  author: string,
  kind: number,
  signal: AbortSignal,
  onFound?: (ev: NostrEvent) => void,
): Promise<Latest> {
  let best: NostrEvent | null = null;
  const answered: string[] = [];
  const failed: string[] = [];

  await Promise.all(
    urls.map(
      (url) =>
        new Promise<void>((resolve) => {
          let ws: WebSocket | null = null;
          let done = false;
          const finish = (ok: boolean) => {
            if (done) return;
            done = true;
            window.clearTimeout(timer);
            (ok ? answered : failed).push(url);
            try {
              ws?.close();
            } catch {
              /* already closed */
            }
            resolve();
          };
          const timer = window.setTimeout(() => finish(false), CONNECT_TIMEOUT);
          signal.addEventListener("abort", () => finish(false), { once: true });
          if (signal.aborted) return finish(false);
          try {
            ws = new WebSocket(url);
          } catch {
            return finish(false);
          }
          ws.onopen = () => ws?.send(JSON.stringify(["REQ", "latest", { authors: [author], kinds: [kind], limit: 1 }]));
          ws.onerror = () => finish(false);
          ws.onclose = () => finish(false);
          ws.onmessage = (m) => {
            try {
              const msg = JSON.parse(m.data as string);
              if (msg[0] === "EVENT") {
                const ev = msg[2] as NostrEvent;
                if (ev.pubkey !== author || ev.kind !== kind || !isNewer(ev, best)) return;
                if (!verifyEvent({ ...ev })) return;
                best = ev;
                if (!signal.aborted) onFound?.(ev);
              } else if (msg[0] === "EOSE") finish(true);
              else if (msg[0] === "CLOSED") finish(false);
            } catch {
              /* malformed frame */
            }
          };
        }),
    ),
  );
  return { event: best, answered, failed };
}

export type Filter = { ids?: string[]; kinds?: number[]; authors?: string[]; "#d"?: string[] };

const matches = (ev: NostrEvent, f: Filter) =>
  (!f.ids || f.ids.includes(ev.id)) &&
  (!f.kinds || f.kinds.includes(ev.kind)) &&
  (!f.authors || f.authors.includes(ev.pubkey)) &&
  (!f["#d"] || f["#d"].includes(ev.tags.find((t) => t[0] === "d")?.[1] ?? ""));

export type Answer = { url: string; status: "asking" | "answered" | "failed"; event?: NostrEvent; detail?: string };

/**
 * Ask one relay for the one event a filter names. What comes back is as the
 * relay sent it, unchecked: the caller says whether it is sound. `parse` turns
 * away anything that isn't shaped like an event.
 */
export function lookup(url: string, filter: Filter, parse: (raw: unknown) => NostrEvent | null, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve) => {
    let ws: WebSocket | null = null;
    let event: NostrEvent | undefined;
    let done = false;
    const finish = (status: "answered" | "failed", detail?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      try {
        ws?.close();
      } catch {
        /* already closed */
      }
      // An event that did arrive counts, however the relay then behaved.
      resolve(event ? { url, status: "answered", event } : { url, status, detail });
    };
    const stop = () => finish("failed", "stopped");
    const timer = setTimeout(() => finish("failed", "no answer"), CONNECT_TIMEOUT);
    signal.addEventListener("abort", stop);
    if (signal.aborted) return stop();
    try {
      ws = new WebSocket(url);
    } catch {
      return finish("failed", "bad address");
    }
    ws.onopen = () => ws?.send(JSON.stringify(["REQ", "inspect", { ...filter, limit: 1 }]));
    ws.onerror = () => finish("failed", "could not connect");
    ws.onclose = () => finish("failed", "closed before answering");
    ws.onmessage = (m) => {
      let msg: unknown;
      try {
        msg = JSON.parse(m.data as string);
      } catch {
        return;
      }
      if (!Array.isArray(msg) || msg[1] !== "inspect") return;
      if (msg[0] === "EVENT") {
        const ev = parse(msg[2]);
        if (ev && matches(ev, filter) && isNewer(ev, event ?? null)) event = ev;
      } else if (msg[0] === "EOSE") finish("answered");
      else if (msg[0] === "CLOSED") finish("failed", String(msg[2] || "relay refused the request"));
    };
  });
}

/** NIP-01: later wins; on a tie, the lower id. */
export function isNewer(a: NostrEvent, b: NostrEvent | null): boolean {
  return !b || a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);
}

export type PublishResult = { url: string; ok: boolean; message: string };

/** Send one event to one relay and wait for its verdict. */
export function publishOne(url: string, ev: NostrEvent): Promise<PublishResult> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    let done = false;
    const finish = (ok: boolean, message: string) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* already closed */
      }
      resolve({ url, ok, message });
    };
    const timer = window.setTimeout(() => finish(false, "no answer"), IDLE_TIMEOUT);
    try {
      ws = new WebSocket(url);
    } catch {
      return finish(false, "bad address");
    }
    ws.onopen = () => ws.send(JSON.stringify(["EVENT", ev]));
    ws.onerror = () => finish(false, "could not connect");
    ws.onclose = () => finish(false, "closed before answering");
    ws.onmessage = (m) => {
      try {
        const msg = JSON.parse(m.data as string);
        if (msg[0] === "OK" && msg[1] === ev.id) finish(msg[2] === true, String(msg[3] ?? ""));
      } catch {
        /* malformed frame */
      }
    };
  });
}

export type TargetStatus = "connecting" | "on" | "waiting" | "off";
export type TargetStats = {
  status: TargetStatus;
  /** Not yet answered for: queued plus in flight. */
  pending: number;
  accepted: number;
  rejected: number;
  unanswered: number;
  lastReason: string;
};

const WINDOW = 20;
const OK_TIMEOUT = 15_000;
const RATE_PAUSE = 10_000;
const MAX_TRIES = 5;
const BACKOFF = [5, 10, 20, 40, 60];

type Job = { ev: NostrEvent; tries: number };

/**
 * A target relay for a long republish run. Counts what the relay *accepted*, not
 * what was sent: events wait until it is connected, go out a few at a time, are
 * held back when it says rate-limited, and are re-sent after a reconnect.
 */
export class Target {
  readonly url: string;
  stats: TargetStats = { status: "connecting", pending: 0, accepted: 0, rejected: 0, unanswered: 0, lastReason: "" };

  private queue: Job[] = [];
  private flight = new Map<string, { job: Job; timer: number }>();
  private ws: WebSocket | null = null;
  private attempt = 0;
  private pausedUntil = 0;
  private timers = new Set<number>();
  private stopped = false;
  private onChange: () => void;
  private onReject: (ev: NostrEvent, reason: string) => void;

  constructor(url: string, onChange: () => void, onReject: (ev: NostrEvent, reason: string) => void) {
    this.url = url;
    this.onChange = onChange;
    this.onReject = onReject;
    this.connect();
  }

  enqueue(ev: NostrEvent) {
    if (this.stopped) return;
    this.queue.push({ ev, tries: 0 });
    this.pump();
  }

  stop() {
    this.stopped = true;
    this.timers.forEach((t) => window.clearTimeout(t));
    this.flight.forEach((f) => window.clearTimeout(f.timer));
    this.ws?.close();
    this.stats.status = "off";
    this.changed();
  }

  private after(ms: number, fn: () => void) {
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  private changed() {
    this.stats.pending = this.queue.length + this.flight.size;
    this.onChange();
  }

  private connect() {
    if (this.stopped) return;
    this.stats.status = "connecting";
    this.changed();
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.stats.lastReason = "bad address";
      this.stats.status = "off";
      return this.changed();
    }
    this.ws = ws;
    const giveUp = window.setTimeout(() => ws.close(), CONNECT_TIMEOUT);
    ws.onopen = () => {
      window.clearTimeout(giveUp);
      if (this.stopped) return ws.close();
      this.stats.status = "on";
      this.pump();
    };
    ws.onclose = () => {
      window.clearTimeout(giveUp);
      if (this.stopped || this.ws !== ws) return;
      // Whatever was in flight has no verdict: send it again next time. Relays
      // answer a repeat with OK "duplicate", so this can't double anything.
      for (const { job, timer } of this.flight.values()) {
        window.clearTimeout(timer);
        this.queue.unshift(job);
      }
      this.flight.clear();
      this.stats.status = "waiting";
      this.changed();
      const wait = BACKOFF[Math.min(this.attempt++, BACKOFF.length - 1)];
      this.after(wait * 1000, () => this.connect());
    };
    ws.onmessage = (m) => {
      try {
        const msg = JSON.parse(m.data as string);
        if (msg[0] === "OK") this.verdict(String(msg[1]), msg[2] === true, String(msg[3] ?? ""));
      } catch {
        /* malformed frame */
      }
    };
  }

  private verdict(id: string, ok: boolean, reason: string) {
    const entry = this.flight.get(id);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    this.flight.delete(id);
    this.attempt = 0;
    const { job } = entry;
    if (ok) {
      this.stats.accepted++;
    } else if (/^rate-limited/i.test(reason) && ++job.tries < MAX_TRIES) {
      this.stats.lastReason = reason;
      this.queue.unshift(job);
      this.pausedUntil = Date.now() + RATE_PAUSE;
      this.after(RATE_PAUSE + 50, () => this.pump());
    } else {
      this.stats.rejected++;
      this.stats.lastReason = reason || "rejected";
      this.onReject(job.ev, this.stats.lastReason);
    }
    this.pump();
  }

  private pump() {
    while (
      !this.stopped &&
      this.ws?.readyState === WebSocket.OPEN &&
      Date.now() >= this.pausedUntil &&
      this.flight.size < WINDOW &&
      this.queue.length > 0
    ) {
      const job = this.queue.shift()!;
      const timer = window.setTimeout(() => {
        this.flight.delete(job.ev.id);
        this.stats.unanswered++;
        this.pump();
      }, OK_TIMEOUT);
      this.flight.set(job.ev.id, { job, timer });
      this.ws.send(JSON.stringify(["EVENT", job.ev]));
    }
    this.changed();
  }
}
