"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, UserRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { setPresenceStatus } from "@/app/(app)/profile/presence-actions";
import type { PresenceStatusT } from "@/lib/database.types";
import { cn } from "@/lib/utils";
import { PRESENCE_OPTIONS } from "@/lib/presence-options";

const OPTIONS = PRESENCE_OPTIONS;

/** Avatar in the top bar: opens a small menu to set today's status, plus the profile link. */
export function PresenceMenu({
  avatar,
  status,
  note,
  autoLabel,
}: {
  avatar: ReactNode;
  status: PresenceStatusT | null;
  note: string | null;
  /** From today's leave / field requests, shown when no status is set. */
  autoLabel: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(note ?? "");
  const [isPending, startTransition] = useTransition();
  const current = OPTIONS.find((o) => o.value === status);

  function choose(value: PresenceStatusT | null) {
    startTransition(async () => {
      await setPresenceStatus(value, text);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="relative rounded-full" aria-label="สถานะและโปรไฟล์">
          {avatar}
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-background",
              current?.dot ?? "bg-success"
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2">
        <p className="px-2 pb-1 pt-1 text-xs text-muted-foreground">
          สถานะวันนี้{!status && autoLabel ? ` · ระบบแสดง "${autoLabel}"` : ""}
        </p>
        <ul className="flex flex-col">
          {OPTIONS.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                disabled={isPending}
                onClick={() => choose(o.value)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface"
              >
                <span className={cn("h-2.5 w-2.5 rounded-full", o.dot)} />
                <span className="flex-1 text-left">{o.label}</span>
                {status === o.value && <Check className="h-4 w-4 text-primary" />}
              </button>
            </li>
          ))}
        </ul>
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="ข้อความสั้น เช่น อยู่ห้องประชุมใหญ่"
          maxLength={80}
          className="mt-1 h-8 text-sm"
        />
        {status && (
          <button type="button" disabled={isPending} onClick={() => choose(null)} className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-surface">
            ล้างสถานะ (หมดอายุเองตอนสิ้นวัน)
          </button>
        )}
        <div className="mt-1 border-t border-border pt-1">
          <Link href="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface">
            <UserRound className="h-4 w-4 text-muted-foreground" /> โปรไฟล์ของฉัน
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
