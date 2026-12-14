import Link from "next/link";
import { Logo, WordmarkLogo } from "./Logo";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { SignOutButton } from "./SignOutButton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getSignedAvatarUrl } from "@/lib/storage";
import type { Employee } from "@/lib/auth";
import { PresenceMenu } from "@/components/presence/PresenceMenu";
import { loadPresenceMap } from "@/lib/presence";

function initialsOf(fullName: string) {
  return fullName
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export async function TopBar({ employee }: { employee: Employee }) {
  const [avatarUrl, presence] = await Promise.all([
    getSignedAvatarUrl(employee.avatar_url),
    loadPresenceMap([employee.id]).then((m) => m.get(employee.id) ?? null),
  ]);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
      <div className="flex h-16 items-center justify-between px-4 md:px-6">
        <Link href="/" className="flex items-center gap-2">
          <Logo className="sm:hidden" />
          <WordmarkLogo className="hidden sm:block" />
        </Link>
        <div className="flex items-center gap-2">
          <NotificationBell />
          <PresenceMenu
            status={presence?.status ?? null}
            note={presence?.note ?? null}
            autoLabel={presence?.status ? null : presence?.label ?? null}
            avatar={
              <Avatar>
                {avatarUrl && <AvatarImage src={avatarUrl} alt={employee.full_name} />}
                <AvatarFallback>{initialsOf(employee.full_name)}</AvatarFallback>
              </Avatar>
            }
          />
          <SignOutButton />
        </div>
      </div>
    </header>
  );
}
