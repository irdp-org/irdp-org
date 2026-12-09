"use client";

import { useState } from "react";
import { Plus, CalendarPlus, Check, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MonthView, type CalendarEventRow } from "./MonthView";
import { EventSheet } from "./EventSheet";
import { ActivityHistoryList, type ActivityHistoryRow } from "./ActivityHistoryList";

export function CalendarClient({
  month,
  events,
  activities,
  canManage,
  googleCalendars,
}: {
  month: Date;
  events: CalendarEventRow[];
  activities: ActivityHistoryRow[];
  canManage: boolean;
  googleCalendars: { label: string; url: string }[];
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {canManage && (
          <Button type="button" size="sm" className="self-start" onClick={() => setSheetOpen(true)}>
            <Plus className="h-4 w-4" /> เพิ่มกิจกรรมองค์กร
          </Button>
        )}
        <ActivityHistoryList activities={activities} canManage={canManage} />
        {googleCalendars.length > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => setSubscribeOpen(true)}>
            <CalendarPlus className="h-4 w-4" /> เพิ่มลง Google Calendar ของฉัน
          </Button>
        )}
      </div>
      <MonthView month={month} events={events} canManage={canManage} />
      {canManage && <EventSheet open={sheetOpen} onOpenChange={setSheetOpen} />}

      {/* One button per calendar: a browser only opens one new tab per tap,
          so the old "add all" button only ever added the first calendar. */}
      <Dialog open={subscribeOpen} onOpenChange={setSubscribeOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>เพิ่มลง Google Calendar ของฉัน</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            กดเพิ่มทีละปฏิทิน แล้วกด &ldquo;เพิ่ม&rdquo; ในหน้า Google ที่เปิดขึ้น (ใช้บัญชี @irdp.org)
          </p>
          <div className="flex flex-col gap-2">
            {googleCalendars.map((c) => (
              <a
                key={c.url}
                href={c.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setAdded((prev) => new Set(prev).add(c.url))}
                className="flex items-center justify-between rounded-xl border border-border px-3 py-2.5 text-sm hover:bg-surface"
              >
                <span className="font-medium text-foreground">{c.label}</span>
                {added.has(c.url) ? (
                  <span className="flex items-center gap-1 text-xs text-success"><Check className="h-4 w-4" /> เปิดแล้ว</span>
                ) : (
                  <span className="flex items-center gap-1 text-xs text-primary">เพิ่ม <ExternalLink className="h-3.5 w-3.5" /></span>
                )}
              </a>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            ถ้ากดบนมือถือแล้วไม่มีปุ่มให้เพิ่ม ลองทำบนคอมพิวเตอร์ครั้งเดียว ปฏิทินจะขึ้นในแอป Google Calendar บนมือถือเอง
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
