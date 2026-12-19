// tools: small helpers for building and testing Nostr apps. One panel per tool.
import { useState } from "react";
import { BTN, BTN_PRIMARY, CopyButton, HeaderCard, Section } from "../components/ui";
import { DecodePanel, EncodePanel } from "./CodesPanel";
import { InspectPanel } from "./InspectPanel";
import { makeThrowaway, type ThrowawayKey } from "../lib/throwaway";

export function ToolsSection({ colors, relays }: { colors: [string, string]; relays: string[] }) {
  return (
    <div className="space-y-8">
      <HeaderCard title="tools" role="for testing" colors={colors}>
        <p className="px-3 py-2 font-mono text-[10px] text-muted-foreground/80">Helpers for building and testing Nostr apps. Nothing here uses your stored keys.</p>
      </HeaderCard>
      <ThrowawayKeys />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        <DecodePanel />
        <EncodePanel />
      </div>
      <InspectPanel relays={relays} />
    </div>
  );
}

function ThrowawayKeys() {
  // Held in memory only; closing nid forgets them.
  const [keys, setKeys] = useState<(ThrowawayKey & { n: number })[]>([]);
  const make = () => setKeys((ks) => [{ ...makeThrowaway(), n: (ks[0]?.n ?? 0) + 1 }, ...ks]);

  return (
    <Section
      title="Throwaway keys"
      aside={
        <>
          {keys.length > 1 && <button className={BTN} onClick={() => setKeys([])}>clear all</button>}
          <button className={BTN_PRIMARY} onClick={make}>new key</button>
        </>
      }
    >
      <div className="bg-card border border-border divide-y divide-border">
        {keys.map((k) => (
          <div key={k.npub} className="px-4 py-3 flex gap-4">
            <span className="font-mono text-[10px] text-muted-foreground/70 tabular-nums w-5 shrink-0 pt-0.5">{k.n}</span>
            <dl className="flex-1 min-w-0 space-y-1">
              <Line label="nsec" value={k.nsec} n={k.n} />
              <Line label="npub" value={k.npub} n={k.n} />
              <Line label="hex" value={k.hex} n={k.n} />
            </dl>
            <button
              onClick={() => setKeys((ks) => ks.filter((x) => x !== k))}
              aria-label={`Discard key ${k.n}`}
              title="Discard"
              className="self-start text-muted-foreground/50 hover:text-red-400 transition-colors font-mono text-[10px] shrink-0 px-1"
            >
              ×
            </button>
          </div>
        ))}
        <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/70 leading-relaxed">
          For testing only: the nsec is shown in full, and nothing is saved. Closing nid forgets every key here. Relays that only accept approved keys will refuse them.
        </p>
      </div>
    </Section>
  );
}

function Line({ label, value, n }: { label: string; value: string; n: number }) {
  return (
    <div className="flex items-center gap-3 font-mono text-[10px]">
      <dt className="w-8 shrink-0 text-muted-foreground/70">{label}</dt>
      <dd className="flex-1 min-w-0 truncate text-foreground select-all" title={value}>{value}</dd>
      <CopyButton value={value} label={`${label} of key ${n}`} />
    </div>
  );
}
