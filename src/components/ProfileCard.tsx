import { useState } from "react";
import type { Profile } from "../lib/nostr";

function Avatar({ src }: { src: string }) {
  const [broken, setBroken] = useState(false);
  if (broken || !/^https:\/\//i.test(src)) {
    return <div title="picture could not be loaded" className="w-12 h-12 rounded-full bg-muted/20 shrink-0 border border-border" />;
  }
  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      className="w-12 h-12 rounded-full object-cover shrink-0 border border-border"
      onError={() => setBroken(true)}
    />
  );
}

export function ProfileCard({ profile }: { profile: Profile }) {
  return (
    <div className="bg-card border border-border p-5 flex items-start gap-4">
      {profile.picture && <Avatar key={profile.picture} src={profile.picture} />}
      <div className="flex-1 min-w-0 space-y-1">
        <p className="font-mono font-bold text-sm text-foreground truncate">
          {profile.display_name ?? profile.name ?? <span className="text-muted-foreground/60">unnamed</span>}
        </p>
        {profile.name && profile.display_name && profile.name !== profile.display_name && (
          <p className="font-mono text-[10px] text-muted-foreground/70">@{profile.name}</p>
        )}
        {profile.nip05 && <p className="text-[10px] font-mono text-muted-foreground/80 truncate">{profile.nip05}</p>}
        {profile.about && <p className="text-xs text-muted-foreground mt-2 leading-relaxed whitespace-pre-wrap break-words">{profile.about}</p>}
        {profile.website && <p className="text-[10px] font-mono text-muted-foreground/80 mt-1 truncate">↗ {profile.website}</p>}
        {profile.lud16 && <p className="text-[10px] font-mono text-muted-foreground/80 mt-1 truncate">⚡ {profile.lud16}</p>}
      </div>
    </div>
  );
}

export function ProfileSkeleton() {
  return (
    <div className="bg-card border border-border p-5 flex items-start gap-4 animate-pulse">
      <div className="w-12 h-12 rounded-full bg-border shrink-0" />
      <div className="flex-1 space-y-2 pt-1">
        <div className="h-3.5 w-32 bg-border rounded" />
        <div className="h-2.5 w-20 bg-border/70 rounded" />
        <div className="h-2.5 w-48 bg-border/50 rounded mt-3" />
      </div>
    </div>
  );
}
