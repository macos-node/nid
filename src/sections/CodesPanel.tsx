// decode / encode: read any NIP-19 code, or make one.
import { useState } from "react";
import { BTN, CopyButton, INPUT, Section } from "../components/ui";
import { cn } from "../lib/cn";
import { decodeEntity, EMPTY_DRAFT, encodeEntity, FORMS, type Draft, type Form } from "../lib/entities";
import { kindName } from "../lib/kinds";

const FIELD = cn(INPUT, "w-full min-w-0 text-[11px]");
const ROW = "flex items-center gap-3 font-mono text-[10px]";
const LABEL = "w-20 shrink-0 text-muted-foreground/70";

export function DecodePanel() {
  const [text, setText] = useState("");
  const result = decodeEntity(text);
  const got = result && "ok" in result ? result.ok : null;

  return (
    <Section title="Decode" aside={text && <button className={BTN} onClick={() => setText("")}>clear</button>}>
      <div className="bg-card border border-border divide-y divide-border">
        <div className="px-4 py-3">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="npub, nprofile, nevent, naddr, hex, or a link holding one"
            aria-label="Code to decode"
            spellCheck={false}
            autoComplete="off"
            className={FIELD}
          />
        </div>
        {got && (
          <div className="px-4 py-3 space-y-1">
            <p className="font-mono text-[10px] pb-1">
              <span className="text-primary">{got.type}</span>
              <span className="text-muted-foreground"> · {got.what}</span>
            </p>
            <dl className="space-y-1">
              {got.fields.map((f, i) => (
                <div key={i} className={ROW}>
                  <dt className={LABEL}>{f.label}</dt>
                  <dd className="flex-1 min-w-0 truncate text-foreground" title={f.value}>
                    {f.value ? <span className="select-all">{f.value}</span> : <span className="text-muted-foreground/60">empty</span>}
                    {f.hint && <span className="text-muted-foreground"> · {f.hint}</span>}
                  </dd>
                  {f.value && <CopyButton value={f.value} label={f.label} />}
                </div>
              ))}
            </dl>
            {got.note && <p className={cn("pt-1 font-mono text-[10px] leading-relaxed", got.type === "nsec" ? "text-amber-500/90" : "text-muted-foreground/70")}>{got.note}</p>}
          </div>
        )}
        {result && "error" in result && <p role="alert" className="px-4 py-3 font-mono text-[10px] text-red-400/90">{result.error}</p>}
      </div>
    </Section>
  );
}

const FIELDS: Record<Form, { key: keyof Draft; label: string; hint: string }[]> = {
  nprofile: [{ key: "pubkey", label: "public key", hint: "npub or hex" }],
  nevent: [
    { key: "id", label: "event id", hint: "64 hex digits" },
    { key: "author", label: "author", hint: "npub or hex, optional" },
    { key: "kind", label: "kind", hint: "optional" },
  ],
  naddr: [
    { key: "kind", label: "kind", hint: "such as 31237" },
    { key: "author", label: "author", hint: "npub or hex" },
    { key: "identifier", label: "identifier", hint: "the event's d tag" },
  ],
};

export function EncodePanel() {
  const [form, setForm] = useState<Form>("nprofile");
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const set = (key: keyof Draft, value: string) => setDraft((d) => ({ ...d, [key]: value }));
  const result = encodeEntity(form, draft);
  const fields = [...FIELDS[form], { key: "relays" as const, label: "relays", hint: "optional; separate with spaces" }];

  return (
    <Section
      title="Encode"
      aside={FORMS.map((f) => (
        <button key={f} aria-pressed={f === form} onClick={() => setForm(f)} className={cn(BTN, f === form && "border-primary/60 text-primary")}>{f}</button>
      ))}
    >
      <div className="bg-card border border-border divide-y divide-border">
        <div className="px-4 py-3 space-y-2">
          {fields.map(({ key, label, hint }) => (
            <label key={key} className={ROW}>
              <span className={LABEL}>{label}</span>
              <input value={draft[key]} onChange={(e) => set(key, e.target.value)} placeholder={hint} spellCheck={false} autoComplete="off" className={FIELD} />
              {key === "kind" && /^\d+$/.test(draft.kind.trim()) && kindName(Number(draft.kind)) && (
                <span className="shrink-0 text-muted-foreground">{kindName(Number(draft.kind))}</span>
              )}
            </label>
          ))}
        </div>
        {result && "ok" in result && (
          <div className="px-4 py-3 flex items-start gap-3">
            <output className="flex-1 min-w-0 break-all select-all font-mono text-[10px] text-foreground leading-relaxed">{result.ok}</output>
            <CopyButton value={result.ok} label={form} />
          </div>
        )}
        {result && "error" in result && <p role="alert" className="px-4 py-3 font-mono text-[10px] text-red-400/90">{result.error}</p>}
      </div>
    </Section>
  );
}
