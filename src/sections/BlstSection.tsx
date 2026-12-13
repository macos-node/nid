// blst: republish an author's events from the read relays to the target relays.
import { useCallback, useEffect, useRef, useState } from "react";
import { HeaderCard, KeyField, RelayInfoChips, RelayList, Section, StatusDot, BTN, BTN_PRIMARY, INPUT, type DotStatus } from "../components/ui";
import { cn } from "../lib/cn";
import { DEFAULT_KINDS, KIND_OPTIONS, kindName } from "../lib/kinds";
import { day, toHex, toNpub } from "../lib/nostr";
import { host, readRelay, Target, type ReadStatus, type TargetStats } from "../lib/relay";
import { openExternal } from "../lib/tauri";
import { useSnapshot } from "../lib/useSnapshot";

const TARGET_SUGGESTIONS = [
  "wss://git.upleb.uk",
  "wss://relay.nfunc.xyz",
  "wss://nos.lol",
  "wss://relay.primal.net",
  "wss://relay.damus.io",
];
const LOG_LINES = 50;

type Source = { status: ReadStatus; detail?: string; received: number; fresh: number };
type Run = {
  sources: Map<string, Source>;
  aborts: Map<string, AbortController>;
  targets: Target[];
  seen: Set<string>;
  log: string[];
};
type View = {
  sources: ({ url: string } & Source)[];
  targets: ({ url: string } & TargetStats)[];
  unique: number;
  log: string[];
};

const EMPTY: View = { sources: [], targets: [], unique: 0, log: [] };
const viewOf = (r: Run): View => ({
  sources: [...r.sources].map(([url, s]) => ({ url, ...s })),
  targets: r.targets.map((t) => ({ url: t.url, ...t.stats })),
  unique: r.seen.size,
  log: [...r.log],
});

const SOURCE_LABEL: Record<ReadStatus, string> = { off: "idle", connecting: "connecting…", on: "reading", eose: "done", err: "error" };
const TARGET_LABEL = { off: "stopped", connecting: "connecting…", on: "connected", waiting: "down, will retry" };

export type BlastPreset = { author: string; kinds: number[] };

export function BlstSection({ read, onRead, targets, onTargets, selected, preset, colors, onRunning }: {
  read: string[];
  onRead: (next: string[]) => void;
  targets: string[];
  onTargets: (next: string[]) => void;
  selected: string | null;
  preset: BlastPreset | null;
  colors: [string, string];
  onRunning: (running: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [kinds, setKinds] = useState<number[]>(DEFAULT_KINDS);
  const [options, setOptions] = useState<number[]>(KIND_OPTIONS);
  const [customKind, setCustomKind] = useState("");
  const [eventId, setEventId] = useState("");
  const [running, setRunning] = useState(false);
  const [view, schedule, replace] = useSnapshot<View>(EMPTY);
  const run = useRef<Run | null>(null);
  const runningRef = useRef(false);

  const halt = useCallback(() => {
    const r = run.current;
    run.current = null;
    runningRef.current = false;
    r?.aborts.forEach((a) => a.abort());
    r?.targets.forEach((t) => t.stop());
    return r;
  }, []);
  useEffect(() => () => void halt(), [halt]);
  useEffect(() => onRunning(running), [running, onRunning]);

  // A key picked elsewhere fills the field, but never changes a run under way.
  useEffect(() => {
    if (selected && !runningRef.current) setQuery(toNpub(selected));
  }, [selected]);
  useEffect(() => {
    if (!preset || runningRef.current) return;
    setQuery(toNpub(preset.author));
    setKinds(preset.kinds);
    setOptions((o) => [...new Set([...o, ...preset.kinds])].sort((a, b) => a - b));
  }, [preset]);

  const hex = toHex(query);
  const ready = hex !== null && kinds.length > 0 && read.length > 0 && targets.length > 0;

  const start = (author: string) => {
    const r: Run = { sources: new Map(), aborts: new Map(), targets: [], seen: new Set(), log: [] };
    run.current = r;
    runningRef.current = true;
    setRunning(true);
    const refresh = () => run.current === r && schedule(() => viewOf(r));
    const log = (line: string) => {
      r.log.unshift(line);
      r.log.length = Math.min(r.log.length, LOG_LINES);
    };

    for (const url of targets) {
      r.targets.push(new Target(url, refresh, (ev, reason) => log(`[refused] k${ev.kind} ${host(url)} — ${reason}`)));
    }
    for (const url of read) {
      const s: Source = { status: "connecting", received: 0, fresh: 0 };
      const ctl = new AbortController();
      r.sources.set(url, s);
      r.aborts.set(url, ctl);
      readRelay(url, {
        author,
        kinds,
        live: true,
        signal: ctl.signal,
        onStatus: (status, detail) => {
          s.status = status;
          s.detail = detail;
          if (status === "eose" || status === "err") log(`[${status === "eose" ? "eose" : "error"}] ${host(url)} — ${s.received} events${detail ? ` (${detail})` : ""}`);
          refresh();
        },
        onEvent: (ev) => {
          s.received++;
          if (!r.seen.has(ev.id)) {
            r.seen.add(ev.id);
            s.fresh++;
            r.targets.forEach((t) => t.enqueue(ev));
            log(`[k${ev.kind}] ${host(url)} → ${r.targets.length === 1 ? host(r.targets[0].url) : `${r.targets.length} targets`}  ${day(ev.created_at)}`);
          }
          refresh();
        },
      });
    }
    replace(viewOf(r));
  };

  const stop = () => {
    const r = halt();
    setRunning(false);
    if (!r) return;
    r.sources.forEach((s) => {
      if (s.status === "on" || s.status === "connecting") {
        s.status = "off";
        s.detail = "stopped";
      }
    });
    replace(viewOf(r));
  };

  const changeRead = (next: string[]) => {
    const r = run.current;
    for (const url of read) {
      if (r && !next.includes(url)) {
        r.aborts.get(url)?.abort();
        r.aborts.delete(url);
        r.sources.delete(url);
        replace(viewOf(r));
      }
    }
    onRead(next);
  };
  const changeTargets = (next: string[]) => {
    const r = run.current;
    if (r) {
      r.targets = r.targets.filter((t) => next.includes(t.url) || (t.stop(), false));
      replace(viewOf(r));
    }
    onTargets(next);
  };

  const toggle = (k: number) => setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k].sort((a, b) => a - b)));
  const addKind = () => {
    const k = Number(customKind);
    if (!/^\d{1,5}$/.test(customKind.trim()) || k > 65535) return;
    setOptions((o) => [...new Set([...o, k])].sort((a, b) => a - b));
    setKinds((p) => [...new Set([...p, k])].sort((a, b) => a - b));
    setCustomKind("");
  };

  const inspect = () => eventId.trim() && openExternal(`https://njump.me/${encodeURIComponent(eventId.trim())}`);
  const sourcesDone = view.sources.length > 0 && view.sources.every((s) => s.status === "eose" || s.status === "err");
  const complete = running && sourcesDone && view.targets.every((t) => t.pending === 0);
  const flow = (url: string, list: { url: string; status: DotStatus }[]) => list.find((x) => x.url === url)?.status ?? "off";

  return (
    <div className="space-y-8">
      <HeaderCard title="blst" role="ingestor" colors={colors}>
        <form
          className="px-3 py-1.5 flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (running) stop();
            else if (ready && hex) start(hex);
          }}
        >
          <KeyField value={query} onChange={setQuery} valid={hex !== null} disabled={running} />
          <button disabled={!running && !ready} className={cn(BTN_PRIMARY, running && "border-red-400/50 text-red-400 hover:bg-red-400/10")}>
            {running ? "Stop" : "Start Ingest"}
          </button>
        </form>
      </HeaderCard>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Section fill title="Kind Filter" aside={
          <>
            <button className={BTN} disabled={running} onClick={() => setKinds(options)}>all</button>
            <button className={BTN} disabled={running} onClick={() => setKinds([])}>none</button>
          </>
        }>
          <div className="bg-card border border-border p-4 space-y-2">
            <div className="max-h-64 overflow-y-auto space-y-2">
              {options.map((k) => {
                const checked = kinds.includes(k);
                return (
                  <label key={k} className={cn("flex items-center gap-2.5 group", running ? "opacity-60" : "cursor-pointer")}>
                    <input type="checkbox" className="peer sr-only" checked={checked} disabled={running} onChange={() => toggle(k)} />
                    <span className={cn("w-3.5 h-3.5 border flex items-center justify-center shrink-0 transition-colors peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-primary", checked ? "border-primary/60 bg-primary/20" : "border-border")}>
                      {checked && (
                        <svg className="w-2 h-2 text-primary" fill="none" viewBox="0 0 10 10" stroke="currentColor" strokeWidth={2.5} aria-hidden>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M1.5 5l2.5 2.5 4.5-4.5" />
                        </svg>
                      )}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground group-hover:text-foreground transition-colors truncate">
                      {k} {kindName(k) && <span className="text-muted-foreground/70">({kindName(k)})</span>}
                    </span>
                  </label>
                );
              })}
            </div>
            <form className="flex gap-2 pt-1" onSubmit={(e) => { e.preventDefault(); addKind(); }}>
              <input value={customKind} onChange={(e) => setCustomKind(e.target.value)} disabled={running} inputMode="numeric" placeholder="other kind…" aria-label="Add a kind" className={cn(INPUT, "flex-1 min-w-0")} />
              <button disabled={running || !/^\d{1,5}$/.test(customKind.trim())} className={BTN}>add</button>
            </form>
          </div>
        </Section>

        <Section fill title="Source Relays">
          <RelayList relays={read} onChange={changeRead} note="Shared with npub and nprofile. A relay added during a run joins the next one."
            status={(url) => { const s = view.sources.find((x) => x.url === url); return s && { status: s.status, label: SOURCE_LABEL[s.status], title: s.detail }; }} />
        </Section>

        <Section fill title="Target Relays">
          <RelayList relays={targets} onChange={changeTargets} suggestions={TARGET_SUGGESTIONS}
            status={(url) => { const t = view.targets.find((x) => x.url === url); return t && { status: t.status, label: TARGET_LABEL[t.status], title: t.lastReason }; }} />
        </Section>

        <Section title="Event" className="md:col-span-3">
          <div className="bg-card border border-border p-4 flex gap-2">
            <input value={eventId} onChange={(e) => setEventId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && inspect()} placeholder="event id / nevent1… / note1…" aria-label="Event id" className={cn(INPUT, "flex-1 min-w-0")} />
            <button onClick={inspect} disabled={!eventId.trim()} className={cn(BTN, "shrink-0")}>inspect on njump ↗</button>
          </div>
        </Section>
      </div>

      <Section title="Flow">
        <div className="bg-card border border-border p-4 flex items-start gap-3 flex-wrap font-mono text-[10px]">
          <FlowColumn title="sources">
            {read.map((url) => (
              <div key={url} className="flex items-center gap-1.5 border border-border px-2 py-0.5">
                <StatusDot status={flow(url, view.sources)} />
                <span className="text-muted-foreground">{host(url)}</span>
                <RelayInfoChips url={url} className="ml-1" />
              </div>
            ))}
          </FlowColumn>
          <span className="self-center pt-4 text-muted-foreground/50 text-sm" aria-hidden>→</span>
          <FlowColumn title="kinds">
            {kinds.length === 0 && <span className="border border-border px-2 py-0.5 text-muted-foreground/70">no kinds</span>}
            <div className="grid grid-flow-col gap-0.5" style={{ gridTemplateRows: `repeat(${Math.min(Math.max(kinds.length, 1), 8)}, auto)` }}>
              {kinds.map((k) => (
                <div key={k} className="flex items-center gap-1.5 border border-primary/20 px-2 py-0.5">
                  <span className="text-primary/80 tabular-nums">k{k}</span>
                  <span className="text-muted-foreground/80">{kindName(k)}</span>
                </div>
              ))}
            </div>
          </FlowColumn>
          <span className="self-center pt-4 text-muted-foreground/50 text-sm" aria-hidden>→</span>
          <FlowColumn title="targets">
            {targets.map((url) => (
              <div key={url} className="flex items-center gap-1.5 border border-primary/30 px-2 py-0.5">
                <StatusDot status={flow(url, view.targets)} />
                <span className="text-primary">{host(url)}</span>
                <RelayInfoChips url={url} className="ml-1" />
              </div>
            ))}
          </FlowColumn>
        </div>
      </Section>

      {view.sources.length + view.targets.length > 0 && (
        <Section title="Ingest" aside={complete && <span className="font-mono text-emerald-400/80 text-[9px] uppercase tracking-widest">complete · listening for new events</span>}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 bg-card border border-border p-5 items-start overflow-x-auto">
            <table className="w-full font-mono text-[10px]">
              <thead><tr className="text-muted-foreground/80 text-left">
                <th className="pr-4 pb-1 font-normal">source</th>
                <th className="pr-4 pb-1 font-normal text-right">received</th>
                <th className="pr-4 pb-1 font-normal text-right" title="Events this relay was first to deliver">first seen</th>
                <th className="pb-1 font-normal">status</th>
              </tr></thead>
              <tbody>
                {view.sources.map((s) => (
                  <tr key={s.url} className="border-t border-border/60">
                    <td className="pr-4 py-1 text-muted-foreground">{host(s.url)}</td>
                    <td className="pr-4 py-1 text-right tabular-nums text-foreground">{s.received}</td>
                    <td className="pr-4 py-1 text-right tabular-nums text-primary">{s.fresh}</td>
                    <td className="py-1 text-muted-foreground/80" title={s.detail}><span className="inline-flex items-center gap-1.5"><StatusDot status={s.status} />{s.detail ?? SOURCE_LABEL[s.status]}</span></td>
                  </tr>
                ))}
                <tr className="border-t border-border">
                  <td className="pr-4 py-1 text-muted-foreground/80">unique</td><td />
                  <td className="pr-4 py-1 text-right tabular-nums text-foreground font-bold">{view.unique}</td><td />
                </tr>
              </tbody>
            </table>
            <table className="w-full font-mono text-[10px]">
              <thead><tr className="text-muted-foreground/80 text-left">
                <th className="pr-4 pb-1 font-normal">target</th>
                <th className="pr-4 pb-1 font-normal text-right">pending</th>
                <th className="pr-4 pb-1 font-normal text-right">accepted</th>
                <th className="pr-4 pb-1 font-normal text-right">refused</th>
                <th className="pb-1 font-normal">status</th>
              </tr></thead>
              <tbody>
                {view.targets.map((t) => (
                  <tr key={t.url} className="border-t border-border/60">
                    <td className="pr-4 py-1 text-muted-foreground">{host(t.url)}</td>
                    <td className="pr-4 py-1 text-right tabular-nums text-muted-foreground">{t.pending}</td>
                    <td className="pr-4 py-1 text-right tabular-nums text-emerald-400 font-bold">{t.accepted}</td>
                    <td className={cn("pr-4 py-1 text-right tabular-nums", t.rejected + t.unanswered > 0 ? "text-amber-500" : "text-muted-foreground/40")} title={t.unanswered ? `${t.unanswered} with no answer` : undefined}>{t.rejected + t.unanswered}</td>
                    <td className="py-1 text-muted-foreground/80">
                      <span className="inline-flex items-center gap-1.5"><StatusDot status={t.status} />{TARGET_LABEL[t.status]}</span>
                      {t.lastReason && <span className="block text-amber-500/90 break-words">{t.lastReason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <Section title="Event Log">
        <div className="bg-card border border-border p-3 max-h-64 overflow-y-auto">
          {view.log.length === 0 ? (
            <p className="font-mono text-[10px] text-muted-foreground/70">{running ? "waiting for events…" : "start ingest to see live events"}</p>
          ) : (
            <div className="space-y-0.5">
              {view.log.map((line, i) => <p key={i} className="font-mono text-[10px] text-muted-foreground/80">{line}</p>)}
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}

function FlowColumn({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-muted-foreground/70 text-[9px] uppercase tracking-widest">{title}</span>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}
