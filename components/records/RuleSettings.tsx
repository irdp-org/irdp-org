"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { listRuleFolders, resetRecordRule, saveRecordRule, setRecordHidden } from "@/app/(app)/records/rules/actions";
import { EmptyState } from "@/components/shell/EmptyState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { RecordShape } from "@/lib/iso-records-shared";

export type RuleItem = {
  /** "form": a published form. "record": something a PM asks to keep that has no form. */
  kind: "form" | "record";
  ruleKey: string | null;
  docCode: string | null;
  pmCode: string;
  title: string;
  /** A web menu already produces this record: nothing to set. */
  system: boolean;
  hasEditable: boolean;
  webSet: boolean;
  inFile: boolean;
  locked: boolean;
  hidden: boolean;
  location: string | null;
  current: {
    byDepartment: boolean;
    drive: string;
    folder: string[];
    shape: RecordShape;
    confidential: boolean;
    keep: "doc_date" | "forever" | "manual";
    months: number | null;
    keepText: string;
  } | null;
};

const selectClass = "h-9 w-full rounded-lg border border-input bg-background px-2 text-base md:text-sm";
const DEPT = "@dept";
const todo = (i: RuleItem) => i.kind === "form" && !i.system && (!i.current || !i.hasEditable);
type Pm = { code: string; title: string };
const NEW_RECORD: RuleItem = { kind: "record", ruleKey: null, docCode: null, pmCode: "", title: "", system: false, hasEditable: true, webSet: false, inFile: false, locked: false, hidden: false, location: null, current: null };

export function RuleSettings({ items, drives, pms }: { items: RuleItem[]; drives: string[]; pms: Pm[] }) {
  const router = useRouter();
  const forms = items.filter((i) => i.kind === "form");
  const records = items.filter((i) => i.kind === "record");
  const pending = items.filter(todo);
  const tabs = { todo: `ต้องทำ (${pending.length})`, forms: `แบบฟอร์ม (${forms.length})`, records: `ไม่มีฟอร์ม (${records.length})` };
  const [filter, setFilter] = useState<keyof typeof tabs>(pending.length ? "todo" : "forms");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<RuleItem | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const q = query.trim().toLowerCase();
  const source = filter === "todo" ? pending : filter === "forms" ? forms : records;
  const list = source.filter((i) => !q || `${i.docCode ?? ""} ${i.title} ${i.pmCode}`.toLowerCase().includes(q));

  const run = (action: () => Promise<{ error?: string }>) => {
    setError(null);
    setConfirmKey(null);
    startTransition(async () => {
      const res = await action();
      if (res.error) return setError(res.error);
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 sm:max-w-md">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-lg px-1 py-2 text-xs font-medium sm:text-sm ${filter === f ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            {tabs[f]}
          </button>
        ))}
      </div>
      <label className="relative block sm:max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input className="h-9 pl-8" placeholder="ค้นรหัสหรือชื่อ" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {filter === "records" && (
        <>
          <p className="text-xs text-muted-foreground">บันทึกที่ PM ให้เก็บโดยไม่มีแบบฟอร์ม ถ้า PM ตัดรายการไหนออกให้กด &ldquo;ซ่อน&rdquo; — บันทึกที่ส่งแล้วยังอยู่</p>
          <Button type="button" size="sm" className="self-start" onClick={() => setEditing(NEW_RECORD)}>
            <Plus className="h-3.5 w-3.5" /> เพิ่มรายการ
          </Button>
        </>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      {list.length === 0 && <EmptyState icon={Search} title={filter === "todo" && !q ? "ไม่มีรายการค้าง" : "ไม่พบรายการ"} />}
      {list.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {list.map((i) => (
            <li key={i.docCode ?? i.ruleKey} className="flex flex-col gap-2 px-3 py-2.5 md:flex-row md:items-center">
              <div className={`min-w-0 flex-1 ${i.hidden ? "opacity-60" : ""}`}>
                <p className="text-xs font-medium text-primary">{i.docCode ?? i.pmCode}</p>
                <p className="text-sm text-foreground">{i.title}</p>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">
                  {i.system ? "ทำในระบบ" : i.current ? `${i.location} · เก็บ ${i.current.keepText}` : "ยังไม่เปิดรับส่ง"}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {!i.system && !i.current && <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">ยังไม่ตั้งที่เก็บ</span>}
                  {!i.system && !i.hasEditable && <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">ไม่มีไฟล์ Word/Excel</span>}
                  {i.hidden && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">ซ่อนอยู่</span>}
                  {i.webSet && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">ตั้งจากหน้าเว็บ</span>}
                </div>
              </div>
              {!i.system && (
                <div className="flex flex-wrap items-center gap-2">
                  {!i.hasEditable && (
                    <Link href="/qms" className="text-xs text-primary hover:underline">
                      แนบ Word/Excel →
                    </Link>
                  )}
                  <Button type="button" size="sm" variant={i.current ? "outline" : "default"} onClick={() => setEditing(i)}>
                    {i.current ? "แก้" : "ตั้งที่เก็บ"}
                  </Button>
                  {i.kind === "record" && (
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run(() => setRecordHidden(i.ruleKey!, !i.hidden))}>
                      {i.hidden ? "นำกลับมา" : "ซ่อน"}
                    </Button>
                  )}
                  {i.kind === "record" && !i.inFile && (
                    confirmKey === i.ruleKey ? (
                      <>
                        <button type="button" className="text-xs text-danger" disabled={busy} onClick={() => run(() => resetRecordRule(i.ruleKey!))}>
                          ยืนยันลบ
                        </button>
                        <button type="button" className="text-xs text-muted-foreground" onClick={() => setConfirmKey(null)}>
                          ยกเลิก
                        </button>
                      </>
                    ) : (
                      <button type="button" className="text-xs text-muted-foreground hover:text-danger" onClick={() => setConfirmKey(i.ruleKey)}>
                        ลบ
                      </button>
                    )
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          {editing && <RuleForm key={editing.docCode ?? editing.ruleKey ?? "new"} item={editing} drives={drives} pms={pms} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** One dropdown per folder level; stops when the chosen folder has no template folders under it. */
function FolderPicker({ drive, folder, onChange }: { drive: string; folder: string[]; onChange: (f: string[]) => void }) {
  const [lists, setLists] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const isDept = drive === DEPT;
  const depth = isDept ? 1 : Math.min(folder.length + 1, 3);
  const keyOf = (level: number) => JSON.stringify([drive, ...folder.slice(0, level)]);

  const asked = useRef(new Set<string>());

  useEffect(() => {
    for (let level = 0; level < depth; level++) {
      const path = folder.slice(0, level);
      const key = JSON.stringify([drive, ...path]);
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      listRuleFolders(isDept ? "" : drive, path)
        .then((res) => {
          if ("error" in res) setError(res.error);
          else setLists((cur) => ({ ...cur, [key]: res.folders }));
        })
        .catch(() => setError("อ่านโฟลเดอร์จาก Drive ไม่สำเร็จ"));
    }
  }, [drive, folder, depth, isDept]);

  if (error) return <p className="text-xs text-danger">{error}</p>;

  return (
    <div className="flex flex-col gap-1.5">
      {Array.from({ length: depth }, (_, level) => {
        const options = lists[keyOf(level)];
        if (!options) return <p key={level} className="text-xs text-muted-foreground">กำลังอ่านโฟลเดอร์…</p>;
        if (level > 0 && options.length === 0) return null;
        return (
          <select
            key={level}
            aria-label={level === 0 ? "โฟลเดอร์" : "โฟลเดอร์ย่อย"}
            className={selectClass}
            value={folder[level] ?? ""}
            onChange={(e) => onChange(e.target.value ? [...folder.slice(0, level), e.target.value] : folder.slice(0, level))}
          >
            <option value="">{level === 0 ? "เลือกโฟลเดอร์" : "ใส่ในโฟลเดอร์ด้านบนเลย"}</option>
            {options.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        );
      })}
    </div>
  );
}

function RuleForm({ item, drives, pms, onDone }: { item: RuleItem; drives: string[]; pms: Pm[]; onDone: () => void }) {
  const router = useRouter();
  const c = item.current;
  const [title, setTitle] = useState(item.title);
  const [pmCode, setPmCode] = useState(item.pmCode);
  const inYears = !!c?.months && c.months % 12 === 0;
  const [drive, setDrive] = useState(c ? (c.byDepartment ? DEPT : c.drive) : "");
  const [folder, setFolder] = useState<string[]>(c?.folder ?? []);
  const [shape, setShape] = useState<RecordShape>(c?.shape ?? "year");
  const [confidential, setConfidential] = useState(c?.confidential ?? false);
  const [keep, setKeep] = useState(c?.keep ?? "doc_date");
  const [keepNumber, setKeepNumber] = useState(c?.months ? String(inYears ? c.months / 12 : c.months) : "");
  const [keepUnit, setKeepUnit] = useState<"year" | "month">(c?.months && !inYears ? "month" : "year");
  const [keepText, setKeepText] = useState(c?.keep === "manual" ? c.keepText : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const restricted = drive.includes("(จำกัด)");

  const run = (action: () => Promise<{ error?: string }>) => {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if (res.error) return setError(res.error);
      router.refresh();
      onDone();
    });
  };

  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() =>
          saveRecordRule({
            docCode: item.docCode,
            ruleKey: item.ruleKey,
            title,
            pmCode,
            byDepartment: drive === DEPT,
            drive: drive === DEPT ? "" : drive,
            folder,
            shape,
            confidential: confidential || restricted,
            keep,
            keepNumber: Number(keepNumber),
            keepUnit,
            keepText,
          })
        );
      }}
    >
      <DialogHeader>
        <DialogTitle className="pr-8 leading-snug">{item.docCode ? `${item.docCode} ${item.title}` : item.ruleKey ? item.title : "เพิ่มรายการบันทึก"}</DialogTitle>
      </DialogHeader>

      {item.kind === "record" && (
        <div className="flex flex-col gap-1.5">
          <Label>ชื่อรายการ</Label>
          <Input className="h-9" placeholder="เช่น รายงานการประชุมฝ่าย" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label>อยู่ในกลุ่มระเบียบ (PM)</Label>
        <select className={selectClass} value={pmCode} onChange={(e) => setPmCode(e.target.value)}>
          <option value="">เลือกระเบียบ</option>
          {item.pmCode && !pms.some((p) => p.code === item.pmCode) && <option value={item.pmCode}>{item.pmCode} (ยังไม่ประกาศใช้)</option>}
          {pms.map((p) => (
            <option key={p.code} value={p.code}>
              {p.code} {p.title}
            </option>
          ))}
        </select>
      </div>

      {item.locked ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          เก็บที่ {item.location} — โครงโฟลเดอร์แบบพิเศษ แก้ได้เฉพาะอายุเก็บและความลับ
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label>เก็บที่ไดรฟ์</Label>
            <select
              className={selectClass}
              value={drive}
              onChange={(e) => {
                setDrive(e.target.value);
                setFolder([]);
                if (e.target.value !== DEPT && shape === "dept_work") setShape("year");
              }}
            >
              <option value="">เลือกไดรฟ์</option>
              <option value={DEPT}>ไดรฟ์ของฝ่ายผู้ส่ง</option>
              {drives.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          {drive && (
            <div className="flex flex-col gap-1.5">
              <Label>จัดแยก</Label>
              <select className={selectClass} value={shape} onChange={(e) => setShape(e.target.value as RecordShape)}>
                <option value="year">แยกโฟลเดอร์ตามปี พ.ศ.</option>
                <option value="project">แยกตามปี แล้วตามโครงการ/งาน</option>
                <option value="flat">ไม่แยก ใส่รวมในโฟลเดอร์</option>
                {drive === DEPT && <option value="dept_work">เก็บคู่กับงาน/โครงการของฝ่าย</option>}
              </select>
            </div>
          )}
          {drive && shape !== "dept_work" && (
            <div className="flex flex-col gap-1.5">
              <Label>โฟลเดอร์</Label>
              <FolderPicker key={drive} drive={drive} folder={folder} onChange={setFolder} />
            </div>
          )}
        </>
      )}

      <div className="flex flex-col gap-1.5">
        <Label>อายุการเก็บ</Label>
        <select className={selectClass} value={keep} onChange={(e) => setKeep(e.target.value as typeof keep)}>
          <option value="doc_date">นับจากวันที่ในเอกสาร</option>
          <option value="forever">ตลอดไป</option>
          <option value="manual">ตามเงื่อนไข (พิมพ์เอง)</option>
        </select>
        {keep === "doc_date" && (
          <div className="flex gap-2">
            <Input className="h-9" type="number" inputMode="numeric" min={1} aria-label="จำนวน" placeholder="จำนวน" value={keepNumber} onChange={(e) => setKeepNumber(e.target.value)} />
            <select className={selectClass} aria-label="หน่วย" value={keepUnit} onChange={(e) => setKeepUnit(e.target.value as "year" | "month")}>
              <option value="year">ปี</option>
              <option value="month">เดือน</option>
            </select>
          </div>
        )}
        {keep === "manual" && <Input className="h-9" placeholder="เช่น 3 ปีหลังปิดโครงการ" value={keepText} onChange={(e) => setKeepText(e.target.value)} />}
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={confidential || restricted} disabled={restricted} onChange={(e) => setConfidential(e.target.checked)} />
        <span>
          บันทึกลับ
          <span className="block text-xs text-muted-foreground">เห็นได้เฉพาะผู้ส่ง DCC/QMR และผู้ดูแลระบบ</span>
        </span>
      </label>

      {error && <p className="break-all text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "กำลังบันทึก…" : "บันทึก"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
          ยกเลิก
        </Button>
        {item.webSet && (item.kind === "form" || item.inFile) && (
          <button type="button" disabled={busy} onClick={() => run(() => resetRecordRule(item.ruleKey!))} className="ml-auto text-xs text-muted-foreground hover:text-danger">
            {item.inFile ? "กลับไปใช้ค่าเดิม" : "ลบการตั้งค่า"}
          </button>
        )}
      </div>
    </form>
  );
}
