// inspect: lay out one event, pasted or fetched, and check its id and signature.
import { useEffect, useMemo, useRef, useState } from "react";
import { BTN, BTN_PRIMARY, CopyButton, INPUT, Section, StatusDot } from "../components/ui";
import { cn } from "../lib/cn";
import { eventTarget } from "../lib/entities";
import { best, check, codeFor, compare, parseEvent, parseEventText, when } from "../lib/inspect";
import { kindName } from "../lib/kinds";
import { toNpub } from "../lib/nostr";
import { host, lookup, type Answer, type NostrEvent } from "../lib/relay";

const asEvent = (raw: unknown) => {
  const r = parseEvent(raw);
  return "ok" in r ? r.ok : null;
};

export function InspectPanel({ relays }: { relays: string[] }) {
  const [text, setText] = useState("");
  const [answers, setAnswers] = useState<Answer[]>([]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const typed = text.trim();
  const json = /^[{[]/.test(typed);
  const pasted = useMemo(() => (json ? parseEventText(typed) : null), [json, typed]);
  const target = useMemo(() => (json ? null : eventTarget(typed)), [json, typed]);
  const fetched = useMemo(() => best(answers), [answers]);
  const event = pasted && "ok" in pasted ? pasted.ok : fetched;
  const error = pasted && "error" in pasted ? pasted.error : target && "error" in target ? target.error : "";
  const asking = answers.some((a) => a.status === "asking");

  const change = (value: string) => {
    abort.current?.abort();
    setAnswers([]);
    setText(value);
  };

  const fetchIt = () => {
    if (!target || !("ok" in target)) return;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const urls = [...new Set([...target.ok.relays, ...relays])];
    setAnswers(urls.map((url) => ({ url, status: "asking" })));
    for (const url of urls) {
      void lookup(url, target.ok.filter, asEvent, ctl.signal).then((a) => {
        if (!ctl.signal.aborted) setAnswers((as) => as.map((x) => (x.url === url ? a : x)));
      });
    }
  };

  const ready = target !== null && "ok" in target && (relays.length > 0 || target.ok.relays.length > 0);
  const holders = answers.filter((a) => a.event && a.event.id === event?.id).map((a) => a.url);

  return (
    <Section title="Inspect an event" aside={text && <button className={BTN} onClick={() => change("")}>clear</button>}>
      <div className="bg-card border border-border divide-y divide-border">
        <form
          className="px-4 py-3 flex items-start gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            fetchIt();
          }}
        >
          <textarea
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || json) return;
              e.preventDefault();
              fetchIt();
            }}
            rows={json ? 5 : 1}
            placeholder="an event as JSON, or a nevent, naddr or id to fetch"
            aria-label="Event to inspect"
            spellCheck={false}
            className={cn(INPUT, "flex-1 min-w-0 resize-y text-[11px]")}
          />
          {!json && <button disabled={!ready || asking} className={BTN_PRIMARY}>{asking ? "asking…" : "fetch →"}</button>}
        </form>
        {error && <p role="alert" className="px-4 py-3 font-mono text-[10px] text-red-400/90">{error}</p>}
        {event && <EventView event={event} relays={holders} />}
        {answers.length > 0 && (
          <div className="px-4 py-3 space-y-1">
            {!event && !asking && <p className="pb-1 font-mono text-[10px] text-muted-foreground">Not found on these relays.</p>}
            {answers.map((a) => {
              const c = compare(a, event);
              return (
                <p key={a.url} className="flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                  <StatusDot status={c.dot} />
                  <span className="truncate" title={a.url}>{host(a.url)}</span>
                  <span className="text-muted-foreground/60">{c.text}</span>
                </p>
              );
            })}
          </div>
        )}
      </div>
    </Section>
  );
}

function EventView({ event, relays }: { event: NostrEvent; relays: string[] }) {
  const verdict = useMemo(() => check(event), [event]);
  const code = codeFor(event, relays);
  const pretty = useMemo(() => prettyJson(event.content), [event.content]);
  const label = "w-20 shrink-0 text-muted-foreground/70";
  const row = (name: string, value: string, hint?: string, copy = true) => (
    <div className="flex items-center gap-3">
      <dt className={label}>{name}</dt>
      <dd className="flex-1 min-w-0 truncate text-foreground" title={value}>
        {value ? <span className="select-all">{value}</span> : <span className="text-muted-foreground/60">none</span>}
        {hint && <span className="text-muted-foreground"> · {hint}</span>}
      </dd>
      {copy && value && <CopyButton value={value} label={name} />}
    </div>
  );

  return (
    <div className="px-4 py-3 space-y-4 font-mono text-[10px]">
      <p
        role="status"
        className={cn(verdict.state === "valid" ? "text-emerald-400" : verdict.state === "unsigned" ? "text-amber-500/90" : "text-red-400")}
      >
        {verdict.state === "valid" ? "✓ valid" : verdict.state === "unsigned" ? "unsigned" : "✗ not valid"}
        <span className="text-muted-foreground"> · {verdict.text}</span>
      </p>
      <dl className="space-y-1">
        {row("kind", String(event.kind), kindName(event.kind), false)}
        {row("author", toNpub(event.pubkey))}
        {row("created", when(event.created_at), String(event.created_at), false)}
        {row("id", event.id)}
        {code && row(code.label, code.value)}
      </dl>
      <div className="flex items-start gap-3">
        <span className={label}>tags</span>
        {event.tags.length === 0 ? <span className="text-muted-foreground/60">none</span> : (
          <ul className="flex-1 min-w-0 max-h-64 overflow-y-auto space-y-1">
            {event.tags.map((t, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-16 shrink-0 truncate text-primary/90" title={t[0]}>{t[0]}</span>
                <span className="flex-1 min-w-0 break-all text-foreground">{t.slice(1).join("  ·  ")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex items-start gap-3">
        <span className={label}>content</span>
        {event.content ? (
          <pre className="flex-1 min-w-0 max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-foreground leading-relaxed">{pretty ?? event.content}</pre>
        ) : <span className="text-muted-foreground/60">empty</span>}
      </div>
      <div className="flex items-center gap-2 text-muted-foreground/70">
        <span>whole event as JSON</span>
        <CopyButton value={JSON.stringify(trim(event), null, 2)} label="event JSON" />
      </div>
    </div>
  );
}

/** Leave out an id or signature it came without. */
const trim = ({ id, sig, ...rest }: NostrEvent) => ({ ...(id && { id }), ...rest, ...(sig && { sig }) });

/** Content that is itself a JSON object, as in a profile, laid out to read. */
function prettyJson(s: string): string | null {
  if (!/^\s*[{[]/.test(s)) return null;
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return null;
  }
}
