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
    <Link
      href="/directory"
      className="mx-4 flex items-center gap-3 rounded-2xl border border-border bg-white px-4 py-2.5 hover:bg-surface md:mx-6"
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-success" />
      <span className="shrink-0 text-sm text-foreground">ออนไลน์ตอนนี้ {list.length} คน</span>
      <span className="flex min-w-0 -space-x-2 overflow-hidden">
        {list.slice(0, MAX_SHOWN).map((p) => {
          const src = getAvatarUrl(p.avatar_url);
          const label = p.nickname || p.full_name;
          return (
            <Avatar key={p.id} className="h-7 w-7 border-2 border-white" title={p.full_name}>
              {src && <AvatarImage src={src} alt={p.full_name} />}
              <AvatarFallback className="text-[10px]">{label.slice(0, 2)}</AvatarFallback>
            </Avatar>
          );
        })}
      </span>
      {list.length > MAX_SHOWN && <span className="shrink-0 text-xs text-muted-foreground">+{list.length - MAX_SHOWN}</span>}
    </Link>
  );
}
