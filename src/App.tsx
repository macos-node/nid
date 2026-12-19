import { useCallback, useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { KeysButton, KeysDialog } from "./components/Keys";
import { GitHubLink, NstartHand } from "./components/Links";
import { VersionChip } from "./components/VersionChip";
import { cn } from "./lib/cn";
import { parseProfile, toNpub, type Profile } from "./lib/nostr";
import { fetchLatest } from "./lib/relay";
import { api, inApp, type AppState, type Relays } from "./lib/tauri";
import { TITLE, useTheme } from "./lib/theme";
import { BlstSection, type BlastPreset } from "./sections/BlstSection";
import { NprofileSection } from "./sections/NprofileSection";
import { NpubSection } from "./sections/NpubSection";
import { ToolsSection } from "./sections/ToolsSection";

const TABS = ["npub", "blst", "nprofile", "tools"] as const;
type Tab = (typeof TABS)[number];
const TAB_KEY = "nid.tab";

// Only the browser preview uses these; the app's defaults live in store.rs.
const PREVIEW: AppState = {
  identities: [],
  active: null,
  relays: {
    read: ["wss://relay.nfunc.xyz", "wss://nos.lol"],
    blstTargets: ["wss://git.upleb.uk"],
    profileTargets: ["wss://nos.lol"],
  },
  keychainError: null,
  configPath: "",
};

export default function App() {
  const { theme, cycle } = useTheme();
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState("");
  const [keysOpen, setKeysOpen] = useState(false);
  const [preset, setPreset] = useState<BlastPreset | null>(null);
  const [blasting, setBlasting] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileStamp, setProfileStamp] = useState(0);
  const [tab, setTab] = useState<Tab>(() => {
    const t = localStorage.getItem(TAB_KEY) as Tab | null;
    return t && TABS.includes(t) ? t : "npub";
  });

  const reload = useCallback(async () => setState(inApp ? await api.loadState() : PREVIEW), []);
  useEffect(() => {
    reload().catch((e) => setError(String(e)));
    if (inApp) getVersion().then(setVersion).catch(() => {});
  }, [reload]);
  useEffect(() => localStorage.setItem(TAB_KEY, tab), [tab]);

  // The nav button shows the selected key's avatar and name, as the web login did.
  const active = state?.active ?? null;
  const readKey = state?.relays.read.join("|") ?? "";
  useEffect(() => {
    setProfile(null);
    if (!active || !readKey) return;
    const ctl = new AbortController();
    void fetchLatest(readKey.split("|"), active, 0, ctl.signal, (ev) => setProfile(parseProfile(ev)));
    return () => ctl.abort();
  }, [active, readKey, profileStamp]);
  const onPublished = useCallback(() => setProfileStamp((n) => n + 1), []);

  if (!state) {
    return <p className="p-8 font-mono text-xs text-muted-foreground">{error ? `nid could not start: ${error}` : ""}</p>;
  }

  const setRelays = (patch: Partial<Relays>) => {
    const relays = { ...state.relays, ...patch };
    setState({ ...state, relays });
    if (inApp) api.setRelays(relays).catch((e) => setError(`Relay list not saved: ${e}`));
  };
  const guard = (p: Promise<unknown>) => void p.then(reload).catch((e) => setError(String(e)));

  const { relays, identities } = state;
  const colors = TITLE[theme];
  const read = { read: relays.read, onRead: (r: string[]) => setRelays({ read: r }) };

  return (
    <div className="h-full flex flex-col">
      <nav className="border-b border-border px-6 py-3 shrink-0">
        <div className="max-w-5xl mx-auto flex items-center gap-4">
          <button onClick={cycle} title="Change theme" className="font-sans font-bold text-2xl tracking-tight select-none shrink-0">
            <span className="text-primary">n</span>
            <span className="text-accent">id</span>
          </button>
          {version && <VersionChip version={version} />}
          <div className="flex-1 flex justify-center items-center gap-x-1" role="tablist" aria-label="Sections">
            {TABS.map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "font-mono text-[12px] px-3 py-1 border-b transition-colors whitespace-nowrap inline-flex items-center gap-1.5",
                  tab === t ? "text-primary border-primary/60" : "text-muted-foreground border-transparent hover:text-primary",
                )}
              >
                {t}
                {t === "blst" && blasting && <span title="running" className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
              </button>
            ))}
          </div>
          <GitHubLink href="https://github.com/macos-node/nid" />
          <NstartHand />
          <KeysButton active={identities.find((i) => i.pubkey === active) ?? null} profile={profile} onClick={() => setKeysOpen(true)} />
        </div>
      </nav>

      {error && (
        <div role="alert" className="border-b border-red-400/30 bg-red-400/10 px-6 py-1.5 flex items-center gap-3 font-mono text-[10px] text-red-400">
          <span className="flex-1">{error}</span>
          <button onClick={() => setError("")} aria-label="Dismiss">×</button>
        </div>
      )}

      {/* All of them stay mounted, so a republish run carries on while another tab is open. */}
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto w-full px-6 py-6">
          <div hidden={tab !== "npub"}>
            <NpubSection
              relays={relays.read}
              onRelays={read.onRead}
              selected={active}
              colors={colors}
              remembered={(hex) => identities.some((i) => i.pubkey === hex)}
              onRemember={inApp ? (hex) => guard(api.addIdentity(toNpub(hex), "")) : undefined}
              onBlast={blasting ? undefined : (author, kinds) => {
                setPreset({ author, kinds });
                setTab("blst");
              }}
            />
          </div>
          <div hidden={tab !== "blst"}>
            <BlstSection {...read} targets={relays.blstTargets} onTargets={(r) => setRelays({ blstTargets: r })} selected={active} preset={preset} colors={colors} onRunning={setBlasting} />
          </div>
          <div hidden={tab !== "nprofile"}>
            <NprofileSection {...read} targets={relays.profileTargets} onTargets={(r) => setRelays({ profileTargets: r })} selected={active} identities={identities} colors={colors} onPublished={onPublished} />
          </div>
          <div hidden={tab !== "tools"}>
            <ToolsSection colors={colors} relays={relays.read} />
          </div>
        </div>
      </main>

      <KeysDialog
        open={keysOpen}
        onClose={() => setKeysOpen(false)}
        identities={identities}
        active={active}
        keychainError={state.keychainError}
        configPath={state.configPath}
        onSelect={(pk) => guard(api.setActive(pk))}
        onAdd={async (key, label) => {
          await api.addIdentity(key, label);
          await reload();
        }}
        onRename={async (pk, label) => {
          await api.renameIdentity(pk, label);
          await reload();
        }}
        onRemove={async (pk) => {
          await api.removeIdentity(pk);
          await reload();
        }}
      />
    </div>
  );
}
