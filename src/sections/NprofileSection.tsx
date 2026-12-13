// nprofile: retrieve a kind:0, edit its picture, description and url, republish.
import { useEffect, useRef, useState } from "react";
import { HeaderCard, KeyField, RelayList, Section, BTN, BTN_PRIMARY, INPUT, type DotStatus } from "../components/ui";
import { ProfileCard, ProfileSkeleton } from "../components/ProfileCard";
import { TickBox } from "../components/TickBox";
import { cn } from "../lib/cn";
import { parseProfile, relativeTime, toHex, toNpub } from "../lib/nostr";
import { fetchLatest, host, publishOne, type Latest, type NostrEvent, type PublishResult } from "../lib/relay";
import { api, type Identity, type ProfileFields } from "../lib/tauri";

const FIELDS: { key: keyof ProfileFields; label: string }[] = [
  { key: "picture", label: "picture" },
  { key: "about", label: "description" },
  { key: "website", label: "url" },
];
const BLANK: ProfileFields = { picture: "", about: "", website: "" };

function fieldsOf(ev: NostrEvent | null): ProfileFields {
  const p = parseProfile(ev);
  return { picture: p?.picture ?? "", about: p?.about ?? "", website: p?.website ?? "" };
}

/** Names of everything else in the profile, which an edit leaves alone. */
function otherFields(ev: NostrEvent | null): string[] {
  try {
    return Object.keys(JSON.parse(ev?.content ?? "{}")).filter((k) => !["picture", "about", "website"].includes(k));
  } catch {
    return [];
  }
}

type Loaded = Latest & { author: string };

export function NprofileSection({ read, onRead, targets, onTargets, selected, identities, colors, onPublished }: {
  read: string[];
  onRead: (next: string[]) => void;
  targets: string[];
  onTargets: (next: string[]) => void;
  selected: string | null;
  identities: Identity[];
  colors: [string, string];
  onPublished: () => void;
}) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [fields, setFields] = useState<ProfileFields>(BLANK);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [results, setResults] = useState<PublishResult[]>([]);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (selected) setQuery(toNpub(selected));
  }, [selected]);
  useEffect(() => () => abort.current?.abort(), []);

  const hex = toHex(query);

  const retrieve = async (author: string) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setLoading(true);
    setLoaded(null);
    setResults([]);
    setMessage("");
    setIsNew(false);
    const latest = await fetchLatest(read, author, 0, ctl.signal);
    if (ctl.signal.aborted) return;
    setLoading(false);
    setLoaded({ ...latest, author });
    setFields(fieldsOf(latest.event));
  };

  const event = loaded?.event ?? null;
  const original = fieldsOf(event);
  const changed = FIELDS.filter(({ key }) => fields[key].trim() !== original[key].trim());
  const identity = loaded ? identities.find((i) => i.pubkey === loaded.author) : undefined;
  const canSign = identity?.signer === "keychain";
  const others = otherFields(event);
  const badUrl = (v: string) => v.trim() !== "" && !/^https?:\/\//.test(v.trim());
  const invalid = badUrl(fields.picture) || badUrl(fields.website);
  const unreadable = event !== null && parseProfile(event) === null;

  const send = async (ev: NostrEvent) => {
    setBusy("publishing…");
    const out: PublishResult[] = [];
    await Promise.all(
      targets.map(async (url) => {
        out.push(await publishOne(url, ev));
        setResults([...out]);
      }),
    );
    const ok = out.filter((r) => r.ok).length;
    setMessage(`Accepted by ${ok} of ${out.length} relays.`);
    return ok;
  };

  const act = async (fn: () => Promise<void>) => {
    setResults([]);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy("");
    }
  };

  const publishEdit = () =>
    act(async () => {
      if (!loaded) return;
      const author = loaded.author;
      // A kind:0 replaces the whole profile, so make sure the one being replaced
      // is still the newest before signing over it.
      setBusy("checking for a newer profile…");
      const check = await fetchLatest(read, author, 0, new AbortController().signal);
      if (check.event && check.event.id !== event?.id && (!event || check.event.created_at >= event.created_at)) {
        setLoaded({ ...check, author });
        setFields(fieldsOf(check.event));
        setMessage("A newer profile turned up, so nothing was published. It's loaded now: make your edits again.");
        return;
      }
      if (check.answered.length === 0) throw new Error("No read relay answered, so the current profile couldn't be confirmed. Nothing was published.");
      setBusy("signing…");
      const signed = await api.signProfile(author, event, fields);
      const ok = await send(signed);
      if (ok > 0) {
        setLoaded({ ...loaded, event: signed });
        setFields(fieldsOf(signed));
        setIsNew(false);
        onPublished();
      }
    });

  return (
    <div className="space-y-8">
      <HeaderCard title="nprofile" role="publisher" colors={colors}>
        <form
          className="px-3 py-1.5 flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (hex) void retrieve(hex);
          }}
        >
          <KeyField value={query} onChange={setQuery} valid={hex !== null} disabled={busy !== ""} hint={loading ? <span className="text-primary/60 animate-pulse">retrieving…</span> : undefined} />
          <button disabled={!hex || read.length === 0 || busy !== ""} className={BTN_PRIMARY}>retrieve →</button>
        </form>
      </HeaderCard>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
        <div className="md:col-span-2 space-y-8 min-w-0">
          <Section title="Current profile" aside={event && <span className="font-mono text-[10px] text-muted-foreground/80">published {relativeTime(event.created_at)}</span>}>
            {loading ? <ProfileSkeleton /> : !loaded ? (
              <div className="border border-dashed border-border p-10 text-center">
                <p className="text-xs font-mono text-muted-foreground/70">Retrieve a profile to edit or republish it</p>
              </div>
            ) : event ? (
              unreadable ? <p className="bg-card border border-border p-5 text-xs font-mono text-amber-500/90">This profile's content isn't valid JSON, so it can't be edited here.</p> : <ProfileCard profile={parseProfile(event)!} />
            ) : (
              <div className="bg-card border border-border p-5">
                <p className="text-xs font-mono text-muted-foreground/80">{loaded.answered.length === 0 ? "None of the read relays answered" : "No kind:0 profile found on the read relays"}</p>
              </div>
            )}
            {loaded && loaded.failed.length > 0 && (
              <p className="mt-2 font-mono text-[10px] text-amber-500/90">No answer from {loaded.failed.map(host).join(", ")}. A newer profile could exist there.</p>
            )}
          </Section>

          {loaded && loaded.answered.length > 0 && !unreadable && (
            <Section title="Edit">
              <div className="bg-card border border-border p-4 space-y-3">
                {FIELDS.map(({ key, label }) => {
                  const dirty = changed.some((c) => c.key === key);
                  const common = {
                    id: `field-${key}`,
                    value: fields[key],
                    disabled: !canSign || busy !== "",
                    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setFields((f) => ({ ...f, [key]: e.target.value })),
                    className: cn(INPUT, "w-full text-[11px] py-1.5 disabled:opacity-60", dirty && "border-primary/50", key !== "about" && badUrl(fields[key]) && "border-red-400/60"),
                  };
                  return (
                    <div key={key}>
                      <div className="flex items-baseline gap-2 mb-1">
                        <label htmlFor={common.id} className="font-mono text-[10px] text-muted-foreground">{label}</label>
                        {key !== "about" && badUrl(fields[key]) && <span className="font-mono text-[10px] text-red-400/90">must start with https://</span>}
                        {dirty && <button onClick={() => setFields((f) => ({ ...f, [key]: original[key] }))} className="ml-auto font-mono text-[10px] text-muted-foreground/80 hover:text-primary transition-colors">undo</button>}
                      </div>
                      {key === "about" ? <textarea rows={4} {...common} /> : <input placeholder="https://…" spellCheck={false} {...common} />}
                    </div>
                  );
                })}
                {others.length > 0 && <p className="font-mono text-[10px] text-muted-foreground/80">Kept as they are: {others.join(", ")}</p>}
                {!canSign && (
                  <p className="font-mono text-[10px] text-amber-500/90">
                    {identity ? "This npub is remembered without its nsec." : "This npub isn't in Keys."} Add its nsec in Keys to edit the profile. You can still republish it unchanged.
                  </p>
                )}
                {canSign && !event && (
                  <label className="flex items-center gap-2 font-mono text-[10px] text-muted-foreground cursor-pointer">
                    <TickBox checked={isNew} onChange={setIsNew} />
                    This npub has no profile anywhere yet. Publishing would replace one.
                  </label>
                )}
                <div className="flex items-center gap-2 pt-1 flex-wrap">
                  <button onClick={() => void publishEdit()} disabled={!canSign || changed.length === 0 || invalid || (!event && !isNew) || targets.length === 0 || busy !== ""} className={BTN_PRIMARY}>
                    sign &amp; publish{changed.length > 0 && ` (${changed.map((c) => c.label).join(", ")})`}
                  </button>
                  {event && (
                    <button onClick={() => void act(async () => void (await send(event)))} disabled={targets.length === 0 || busy !== ""} title="Send the existing signed event to the target relays; no key needed" className={cn(BTN, "rounded text-[11px] px-3")}>
                      republish unchanged
                    </button>
                  )}
                  {busy && <span className="font-mono text-[10px] text-primary/70 animate-pulse">{busy}</span>}
                </div>
                {message && <p role="status" className="font-mono text-[10px] text-foreground/90">{message}</p>}
              </div>
            </Section>
          )}
        </div>

        <div className="space-y-6">
          <Section title="Publish to">
            <RelayList relays={targets} onChange={onTargets}
              status={(url) => {
                const r = results.find((x) => x.url === url);
                if (r) return { status: (r.ok ? "on" : "err") as DotStatus, label: r.ok ? "accepted" : "refused", title: r.message };
                return busy === "publishing…" ? { status: "connecting" } : undefined;
              }} />
            {results.filter((r) => !r.ok).map((r) => (
              <p key={r.url} className="mt-1 font-mono text-[10px] text-amber-500/90 break-words">{host(r.url)}: {r.message || "refused"}</p>
            ))}
          </Section>
          <Section title="Retrieve from">
            <RelayList relays={read} onChange={onRead} note="Shared with npub and blst."
              status={(url) => loaded?.answered.includes(url) ? { status: "eose" } : loaded?.failed.includes(url) ? { status: "err", label: "no answer" } : undefined} />
          </Section>
        </div>
      </div>
    </div>
  );
}
