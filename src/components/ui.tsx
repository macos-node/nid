// Pieces shared by the three sections, lifted from the blst and npub web apps.
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { useNip11 } from "../lib/nip11";
import { host, normalizeRelay, type ReadStatus, type TargetStatus } from "../lib/relay";
import { ExtLink } from "./Links";

export const BTN =
  "font-mono text-[10px] px-2 py-1 border border-border text-muted-foreground hover:border-primary/40 hover:text-primary disabled:opacity-30 disabled:pointer-events-none transition-colors";
export const BTN_PRIMARY =
  "shrink-0 rounded border border-primary/50 text-primary hover:bg-primary/10 disabled:opacity-30 disabled:cursor-not-allowed font-mono text-[11px] px-3 py-1 transition-colors";
export const INPUT =
  "bg-background border border-border px-2 py-1 text-[10px] font-mono text-foreground placeholder:text-muted-foreground/40 outline-none focus:border-primary/40 transition-colors";

function hexToRgb(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
function lerp(a: number[], b: number[], t: number) {
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;
}

export function AnimatedTitle({ text, from, to }: { text: string; from: string; to: string }) {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const stagger = text.length > 1 ? 850 / (text.length - 1) : 0;
  return (
    <span className="font-sans font-bold tracking-tight leading-none whitespace-nowrap text-[28px]" aria-label={text}>
      {[...text].map((ch, i) => (
        <span
          key={i}
          aria-hidden
          className="inline-block"
          style={{
            background: `linear-gradient(to right,${lerp(a, b, i / text.length)},${lerp(a, b, (i + 1) / text.length)})`,
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            WebkitTextFillColor: "transparent",
            paddingBottom: "0.15em",
            marginBottom: "-0.15em",
            animation: "titleLetterIn 350ms cubic-bezier(0.22,1,0.36,1) both",
            animationDelay: `${Math.round(i * stagger)}ms`,
          }}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}

/** A section's two-row header card: title line, then its main field and button. */
export function HeaderCard({ title, role, colors, aside, children }: {
  title: string;
  role: string;
  colors: [string, string];
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="bg-card border border-border divide-y divide-border">
      <div className="px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
        <AnimatedTitle text={title} from={colors[0]} to={colors[1]} />
        <span className="shrink-0 font-sans font-bold tracking-tight leading-none whitespace-nowrap text-foreground text-[28px]">{role}</span>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      {children}
    </div>
  );
}

/** `fill` stretches the panel to its grid row, so neighbours share one height. */
export function Section({ title, aside, children, className, fill }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; fill?: boolean }) {
  return (
    <section className={cn(fill && "flex flex-col [&>:last-child]:flex-1", className)}>
      <div className="flex items-center gap-3 mb-3 min-h-[26px]">
        <span className="h-[2px] w-6 bg-primary/50 shrink-0" />
        <h2 className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">{title}</h2>
        {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export type DotStatus = ReadStatus | TargetStatus;

export function StatusDot({ status }: { status: DotStatus }) {
  const color = {
    on: "bg-emerald-400",
    eose: "bg-emerald-400/50",
    connecting: "bg-yellow-400 animate-pulse",
    waiting: "bg-muted-foreground/60 animate-pulse",
    err: "bg-red-400",
    off: "bg-muted-foreground/20",
  }[status];
  return <span className={cn("inline-block w-1.5 h-1.5 rounded-full shrink-0", color)} />;
}

export function RelayInfoChips({ url, className }: { url: string; className?: string }) {
  const info = useNip11(url);
  if (!info) return null;
  const nips = info.supported_nips?.length;
  const chip = "font-mono border text-[8px] px-1 py-0";
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      {info.supported_nips?.includes(34) && (
        <ExtLink
          href="https://github.com/nostr-protocol/nips/blob/master/34.md"
          title="GRASP — relay accepts NIP-34 git events"
          className={cn(chip, "font-bold border-accent/60 text-accent hover:bg-accent/10 transition-colors")}
        >
          G
        </ExtLink>
      )}
      {info.limitation?.auth_required && <span title="auth required (NIP-42)" className={cn(chip, "border-amber-500/50 text-amber-500/90")}>AUTH</span>}
      {info.limitation?.payment_required && <span title="payment required" className={cn(chip, "border-amber-500/50 text-amber-500/90")}>PAID</span>}
      {info.limitation?.restricted_writes && <span title="only accepts events from approved keys" className={cn(chip, "border-amber-500/50 text-amber-500/90")}>RESTRICTED</span>}
      {!!nips && <span title={`supports ${nips} NIPs`} className={cn(chip, "border-border text-muted-foreground/70")}>{nips} NIPs</span>}
    </span>
  );
}

/** An editable relay list: the web blst's "Source Relays" panel. */
export function RelayList({ relays, onChange, status, suggestions = [], note }: {
  relays: string[];
  onChange: (next: string[]) => void;
  status?: (url: string) => { status: DotStatus; label?: string; title?: string } | undefined;
  suggestions?: string[];
  note?: string;
}) {
  const [draft, setDraft] = useState("");
  const [bad, setBad] = useState(false);
  const add = (raw: string) => {
    const url = normalizeRelay(raw);
    if (!url) return setBad(true);
    if (!relays.includes(url)) onChange([...relays, url]);
    setDraft("");
  };
  const offered = suggestions.filter((s) => !relays.includes(s));

  return (
    <div className="bg-card border border-border p-4 space-y-2">
      {relays.map((url) => {
        const s = status?.(url);
        return (
          <div key={url} className="flex items-center gap-2">
            <StatusDot status={s?.status ?? "off"} />
            <span className="font-mono text-[10px] text-muted-foreground flex-1 truncate" title={url}>{host(url)}</span>
            <RelayInfoChips url={url} className="shrink-0" />
            {s?.label && <span title={s.title} className="font-mono text-[10px] text-muted-foreground/60 shrink-0">{s.label}</span>}
            <button
              onClick={() => onChange(relays.filter((r) => r !== url))}
              aria-label={`Remove ${host(url)}`}
              title="Remove"
              className="text-muted-foreground/50 hover:text-red-400 transition-colors font-mono text-[10px] shrink-0 px-1"
            >
              ×
            </button>
          </div>
        );
      })}
      {relays.length === 0 && <p className="font-mono text-[10px] text-muted-foreground/60">no relays — add one below</p>}
      <form
        className="flex gap-2 pt-1"
        onSubmit={(e) => {
          e.preventDefault();
          add(draft);
        }}
      >
        <input
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setBad(false);
          }}
          placeholder="wss://…"
          aria-label="Add a relay"
          aria-invalid={bad}
          className={cn(INPUT, "flex-1 min-w-0", bad && "border-red-400/60")}
        />
        <button disabled={!draft.trim()} className={BTN}>add</button>
      </form>
      {bad && <p className="font-mono text-[10px] text-red-400/80">not a relay address</p>}
      {offered.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {offered.map((s) => (
            <button key={s} onClick={() => add(s)} title={`Add ${s}`} className="text-[9px] font-mono px-1.5 py-0.5 border border-border text-muted-foreground/70 hover:text-primary hover:border-primary/40 transition-colors">
              + {host(s)}
            </button>
          ))}
        </div>
      )}
      {note && <p className="font-mono text-[10px] text-muted-foreground/60 leading-relaxed">{note}</p>}
    </div>
  );
}

/** The npub / hex field both headers use, with its state on the right. */
export function KeyField({ value, onChange, valid, disabled, hint, aside }: {
  value: string;
  onChange: (v: string) => void;
  valid: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  /** Shown after the hint, such as a copy button. */
  aside?: ReactNode;
}) {
  return (
    <div className="flex-1 min-w-0 flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded border bg-black/60 border-border focus-within:border-primary/50 transition-colors">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder="npub1… or 64-char hex"
        aria-label="npub or hex pubkey"
        spellCheck={false}
        className="flex-1 min-w-0 bg-transparent border-0 outline-none font-mono text-[11px] text-foreground placeholder:text-muted-foreground/40 disabled:opacity-50"
      />
      <span className={cn("shrink-0 font-mono text-[11px]", valid ? "text-emerald-400" : value.trim() ? "text-red-400/80" : "text-muted-foreground/40")}>
        {hint ?? (valid ? "✓ valid" : value.trim() ? "not an npub" : "")}
      </span>
      {aside}
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), 1500);
    return () => clearTimeout(t);
  }, [result]);
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(value).then(() => setResult("copied"), () => setResult("failed"))}
      aria-label={`Copy ${label}`}
      title={`Copy ${label}`}
      className={cn(
        "shrink-0 w-12 text-right font-mono text-[10px] transition-colors",
        result === "copied" ? "text-emerald-400" : result === "failed" ? "text-red-400" : "text-muted-foreground/70 hover:text-primary",
      )}
    >
      {result ?? "copy"}
    </button>
  );
}

/** Read-only partner to KeyField: the same key in its other form. */
export function TwinField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded border bg-black/30 border-border/60 focus-within:border-primary/50 transition-colors">
      <input
        readOnly
        value={value}
        onFocus={(e) => e.target.select()}
        placeholder="the same key as hex or npub"
        aria-label={value ? `same key as ${label}` : "same key in the other format"}
        className="flex-1 min-w-0 bg-transparent border-0 outline-none font-mono text-[11px] text-muted-foreground placeholder:text-muted-foreground/40"
      />
      {value && (
        <>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground/60">{label}</span>
          <CopyButton value={value} label={label} />
        </>
      )}
    </div>
  );
}
