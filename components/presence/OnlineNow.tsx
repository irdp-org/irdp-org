import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAvatarUrl } from "@/lib/storage";
import { loadPresenceMap } from "@/lib/presence";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

const MAX_SHOWN = 10;

/** Home-page strip: who is using the system right now. Hidden when nobody else is. */
export async function OnlineNow({ meId }: { meId: string }) {
  const presence = await loadPresenceMap();
  const onlineIds = [...presence.entries()].filter(([id, p]) => p.online && id !== meId).map(([id]) => id);
  if (onlineIds.length === 0) return null;

  const { data: people } = await createAdminClient()
    .from("employees")
    .select("id, full_name, nickname, avatar_url")
    .in("id", onlineIds)
    .eq("status", "active");
  const list = people ?? [];
  if (list.length === 0) return null;

  return (
    <div className="mx-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-white px-4 py-2.5 md:mx-6">
      <Link href="/directory" className="flex shrink-0 items-center gap-2 text-sm text-foreground">
        <span className="h-2 w-2 rounded-full bg-success" />
        ออนไลน์ตอนนี้ {list.length} คน
      </Link>
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        {list.slice(0, MAX_SHOWN).map((p) => {
          const src = getAvatarUrl(p.avatar_url);
          const label = p.nickname || p.full_name;
          return (
            <Link key={p.id} href={`/directory?person=${p.id}`} aria-label={p.full_name} className="rounded-full">
              <Avatar className="h-9 w-9" title={p.full_name}>
                {src && <AvatarImage src={src} alt={p.full_name} />}
                <AvatarFallback className="text-[10px]">{label.slice(0, 2)}</AvatarFallback>
              </Avatar>
            </Link>
          );
        })}
      </span>
      {list.length > MAX_SHOWN && <span className="shrink-0 text-xs text-muted-foreground">+{list.length - MAX_SHOWN}</span>}
    </div>
  );
}
