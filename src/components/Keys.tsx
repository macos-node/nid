// The remembered keypairs: a popup behind the nav button that was "Log in with
// Nostr" on the web, because the selected key feeds all three sections.
import { useEffect, useRef, useState } from "react";
import { KeyRound, Eye, Pencil, X } from "lucide-react";
import { cn } from "../lib/cn";
import { shortNpub, toHex, type Profile } from "../lib/nostr";
import { inApp, type Identity } from "../lib/tauri";
import { BTN, BTN_PRIMARY, INPUT } from "./ui";

export function KeysButton({ active, profile, onClick }: { active: Identity | null; profile: Profile | null; onClick: () => void }) {
  if (!active) {
    return (
      <button onClick={onClick} className="font-mono text-[11px] px-2 py-1 border border-border text-muted-foreground hover:text-primary hover:border-primary/30 transition-colors flex items-center gap-1.5 whitespace-nowrap">
        <KeyRound size={12} /> Keys
      </button>
    );
  }
  const label = active.label || profile?.nip05 || profile?.display_name || profile?.name || shortNpub(active.npub);
  return (
    <button onClick={onClick} title={`${active.npub} — open keys`} className="font-mono text-[11px] px-1.5 py-1 border border-primary/30 text-primary/80 hover:text-primary hover:border-primary/60 transition-colors flex items-center gap-1.5 whitespace-nowrap">
      {profile?.picture?.startsWith("https://") ? (
        <span className="w-4 h-4 rounded-full shrink-0 bg-cover bg-center ring-1 ring-primary/30" style={{ backgroundImage: `url(${JSON.stringify(profile.picture)})` }} aria-hidden />
      ) : (
        <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
      )}
      <span className="max-w-[11rem] truncate">{label}</span>
    </button>
  );
}

export function KeysDialog({ open, onClose, identities, active, keychainError, configPath, onSelect, onAdd, onRename, onRemove }: {
  open: boolean;
  onClose: () => void;
  identities: Identity[];
  active: string | null;
  keychainError: string | null;
  configPath: string;
  onSelect: (pubkey: string) => void;
  onAdd: (key: string, label: string) => Promise<void>;
  onRename: (pubkey: string, label: string) => Promise<void>;
  onRemove: (pubkey: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ pubkey: string; label: string } | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
    if (!open) {
      // Never leave a typed nsec sitting in the page.
      setKey("");
      setLabel("");
      setError("");
      setConfirming(null);
      setRenaming(null);
    }
  }, [open]);

  const secret = key.trim().startsWith("nsec1");
  const usable = secret || toHex(key) !== null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Keys"
      className="m-auto w-[34rem] max-w-[calc(100vw-3rem)] bg-card text-foreground border border-border p-0 backdrop:bg-black/70"
    >
      <div className="divide-y divide-border">
        <div className="px-4 py-2.5 flex items-center gap-3">
          <h2 className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">Keys</h2>
          <button onClick={onClose} aria-label="Close" className="ml-auto text-muted-foreground hover:text-primary transition-colors">
            <X size={14} />
          </button>
        </div>

        {keychainError && <p className="px-4 py-2 font-mono text-[10px] text-red-400/90">Keychain unavailable: {keychainError}</p>}

        <div className="max-h-72 overflow-y-auto divide-y divide-border/60">
          {identities.length === 0 && (
            <p className="px-4 py-6 text-center font-mono text-[11px] text-muted-foreground/70">No remembered keys yet</p>
          )}
          {identities.map((i) => (
            <div key={i.pubkey} className={cn("px-4 py-2", i.pubkey === active && "bg-primary/5")}>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => {
                    onSelect(i.pubkey);
                    onClose();
                  }}
                  aria-current={i.pubkey === active}
                  className="flex-1 min-w-0 flex items-center gap-3 text-left group"
                >
                  <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", i.pubkey === active ? "bg-primary" : "bg-muted-foreground/20")} />
                  <span className="min-w-0">
                    {i.label && <span className="block font-mono text-[11px] text-foreground group-hover:text-primary transition-colors truncate">{i.label}</span>}
                    <span className="block font-mono text-[10px] text-muted-foreground group-hover:text-primary transition-colors truncate">{i.npub}</span>
                  </span>
                </button>
                <span title={i.signer === "keychain" ? "nsec stored in the OS keychain" : "npub only — can't sign"} className="shrink-0 inline-flex items-center gap-1 font-mono text-[9px] text-muted-foreground/80">
                  {i.signer === "keychain" ? <><KeyRound size={10} /> keychain</> : <><Eye size={10} /> npub only</>}
                </span>
                <button
                  onClick={() => {
                    setConfirming(null);
                    setRenaming({ pubkey: i.pubkey, label: i.label });
                  }}
                  aria-label={`Rename ${i.label || shortNpub(i.npub)}`}
                  title="Rename"
                  className="shrink-0 px-1 text-muted-foreground/50 hover:text-primary transition-colors"
                >
                  <Pencil size={10} />
                </button>
                <button onClick={() => { setRenaming(null); setConfirming(i.pubkey); }} aria-label="Forget this key" title="Forget" className="shrink-0 px-1 font-mono text-[10px] text-muted-foreground/50 hover:text-red-400 transition-colors">×</button>
              </div>
              {renaming?.pubkey === i.pubkey && (
                <form
                  className="mt-2 ml-4 flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      await onRename(i.pubkey, renaming.label);
                      setRenaming(null);
                    });
                  }}
                >
                  <input
                    autoFocus
                    value={renaming.label}
                    onChange={(e) => setRenaming({ pubkey: i.pubkey, label: e.target.value })}
                    onKeyDown={(e) => {
                      // Escape leaves the rename, not the whole popup.
                      if (e.key !== "Escape") return;
                      e.preventDefault();
                      setRenaming(null);
                    }}
                    maxLength={60}
                    placeholder="label (empty to clear)"
                    aria-label="New label"
                    className={cn(INPUT, "flex-1 min-w-0")}
                  />
                  <button disabled={busy} className={BTN}>save</button>
                  <button type="button" onClick={() => setRenaming(null)} className={BTN}>cancel</button>
                </form>
              )}
              {confirming === i.pubkey && (
                <div className="mt-2 ml-4 flex items-center gap-2">
                  <p className="flex-1 font-mono text-[10px] text-muted-foreground leading-relaxed">
                    {i.signer === "keychain" ? "Deletes the nsec from the keychain. nid can't restore it, so keep your own copy." : "Removes this npub from the list."}
                  </p>
                  <button disabled={busy} onClick={() => void run(() => onRemove(i.pubkey)).then(() => setConfirming(null))} className={cn(BTN, "border-red-400/50 text-red-400 hover:text-red-400 hover:border-red-400")}>forget</button>
                  <button onClick={() => setConfirming(null)} className={BTN}>keep</button>
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          className="p-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await onAdd(key.trim(), label.trim());
              setKey("");
              setLabel("");
            });
          }}
        >
          <div className="flex gap-2">
            <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="nsec1… to sign, or npub1… to watch" aria-label="nsec or npub" className={cn(INPUT, "flex-1 min-w-0")} />
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="label" aria-label="Label" className={cn(INPUT, "w-28")} />
            <button disabled={!usable || busy || !inApp} className={BTN_PRIMARY}>remember</button>
          </div>
          {error && <p className="font-mono text-[10px] text-red-400/90">{error}</p>}
          <p className="font-mono text-[10px] text-muted-foreground/70 leading-relaxed">
            {inApp ? "An nsec goes to the OS keychain and is only read to sign a profile. The npub and label are saved with the app's settings." : "Keys need the desktop app; this is the browser preview."}
          </p>
          {configPath && <p className="font-mono text-[10px] text-muted-foreground/70 break-all select-text">Settings: {configPath}</p>}
        </form>
      </div>
    </dialog>
  );
}
