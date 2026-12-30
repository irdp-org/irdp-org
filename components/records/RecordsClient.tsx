"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Download, FileUp, Lock, Search } from "lucide-react";
import { cancelRecord, discardDraft } from "@/app/(app)/records/actions";
import { AttachmentList } from "@/components/files/AttachmentList";
import { EmptyState } from "@/components/shell/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AttachmentDto } from "@/lib/attachments-shared";
import { buildCsv, triggerDownload } from "@/lib/export-csv";
import { formatThaiDate } from "@/lib/format-th";

export type FormItem = {
  id: string;
  code: string | null;
  title: string;
  pm: string;
  /** Set when the filled-in form can be sent to the register. */
  ruleKey: string | null;
  /** Set when a web menu already produces this record. */
  systemHref: string | null;
  /** A published form the DCC hasn't given a folder yet. */
  unset: boolean;
  downloads: { href: string; label: string }[];
};

export type RecordRow = {
  id: string;
  code: string | null;
  title: string;
  subject: string;
  refNo: string | null;
  note: string | null;
  docDate: string;
  submitter: string;
  department: string;
  folderPath: string;
  confidential: boolean;
  retentionText: string;
  retentionDue: string | null;
  status: "draft" | "active" | "cancelled";
  cancelReason: string | null;
  createdAt: string;
  mine: boolean;
  canCancel: boolean;
  files: AttachmentDto[];
};

const STATUS_TH = { draft: "ยังส่งไม่ครบ", active: "ในทะเบียน", cancelled: "ยกเลิกแล้ว" } as const;
const STATUS_CLASS = { draft: "bg-warning/15 text-warning", active: "bg-success/10 text-success", cancelled: "bg-muted text-muted-foreground" } as const;
const selectClass = "h-9 rounded-lg border border-input bg-background px-2 text-sm";
const beYearOf = (iso: string) => String(Number(iso.slice(0, 4)) + 543);

export function RecordsClient({
  forms,
  pmTitles,
  records,
  initialTab,
}: {
  forms: FormItem[];
  pmTitles: Record<string, string>;
  records: RecordRow[];
  initialTab: "forms" | "register";
}) {
  const [tab, setTab] = useState(initialTab);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 sm:max-w-sm">
        {(["forms", "register"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-lg px-3 py-2 text-sm font-medium ${tab === t ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            {t === "forms" ? "แบบฟอร์ม" : `ทะเบียนบันทึก (${records.length})`}
          </button>
        ))}
      </div>
      {tab === "forms" ? <Forms forms={forms} pmTitles={pmTitles} /> : <Register records={records} />}
    </div>
  );
}

function Forms({ forms, pmTitles }: { forms: FormItem[]; pmTitles: Record<string, string> }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const q = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const map = new Map<string, FormItem[]>();
    for (const f of forms) {
      if (q && !`${f.code ?? ""} ${f.title} ${f.pm} ${pmTitles[f.pm] ?? ""}`.toLowerCase().includes(q)) continue;
      map.set(f.pm, [...(map.get(f.pm) ?? []), f]);
    }
    return [...map.entries()];
  }, [forms, pmTitles, q]);

  const toggle = (pm: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(pm)) next.add(pm);
      return next;
    });

  return (
    <div className="flex flex-col gap-2">
      <label className="relative block sm:max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input className="h-9 pl-8" placeholder="ค้นรหัสหรือชื่อฟอร์ม" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {groups.length === 0 && <EmptyState icon={Search} title="ไม่พบแบบฟอร์ม" />}
      {groups.map(([pm, list]) => {
        const shown = q !== "" || open.has(pm);
        return (
          <div key={pm} className="overflow-hidden rounded-xl border border-border bg-card">
            <button type="button" onClick={() => toggle(pm)} aria-expanded={shown} className="flex w-full items-center gap-2 px-3 py-3 text-left">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground">{pmTitles[pm] ?? pm}</span>
                <span className="block text-xs text-muted-foreground">
                  {pm} · {list.length} รายการ
                </span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${shown ? "rotate-180" : ""}`} />
            </button>
            {shown && (
              <ul className="divide-y divide-border border-t border-border">
                {list.map((f) => (
                  <li key={f.id} className="flex flex-col gap-2 px-3 py-2.5 md:flex-row md:items-center">
                    <div className="min-w-0 flex-1">
                      {f.code && <p className="text-xs font-medium text-primary">{f.code}</p>}
                      <p className="text-sm text-foreground">{f.title}</p>
                      {f.unset && <p className="text-xs text-muted-foreground">ยังไม่เปิดรับส่ง — แจ้ง DCC</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {f.downloads.map((d) => (
                        <a key={d.href} href={d.href} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted">
                          <Download className="h-3.5 w-3.5" /> {d.label}
                        </a>
                      ))}
                      {f.ruleKey && (
                        <Link
                          href={`/records/new?rule=${encodeURIComponent(f.ruleKey)}`}
                          className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/80"
                        >
                          <FileUp className="h-3.5 w-3.5" /> ส่งที่กรอกแล้ว
                        </Link>
                      )}
                      {f.systemHref && (
                        <Link href={f.systemHref} className="rounded-lg px-2 py-1.5 text-xs text-primary hover:underline">
                          ทำในระบบ →
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Register({ records }: { records: RecordRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [year, setYear] = useState("");
  const [department, setDepartment] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const years = [...new Set(records.map((r) => beYearOf(r.docDate)))].sort().reverse();
  const departments = [...new Set(records.map((r) => r.department))].sort((a, b) => a.localeCompare(b, "th"));
  const q = query.trim().toLowerCase();
  const rows = records.filter(
    (r) =>
      (!year || beYearOf(r.docDate) === year) &&
      (!department || r.department === department) &&
      (!q || `${r.code ?? ""} ${r.title} ${r.subject} ${r.refNo ?? ""} ${r.submitter}`.toLowerCase().includes(q))
  );

  const run = (action: () => Promise<{ error?: string }>) =>
    startTransition(async () => {
      setError(null);
      const res = await action();
      if (res.error) return setError(res.error);
      setCancelId(null);
      setReason("");
      router.refresh();
    });

  function exportCsv() {
    const csv = buildCsv(
      ["วันที่ในเอกสาร", "รหัสฟอร์ม", "ชื่อบันทึก", "เรื่อง", "เลขที่", "ฝ่าย", "ผู้ส่ง", "ส่งเมื่อ", "ที่เก็บ", "อายุเก็บ", "ครบอายุ", "สถานะ", "เหตุผลที่ยกเลิก"],
      rows.map((r) => [
        formatThaiDate(r.docDate),
        r.code,
        r.title,
        r.subject,
        r.refNo,
        r.department,
        r.submitter,
        formatThaiDate(r.createdAt),
        r.folderPath,
        r.retentionText,
        r.retentionDue ? formatThaiDate(r.retentionDue) : "",
        STATUS_TH[r.status],
        r.cancelReason,
      ])
    );
    triggerDownload(`ทะเบียนบันทึก${year ? `_${year}` : ""}.csv`, csv);
  }

  if (records.length === 0) return <EmptyState icon={FileUp} title="ยังไม่มีบันทึกในทะเบียน" description='เลือกแท็บ "แบบฟอร์ม" แล้วกด "ส่งที่กรอกแล้ว"' />;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-full sm:max-w-xs" placeholder="ค้นเรื่อง รหัส เลขที่ ผู้ส่ง" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className={selectClass} value={year} onChange={(e) => setYear(e.target.value)} aria-label="ปี">
          <option value="">ทุกปี</option>
          {years.map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <select className={selectClass} value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="ฝ่าย">
          <option value="">ทุกฝ่าย</option>
          {departments.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <Button type="button" variant="outline" size="lg" className="gap-1.5" onClick={exportCsv}>
          <Download className="h-4 w-4" /> ส่งออก Excel
        </Button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {rows.length === 0 && <EmptyState icon={Search} title="ไม่พบรายการ" />}
      {rows.map((r) => (
        <article key={r.id} className={`flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3 ${r.status === "cancelled" ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-primary">{r.code ?? "ไม่มีแบบฟอร์ม"}</span>
            {r.refNo && <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">{r.refNo}</span>}
            <span className={`rounded-full px-2 py-0.5 font-medium ${STATUS_CLASS[r.status]}`}>{STATUS_TH[r.status]}</span>
            {r.confidential && (
              <span className="inline-flex items-center gap-0.5 text-muted-foreground">
                <Lock className="h-3 w-3" /> จำกัดสิทธิ์
              </span>
            )}
          </div>
          <p className="text-sm font-medium text-foreground">{r.subject}</p>
          <p className="text-xs text-muted-foreground">{r.title}</p>
          <p className="text-xs text-muted-foreground">
            ลงวันที่ {formatThaiDate(r.docDate)} · {r.submitter} · {r.department}
          </p>
          <p className="break-words text-[11px] text-muted-foreground">
            {r.folderPath}
            <br />
            เก็บ {r.retentionText}
            {r.retentionDue ? ` (ถึง ${formatThaiDate(r.retentionDue)})` : ""}
          </p>
          {r.note && <p className="text-xs text-foreground">{r.note}</p>}
          {r.cancelReason && <p className="text-xs text-danger">ยกเลิกเพราะ: {r.cancelReason}</p>}
          <AttachmentList items={r.files} compact />

          {r.status === "draft" && r.mine && (
            <button type="button" disabled={pending} onClick={() => run(() => discardDraft(r.id))} className="self-start text-xs text-danger hover:underline">
              ทิ้งร่างนี้ แล้วส่งใหม่
            </button>
          )}
          {r.canCancel &&
            (cancelId === r.id ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input className="h-8 min-w-40 flex-1" placeholder="เหตุผลที่ยกเลิก เช่น ส่งผิดไฟล์" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button type="button" size="sm" variant="destructive" disabled={pending || !reason.trim()} onClick={() => run(() => cancelRecord(r.id, reason))}>
                  ยืนยันยกเลิก
                </Button>
                <button type="button" onClick={() => setCancelId(null)} className="text-xs text-muted-foreground hover:underline">
                  ไม่ยกเลิก
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setCancelId(r.id);
                  setReason("");
                }}
                className="self-start text-xs text-muted-foreground hover:text-danger"
              >
                ยกเลิกรายการ
              </button>
            ))}
        </article>
      ))}
    </div>
  );
}
