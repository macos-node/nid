// npub: look a key up, and count what each relay holds by it, kind by kind.
import { useEffect, useRef, useState } from "react";
import { CopyButton, HeaderCard, KeyField, RelayList, Section, StatusDot, TwinField, BTN, BTN_PRIMARY } from "../components/ui";
import { ProfileCard, ProfileSkeleton } from "../components/ProfileCard";
import { cn } from "../lib/cn";
import { kindName } from "../lib/kinds";
import { day, parseProfile, relativeTime, toHex, toNpub, twins, type Profile } from "../lib/nostr";
import { fetchLatest, host, readRelay, type NostrEvent, type ReadStatus } from "../lib/relay";
import { useSnapshot } from "../lib/useSnapshot";

type RelayScan = { status: ReadStatus; detail?: string; total: number; kinds: Map<number, number> };
type Scan = {
  author: string;
  relays: Map<string, RelayScan>;
  kinds: Map<number, { ids: Set<string>; latest: number }>;
};
type View = {
  author: string;
  relays: { url: string; status: ReadStatus; detail?: string; total: number }[];
  rows: { kind: number; unique: number; latest: number; per: number[] }[];
  unique: number;
};

const EMPTY: View = { author: "", relays: [], rows: [], unique: 0 };

function viewOf(s: Scan): View {
  const relays = [...s.relays].map(([url, r]) => ({ url, status: r.status, detail: r.detail, total: r.total }));
  const rows = [...s.kinds]
    .map(([kind, k]) => ({
      kind,
      unique: k.ids.size,
      latest: k.latest,
      per: [...s.relays.values()].map((r) => r.kinds.get(kind) ?? 0),
    }))
    .sort((a, b) => a.kind - b.kind);
  return { author: s.author, relays, rows, unique: rows.reduce((n, r) => n + r.unique, 0) };
}

export function NpubSection({ relays, onRelays, selected, colors, remembered, onRemember, onBlast }: {
  relays: string[];
  onRelays: (next: string[]) => void;
  selected: string | null;
  colors: [string, string];
  remembered: (hex: string) => boolean;
  onRemember?: (hex: string) => void;
  /** Absent while a blst run is under way. */
  onBlast?: (hex: string, kinds: number[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [note, setNote] = useState<NostrEvent | null>(null);
  const [looking, setLooking] = useState(false);
  const [view, schedule, replace] = useSnapshot<View>(EMPTY);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (selected) setQuery(toNpub(selected));
  }, [selected]);
  useEffect(() => () => abort.current?.abort(), []);

  const hex = toHex(query);
  const others = twins(query);
  const scanning = view.relays.some((r) => r.status === "connecting" || r.status === "on");

  const start = (author: string) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setProfile(null);
    setNote(null);
    setLooking(true);

    // The card shouldn't wait for the walk back to a years-old kind:0.
    void Promise.all([
      fetchLatest(relays, author, 0, ctl.signal, (ev) => setProfile(parseProfile(ev))),
      fetchLatest(relays, author, 1, ctl.signal, setNote),
    ]).then(() => !ctl.signal.aborted && setLooking(false));

    const scan: Scan = {
      author,
      relays: new Map(relays.map((u) => [u, { status: "connecting", total: 0, kinds: new Map() }])),
      kinds: new Map(),
    };
    replace(viewOf(scan));
    for (const url of relays) {
      const r = scan.relays.get(url)!;
      readRelay(url, {
        author,
        signal: ctl.signal,
        onStatus: (status, detail) => {
          r.status = status;
          r.detail = detail;
          schedule(() => viewOf(scan));
        },
        onEvent: (ev) => {
          r.total++;
          r.kinds.set(ev.kind, (r.kinds.get(ev.kind) ?? 0) + 1);
          let k = scan.kinds.get(ev.kind);
          if (!k) scan.kinds.set(ev.kind, (k = { ids: new Set(), latest: 0 }));
          k.ids.add(ev.id);
          k.latest = Math.max(k.latest, ev.created_at);
          schedule(() => viewOf(scan));
        },
      });
    }
  };

  const stop = () => {
    abort.current?.abort();
    setLooking(false);
    replace({ ...view, relays: view.relays.map((r) => (r.status === "on" || r.status === "connecting" ? { ...r, status: "err", detail: "stopped — incomplete" } : r)) });
  };

  const started = view.author !== "";
  const incomplete = view.relays.filter((r) => r.status === "err" || (r.status === "eose" && r.detail));

  return (
    <div className="space-y-8">
      <HeaderCard title="npub" role="lookup" colors={colors}>
        <form
          className="px-3 py-1.5 flex items-start gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (scanning) stop();
            else if (hex) start(hex);
          }}
        >
          <div className="flex-1 min-w-0 space-y-1.5">
            <KeyField
              value={query}
              onChange={setQuery}
              valid={hex !== null}
              disabled={scanning}
              hint={scanning ? <span className="text-primary/60 animate-pulse">scanning…</span> : undefined}
              aside={hex && <CopyButton value={query.trim()} label="what you entered" />}
            />
            {others.length > 0 ? others.map((t) => <TwinField key={t.label} {...t} />) : <TwinField label="" value="" />}
          </div>
          {hex && onRemember && !remembered(hex) && (
            <button type="button" onClick={() => onRemember(hex)} title="Add this npub to Keys" className={cn(BTN_PRIMARY, "border-border text-muted-foreground hover:text-primary")}>remember</button>
          )}
          <button disabled={!scanning && (!hex || relays.length === 0)} className={cn(BTN_PRIMARY, scanning && "border-red-400/50 text-red-400 hover:bg-red-400/10")}>
            {scanning ? "stop" : "scan →"}
          </button>
        </form>
      </HeaderCard>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
        <Section title="Profile" className="md:col-span-2 min-w-0">
          {!started ? (
            <div className="border border-dashed border-border p-10 text-center">
              <p className="text-xs font-mono text-muted-foreground/70">Enter an npub, or pick one from Keys, to see its profile and events</p>
            </div>
          ) : (
            <>
              {profile ? <ProfileCard profile={profile} /> : looking ? <ProfileSkeleton /> : (
                <div className="bg-card border border-border p-5">
                  <p className="text-xs font-mono text-muted-foreground/70">No kind:0 profile found on these relays</p>
                </div>
              )}
              <div className="bg-card border-x border-b border-border px-5 py-3">
                {note ? (
                  <>
                    <p className="text-[10px] font-mono text-muted-foreground/70 mb-2">
                      <span className="uppercase tracking-widest">Most recent</span> · {relativeTime(note.created_at)}
                    </p>
                    <p className="text-xs text-foreground leading-relaxed break-words whitespace-pre-wrap">
                      {note.content.length > 280 ? `${note.content.slice(0, 280)}…` : note.content}
                    </p>
                  </>
                ) : (
                  <p className="text-[10px] font-mono text-muted-foreground/70">{looking ? "looking for notes…" : "No kind:1 notes found on these relays"}</p>
                )}
              </div>
            </>
          )}
        </Section>

        <Section title="Relays">
          <RelayList
            relays={relays}
            onChange={onRelays}
            status={(url) => {
              const r = view.relays.find((x) => x.url === url);
              return r && { status: r.status, label: r.status === "err" && r.total === 0 ? "error" : String(r.total), title: r.detail };
            }}
            note="Also where blst and nprofile read from."
          />
        </Section>
      </div>

      {started && (
        <Section
          title="Events"
          aside={
            view.rows.length > 0 && (
              <button className={BTN} disabled={scanning || !onBlast} title={onBlast ? undefined : "blst is running"} onClick={() => onBlast?.(view.author, view.rows.map((r) => r.kind))}>
                republish with blst →
              </button>
            )
          }
        >
          <div className="bg-card border border-border p-5">
            {view.rows.length === 0 ? (
              <p className="font-mono text-[10px] text-muted-foreground/70">{scanning ? "waiting for events…" : "No events by this npub on these relays"}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full font-mono text-[10px]">
                  <thead>
                    <tr className="text-muted-foreground/80 text-left align-bottom">
                      <th className="pr-4 pb-1.5 font-normal text-right w-12">kind</th>
                      <th className="pr-4 pb-1.5 font-normal">name</th>
                      <th className="pr-4 pb-1.5 font-normal text-right">count</th>
                      {view.relays.map((r) => (
                        <th key={r.url} title={r.detail ?? r.url} className="pr-4 pb-1.5 font-normal text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5"><StatusDot status={r.status} />{host(r.url)}</span>
                        </th>
                      ))}
                      <th className="pb-1.5 font-normal text-right">latest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.rows.map((row) => (
                      <tr key={row.kind} className="border-t border-border/60">
                        <td className="pr-4 py-1 text-right tabular-nums text-primary/90">{row.kind}</td>
                        <td className="pr-4 py-1 text-muted-foreground whitespace-nowrap">{kindName(row.kind) || "—"}</td>
                        <td className="pr-4 py-1 text-right tabular-nums text-foreground font-bold">{row.unique}</td>
                        {row.per.map((n, i) => (
                          <td key={i} className={cn("pr-4 py-1 text-right tabular-nums", n === 0 ? "text-muted-foreground/40" : n === row.unique ? "text-emerald-400" : "text-muted-foreground")}>{n}</td>
                        ))}
                        <td className="py-1 text-right tabular-nums text-muted-foreground/80 whitespace-nowrap">{day(row.latest)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-border">
                      <td />
                      <td className="pr-4 py-1 text-muted-foreground/80">unique events</td>
                      <td className="pr-4 py-1 text-right tabular-nums text-foreground font-bold">{view.unique}</td>
                      {view.relays.map((r) => (
                        <td key={r.url} className="pr-4 py-1 text-right tabular-nums text-muted-foreground">{r.total}</td>
                      ))}
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            {view.rows.length > 0 && <p className="mt-3 font-mono text-[10px] text-muted-foreground/70">Green: that relay holds every event of the kind found in this scan.</p>}
            {incomplete.map((r) => (
              <p key={r.url} className="mt-1 font-mono text-[10px] text-amber-500/90">{host(r.url)}: {r.detail ?? "error"}</p>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
