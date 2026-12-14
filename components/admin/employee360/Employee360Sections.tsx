import Link from "next/link";
import type { ReactNode } from "react";
import {
  Bus, Camera, CalendarDays, DoorOpen, ExternalLink, KeyRound, Laptop, ListTodo, Mail, MapPin, Package, PenLine, Printer, Wrench, Activity,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { formatThaiDate, bkkTimeHHMM, timeAgoTh } from "@/lib/format-th";
import { formatLeaveAmount, LEAVE_STATUS_LABELS_TH } from "@/lib/leave";
import { FIELD_STATUS_LABELS_TH } from "@/lib/ot";
import { statusLabel as taskStatusLabel } from "@/lib/tasks";
import { roleLabelTh } from "@/lib/rbac";
import { assetCategoryLabel } from "@/lib/asset-categories";
import { isOnline, type Employee360, type TimelineIcon } from "@/lib/employee-360";
import { presenceLabel } from "@/lib/presence-options";

// ---------------------------------------------------------------------------
// small building blocks
// ---------------------------------------------------------------------------

export function Section({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border border-border bg-white p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right text-foreground">{value || "—"}</span>
    </div>
  );
}

function Stat({ label, value, unit, hint, hintTone }: { label: string; value: ReactNode; unit?: string; hint?: string; hintTone?: "danger" | "muted" }) {
  return (
    <div className="rounded-xl bg-surface px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold text-foreground">
        {value}
        {unit && <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>}
        {hint && <span className={cn("ml-1.5 text-xs font-normal", hintTone === "danger" ? "text-danger" : "text-muted-foreground")}>{hint}</span>}
      </p>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-muted-foreground">{children}</p>;
}

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 rounded-full bg-surface">
      <div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
    </div>
  );
}

const shortDate = (v: string | null) => (v ? formatThaiDate(v.length === 10 ? `${v}T00:00:00+07:00` : v) : "—");
const dateTime = (v: string | null) => (v ? `${formatThaiDate(v)} ${bkkTimeHHMM(v)} น.` : "—");

function rangeLabel(startAt: string, endAt: string) {
  const s = formatThaiDate(startAt);
  const e = formatThaiDate(endAt);
  return s === e ? s : `${s} – ${e}`;
}

const TIMELINE_ICON: Record<TimelineIcon, typeof CalendarDays> = {
  leave: CalendarDays, field: MapPin, van: Bus, room: DoorOpen, camera: Camera, task: ListTodo, repair: Wrench, asset: Package, edit: PenLine, activity: Activity,
};

const STATUS_TEXT: Record<string, string> = { ...LEAVE_STATUS_LABELS_TH, ...FIELD_STATUS_LABELS_TH };

// ---------------------------------------------------------------------------
// header + KPIs
// ---------------------------------------------------------------------------

export function Employee360Header({ data, showAssets, editHref }: { data: Employee360; showAssets: boolean; editHref: string | null }) {
  const e = data.employee;
  const online = isOnline(data.presence.lastSeenAt);
  const computer = data.assets.held.find((a) => a.category === "notebook" || a.category === "desktop");
  const locker = data.assets.lockers[0];
  const initials = e.fullName.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join("");

  const facts = [
    { icon: Mail, text: e.email },
    ...(showAssets
      ? [
          { icon: Laptop, text: computer ? `${computer.assetTag ?? ""} ${computer.name}`.trim() : "ยังไม่มีคอม" },
          { icon: Printer, text: e.printerCode ? `รหัสพิมพ์ ${e.printerCode}` : "ยังไม่มีรหัสพิมพ์" },
          { icon: KeyRound, text: locker ? `ล็อกเกอร์ ${locker.assetTag ?? locker.name}` : "ไม่มีล็อกเกอร์" },
        ]
      : []),
  ];

  const summary = [
    data.tenure ? `ทำงานมา ${data.tenure.years > 0 ? `${data.tenure.years} ปี ` : ""}${data.tenure.months} เดือน` : "ไม่ระบุวันเริ่มงาน",
    data.presence.lastSeenAt ? (online ? "ออนไลน์อยู่" : `ใช้งานล่าสุด ${timeAgoTh(data.presence.lastSeenAt)}`) : null,
    data.today ? `วันนี้: ${data.today}` : null,
    data.presence.status ? presenceLabel(data.presence.status) + (data.presence.note ? ` · ${data.presence.note}` : "") : null,
  ].filter(Boolean);

  return (
    <div className="rounded-2xl border border-border bg-white p-4">
      <div className="flex items-start gap-4">
        <div className="relative shrink-0">
          <Avatar className="h-16 w-16">
            {e.avatarUrl && <AvatarImage src={e.avatarUrl} alt={e.fullName} />}
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          <span
            className={cn("absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white", online ? "bg-success" : "bg-muted-foreground/30")}
            title={online ? "ออนไลน์" : "ออฟไลน์"}
          />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-foreground">
            {e.fullName}
            {e.nickname && <span className="font-normal text-muted-foreground"> ({e.nickname})</span>}
          </p>
          <p className="text-sm text-muted-foreground">{[e.position, e.departmentName].filter(Boolean).join(" · ")}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {e.employeeCode && <Chip>{e.employeeCode}</Chip>}
            <Chip>{roleLabelTh[e.role]}</Chip>
            <Chip tone={e.status === "active" ? "success" : "muted"}>
              {e.status === "active" ? "ทำงานอยู่" : e.status === "inactive" ? "ลาออก/ปิดบัญชี" : "รอเชื่อมบัญชี"}
            </Chip>
          </div>
        </div>
        {editHref && (
          <Link href={editHref} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-surface">
            แก้ไข
          </Link>
        )}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{summary.join(" · ")}</p>
      <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
        {facts.map(({ icon: Icon, text }, i) => (
          <span key={i} className="flex min-w-0 items-center gap-2 text-foreground">
            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{text}</span>
          </span>
        ))}
      </div>
    </div>
  );
}


function Chip({ children, tone }: { children: ReactNode; tone?: "success" | "muted" }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-medium",
        tone === "success" ? "bg-success/10 text-success" : "bg-surface text-muted-foreground"
      )}
    >
      {children}
    </span>
  );
}

export function Employee360Kpis({ data, showAssets }: { data: Employee360; showAssets: boolean }) {
  const k = data.kpi;
  return (
    <div className={cn("grid gap-2", showAssets ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
      <Stat label="พักร้อนคงเหลือ" value={k.vacationLeftDays ?? "—"} unit={k.vacationEntitledDays != null ? `/ ${k.vacationEntitledDays} วัน` : "วัน"} />
      {showAssets && <Stat label="ทรัพย์สินที่ถือ" value={k.assetsHeld} unit="ชิ้น" />}
      <Stat label="งานค้าง" value={k.openTasks} hint={k.overdueTasks > 0 ? `เกิน ${k.overdueTasks}` : undefined} hintTone="danger" />
      <Stat label="OT ปีนี้" value={k.otHours} unit="ชม." />
    </div>
  );
}

// ---------------------------------------------------------------------------
// panels
// ---------------------------------------------------------------------------

export function OverviewPanel({ data, year, showCompleteness }: { data: Employee360; year: number; showCompleteness: boolean }) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Section title="ความเคลื่อนไหวล่าสุด">
        {data.timeline.length === 0 ? (
          <Empty>ยังไม่มีความเคลื่อนไหว</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {data.timeline.map((t, i) => {
              const Icon = TIMELINE_ICON[t.icon];
              return (
                <li key={i} className="flex items-center gap-3 py-2 text-sm">
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-foreground">{t.text}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t.meta ? `${STATUS_TEXT[t.meta] ?? t.meta} · ` : ""}
                    {timeAgoTh(t.at)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      <div className="flex flex-col gap-4">
        <Section title={`วันลา ปี ${year + 543}`}>
          <LeaveBars data={data} />
        </Section>
        {showCompleteness && (
          <Section title={`ข้อมูลครบ ${data.completeness.percent}%`}>
            <div className="h-1.5 rounded-full bg-surface">
              <div
                className={cn("h-1.5 rounded-full", data.completeness.percent >= 80 ? "bg-success" : "bg-amber-500")}
                style={{ width: `${data.completeness.percent}%` }}
              />
            </div>
            {data.completeness.missing.length > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">ยังขาด: {data.completeness.missing.join(", ")}</p>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}

function LeaveBars({ data }: { data: Employee360 }) {
  return (
    <div className="flex flex-col gap-3">
      {data.leave.balances.map((b) => (
        <div key={b.code} className="flex flex-col gap-1">
          <div className="flex justify-between text-sm">
            <span className="text-foreground">{b.label}</span>
            <span className="text-muted-foreground">
              ใช้ {b.usedDays} / {b.entitledDays} วัน · เหลือ <span className="font-medium text-foreground">{b.availableDays}</span>
            </span>
          </div>
          <Bar value={b.usedDays} max={b.entitledDays} />
        </div>
      ))}
    </div>
  );
}

export function PersonalPanel({ data, showViewers }: { data: Employee360; showViewers: boolean }) {
  const e = data.employee;
  const age = e.ageYears;
  const contract = [
    e.contractDays.vacation != null ? `พักร้อน ${e.contractDays.vacation}` : null,
    e.contractDays.sick != null ? `ป่วย ${e.contractDays.sick}` : null,
    e.contractDays.personal != null ? `กิจ ${e.contractDays.personal}` : null,
  ].filter(Boolean);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Section title="งาน">
        <Row label="รหัสพนักงาน" value={e.employeeCode} />
        <Row label="ฝ่าย" value={e.departmentName} />
        <Row label="ตำแหน่ง" value={e.position} />
        <Row label="สิทธิ์ในระบบ" value={roleLabelTh[e.role]} />
        <Row label="วันเริ่มงาน" value={e.hireDate ? `${shortDate(e.hireDate)}${data.tenure ? ` (${data.tenure.years} ปี ${data.tenure.months} เดือน)` : ""}` : null} />
        <Row label="สิทธิ์ลาตามสัญญา" value={contract.length ? `${contract.join(" · ")} วัน` : "ตามระเบียบ"} />
      </Section>
      <Section title="ติดต่อและส่วนตัว">
        <Row label="อีเมล" value={e.email} />
        <Row label="เบอร์โทร" value={e.phone} />
        <Row label="เบอร์โต๊ะ" value={e.deskPhone} />
        <Row label="วันเกิด" value={e.birthdate ? `${shortDate(e.birthdate)}${age != null ? ` (${age} ปี)` : ""}` : null} />
        <Row label="ที่อยู่" value={e.address} />
      </Section>
      <Section title="ประวัติการศึกษา">
        {e.education.length === 0 ? (
          <Empty>ยังไม่มีข้อมูล</Empty>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {e.education.map((x, i) => (
              <li key={i}>
                <span className="text-foreground">{x.degree}</span>
                <span className="text-muted-foreground"> · {x.institution}{x.year ? ` (${x.year})` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="ประวัติการทำงานและการอบรม">
        {e.workHistory.length === 0 && e.trainingHistory.length === 0 ? (
          <Empty>ยังไม่มีข้อมูล</Empty>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {e.workHistory.map((x, i) => (
              <li key={`w${i}`}>
                <span className="text-foreground">{x.position}</span>
                <span className="text-muted-foreground">
                  {" "}· {x.company}
                  {x.startYear || x.endYear ? ` (${[x.startYear, x.endYear].filter(Boolean).join("–")})` : ""}
                </span>
              </li>
            ))}
            {e.trainingHistory.map((x, i) => (
              <li key={`t${i}`} className="text-muted-foreground">
                อบรม: <span className="text-foreground">{x.name}</span>
                {x.organizer ? ` · ${x.organizer}` : ""}
                {x.year ? ` (${x.year})` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="บัญชีและการใช้งานระบบ" className="md:col-span-2">
        <div className="grid gap-x-8 md:grid-cols-2">
          <div>
            <Row label="บัญชี Google" value={data.account.linked ? "เชื่อมแล้ว" : "ยังไม่เคยเข้าระบบ"} />
            <Row label="เข้าระบบครั้งแรก" value={dateTime(data.account.firstLoginAt)} />
            <Row label="ล็อกอินล่าสุด" value={dateTime(data.account.lastSignInAt)} />
            <Row label="ใช้งานล่าสุด" value={data.presence.lastSeenAt ? `${dateTime(data.presence.lastSeenAt)} (${timeAgoTh(data.presence.lastSeenAt)})` : "—"} />
            <Row label="ลายเซ็นในระบบ" value={e.hasSignature ? "มีแล้ว" : "ยังไม่มี"} />
          </div>
          <div>
            <p className="py-1.5 text-sm text-muted-foreground">
              แก้ไขข้อมูลล่าสุด: {data.lastEdit ? `${dateTime(data.lastEdit.at)} โดย ${data.lastEdit.byName}` : "—"}
            </p>
            {data.editHistory.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-primary">ประวัติการแก้ไข ({data.editHistory.length})</summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {data.editHistory.map((h, i) => (
                    <li key={i} className="text-xs text-muted-foreground">
                      {dateTime(h.at)} · {h.byName}: <span className="text-foreground">{h.fields.join(", ")}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {showViewers && data.viewers.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-primary">ผู้เปิดดูหน้านี้ล่าสุด</summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {data.viewers.map((v, i) => (
                    <li key={i} className="text-xs text-muted-foreground">{dateTime(v.at)} · {v.byName}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}

export function AssetsPanel({ data }: { data: Employee360 }) {
  const a = data.assets;
  return (
    <div className="flex flex-col gap-4">
      <Section
        title={`ถืออยู่ตอนนี้ (${a.held.length + a.lockers.length})`}
        action={
          <Link href="/admin/assets" className="inline-flex items-center gap-1 text-xs text-primary">
            จัดการทรัพย์สิน <ExternalLink className="h-3 w-3" />
          </Link>
        }
      >
        {a.held.length + a.lockers.length === 0 ? (
          <Empty>ไม่มีทรัพย์สินที่ถืออยู่</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {[...a.held, ...a.lockers].map((x) => (
              <li key={x.id} className="flex items-center gap-3 py-2 text-sm">
                {x.category === "locker_key" ? (
                  <KeyRound className="h-4 w-4 shrink-0 text-muted-foreground" />
                ) : (
                  <Laptop className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-foreground">
                    <span className="font-mono text-xs text-muted-foreground">{x.assetTag ?? "—"}</span> {x.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {assetCategoryLabel(x.category)}
                    {x.since ? ` · รับเมื่อ ${shortDate(x.since)}` : ""}
                    {x.accepted ? "" : " · ยังไม่กดยืนยันรับ"}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={`ประวัติรับ–คืน · เคยใช้คอม ${a.computersUsed} เครื่อง`}>
        {a.history.length === 0 ? (
          <Empty>ยังไม่มีประวัติ</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {a.history.map((h, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate text-foreground">
                  <span className="font-mono text-xs text-muted-foreground">{h.assetTag ?? "—"}</span> {h.name}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {shortDate(h.assignedAt)} → {h.returnedAt ? shortDate(h.returnedAt) : <span className="text-foreground">ใช้อยู่</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

export function TimeLeavePanel({ data, timelineHref }: { data: Employee360; timelineHref: string }) {
  const f = data.field;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Section title="วันลาคงเหลือ">
          <LeaveBars data={data} />
          {data.leave.balances.some((b) => b.prevYearLeftDays != null) && (
            <p className="mt-3 text-xs text-muted-foreground">
              เหลือจากปีก่อน (ไม่ยกมา):{" "}
              {data.leave.balances.filter((b) => b.prevYearLeftDays != null).map((b) => `${b.label} ${b.prevYearLeftDays} วัน`).join(" · ")}
            </p>
          )}
        </Section>
        <Section title="นอกสถานที่ / OT / WFH (อนุมัติแล้ว)">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="นอกสถานที่" value={f.counts.offsite} unit="ครั้ง" />
            <Stat label="WFH" value={f.counts.wfh} unit="ครั้ง" />
            <Stat label="OT" value={f.counts.ot} unit="ครั้ง" />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            ชั่วโมง OT รวม <span className="font-medium text-foreground">{f.ot.total}</span> ชม. (×1: {f.ot.x1} · ×1.5: {f.ot.x15} · ×3: {f.ot.x3})
          </p>
        </Section>
      </div>
      <Section title={`รายการลา (${data.leave.requests.length})`}>
        {data.leave.requests.length === 0 ? (
          <Empty>ไม่มีการลาในปีนี้</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {data.leave.requests.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="text-foreground">{l.label} · {rangeLabel(l.startAt, l.endAt)}</p>
                  {l.reason && <p className="truncate text-xs text-muted-foreground">{l.reason}</p>}
                </div>
                <span className="shrink-0 text-right text-xs text-muted-foreground">
                  {formatLeaveAmount(l.hours)}
                  <br />
                  {STATUS_TEXT[l.status] ?? l.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section
        title={`นอกสถานที่ / OT / WFH (${f.items.length})`}
        action={
          <Link href={timelineHref} className="inline-flex items-center gap-1 text-xs text-primary">
            ไทม์ไลน์รายวัน <ExternalLink className="h-3 w-3" />
          </Link>
        }
      >
        {f.items.length === 0 ? (
          <Empty>ไม่มีรายการในปีนี้</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {f.items.slice(0, 30).map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="text-foreground">{x.label} · {shortDate(x.date)}</p>
                  <p className="text-xs text-muted-foreground">
                    {x.checkIn ? `เข้า ${bkkTimeHHMM(x.checkIn)}` : x.plannedStart ? `แผน ${bkkTimeHHMM(x.plannedStart)}` : ""}
                    {x.checkOut ? ` · ออก ${bkkTimeHHMM(x.checkOut)}${x.autoOut ? " (อัตโนมัติ)" : ""}` : x.plannedEnd ? `–${bkkTimeHHMM(x.plannedEnd)}` : ""}
                    {x.reason ? ` · ${x.reason}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-right text-xs text-muted-foreground">
                  {x.otHours ? `OT ${x.otHours} ชม.` : ""}
                  <br />
                  {STATUS_TEXT[x.status] ?? x.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={`บันทึกเวลาทำงาน · ${data.worklogs.days} วัน${data.worklogs.autoClosed ? ` (ระบบปิดให้ ${data.worklogs.autoClosed})` : ""}`}>
        {data.worklogs.recent.length === 0 ? (
          <Empty>ยังไม่มีบันทึก</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {data.worklogs.recent.map((w, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate text-foreground">{shortDate(w.date)}{w.tasks ? ` · ${w.tasks}` : ""}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {w.start?.slice(0, 5) ?? "—"}–{w.end?.slice(0, 5) ?? "—"}
                  {w.endAuto ? " (อัตโนมัติ)" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

export function UsagePanel({ data }: { data: Employee360 }) {
  const b = data.bookings;
  const t = data.tasks;
  const BOOKING_ICON = { van: Bus, van_passenger: Bus, room: DoorOpen, camera: Camera } as const;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="จองรถตู้" value={b.vanOwn} unit="ครั้ง" hint={b.vanPassenger ? `ร่วมเดินทาง ${b.vanPassenger}` : undefined} />
        <Stat label="จองห้องประชุม" value={b.room} unit="ครั้ง" />
        <Stat label="จองกล้อง" value={b.camera} unit="ครั้ง" hint={b.cameraHours ? `${b.cameraHours} ชม.` : undefined} />
        <Stat label="เบิกค่าเดินทาง" value={data.travel.count} unit="ครั้ง" hint={data.travel.totalAmount ? `${data.travel.totalAmount.toLocaleString("th-TH")} บ.` : undefined} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Section title="การจองล่าสุด">
          {b.recent.length === 0 ? (
            <Empty>ไม่มีการจองในปีนี้</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {b.recent.map((x, i) => {
                const Icon = BOOKING_ICON[x.kind];
                return (
                  <li key={i} className="flex items-center gap-3 py-2 text-sm">
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-foreground">{x.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{shortDate(x.startAt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section
          title={`งานที่ได้รับ · ค้าง ${data.kpi.openTasks} · เสร็จ ${t.byStatus.done ?? 0} · มอบหมายให้คนอื่น ${t.created}`}
          action={
            <Link href="/tasks" className="inline-flex items-center gap-1 text-xs text-primary">
              ระบบงาน <ExternalLink className="h-3 w-3" />
            </Link>
          }
        >
          {t.open.length === 0 ? (
            <Empty>ไม่มีงานค้าง</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {t.open.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate text-foreground">{x.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {taskStatusLabel(x.status)}
                    {x.dueDate ? ` · ${shortDate(x.dueDate)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title={`แจ้งซ่อม IT (${t.itRequests.length})`}>
          {t.itRequests.length === 0 ? (
            <Empty>ไม่เคยแจ้งซ่อม</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {t.itRequests.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate text-foreground">{x.title}</p>
                    {x.resultNote && <p className="truncate text-xs text-muted-foreground">ผล: {x.resultNote}</p>}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {taskStatusLabel(x.status, "it_request")} · {shortDate(x.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title={`กิจกรรม/อบรมที่เช็คอิน (${data.activities.length})`}>
          {data.activities.length === 0 ? (
            <Empty>ไม่มีในปีนี้</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {data.activities.slice(0, 15).map((x, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate text-foreground">
                    {x.isTraining && <span className="mr-1 rounded bg-primary/10 px-1 text-[10px] text-primary">อบรม</span>}
                    {x.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{shortDate(x.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
