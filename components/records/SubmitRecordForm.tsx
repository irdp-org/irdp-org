"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Download, Lock, Paperclip, X } from "lucide-react";
import { createRecord, discardDraft, finalizeRecord, suggestProjects, type CreatedRecord } from "@/app/(app)/records/actions";
import { removeFile } from "@/app/(app)/files/actions";
import { FileTypeIcon } from "@/components/files/AttachmentList";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatBytes } from "@/lib/attachments-shared";
import { DEPARTMENT_DRIVES, WORK_FOLDERS, isIsoDate, recordFileBase, recordFileName, type RecordRule } from "@/lib/iso-records-shared";
import { uploadAttachment } from "@/lib/upload-client";

type Picked = { key: string; file: File; status: "waiting" | "uploading" | "done" | "error"; progress: number; attachmentId?: string; error?: string };

const selectClass = "h-9 w-full rounded-lg border border-input bg-background px-2 text-base md:text-sm";
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function SubmitRecordForm({
  rule,
  today,
  myId,
  myDepartmentId,
  departments,
  employees,
  blankForms,
}: {
  rule: RecordRule;
  today: string;
  myId: string;
  myDepartmentId: string | null;
  departments: { id: string; name: string }[];
  employees: { id: string; full_name: string; employee_code: string | null }[];
  blankForms: { href: string; name: string }[];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const [docDate, setDocDate] = useState(today);
  const [subject, setSubject] = useState("");
  const [note, setNote] = useState("");
  const [departmentId, setDepartmentId] = useState(departments.some((d) => d.id === myDepartmentId) ? myDepartmentId! : "");
  const [workFolder, setWorkFolder] = useState("");
  const [project, setProject] = useState("");
  const [roundNo, setRoundNo] = useState("1");
  const [carNo, setCarNo] = useState("");
  const [employeeId, setEmployeeId] = useState(myId);
  const [files, setFiles] = useState<Picked[]>([]);
  const [created, setCreated] = useState<CreatedRecord | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const needsProject = rule.shape === "project" || rule.shape === "product" || rule.shape === "dept_work";
  const isRound = rule.shape === "audit_round" || rule.shape === "review_round";
  const deptName = departments.find((d) => d.id === departmentId)?.name;
  const workFolders = rule.shape === "dept_work" && deptName ? (WORK_FOLDERS[DEPARTMENT_DRIVES[deptName]] ?? []) : [];
  const locked = !!created || sending;

  useEffect(() => {
    if (!needsProject || !isIsoDate(docDate)) return;
    let live = true;
    void suggestProjects({ ruleKey: rule.key, docDate, departmentId, workFolder }).then((s) => {
      if (live) setSuggestions(s);
    });
    return () => {
      live = false;
    };
  }, [needsProject, rule.key, docDate, departmentId, workFolder]);

  const patch = (key: string, p: Partial<Picked>) => setFiles((list) => list.map((f) => (f.key === key ? { ...f, ...p } : f)));

  function pick(list: FileList | null) {
    if (!list?.length) return;
    const added = Array.from(list).map((file): Picked => ({ key: newKey(), file, status: "waiting", progress: 0 }));
    setFiles((cur) => [...cur, ...added]);
  }

  async function drop(item: Picked) {
    setFiles((list) => list.filter((f) => f.key !== item.key));
    if (item.attachmentId) await removeFile(item.attachmentId).catch(() => {});
  }

  async function submit() {
    setError(null);
    if (!files.length) return setError("แนบไฟล์หรือถ่ายรูปฟอร์มที่กรอกแล้วก่อน");
    setSending(true);
    try {
      let record = created;
      if (!record) {
        const res = await createRecord({
          ruleKey: rule.key,
          docDate,
          subject,
          note,
          departmentId,
          workFolder,
          project,
          roundNo: isRound ? Number(roundNo) : null,
          carNo: carNo || null,
          employeeId,
        });
        if ("error" in res) return setError(res.error);
        record = res;
        setCreated(res);
      }

      let failed = 0;
      for (const item of files) {
        if (item.status === "done") continue;
        // A retry starts a fresh upload; drop the half-finished one first.
        if (item.attachmentId) await removeFile(item.attachmentId).catch(() => {});
        patch(item.key, { status: "uploading", progress: 0, error: undefined });
        try {
          await uploadAttachment({
            module: "record",
            recordId: record.id,
            file: item.file,
            onBegin: (attachmentId) => patch(item.key, { attachmentId }),
            onProgress: (progress) => patch(item.key, { progress }),
          });
          patch(item.key, { status: "done", progress: 100 });
        } catch (e) {
          failed++;
          patch(item.key, { status: "error", error: e instanceof Error ? e.message : "อัปโหลดไม่สำเร็จ" });
        }
      }
      if (failed) return setError(`อัปโหลดไม่สำเร็จ ${failed} ไฟล์ — กด "ส่งอีกครั้ง" หรือเอาไฟล์นั้นออก`);

      const res = await finalizeRecord(record.id);
      if (res.error) return setError(res.error);
      setDone(true);
    } catch {
      setError("ส่งไม่สำเร็จ ตรวจสัญญาณอินเทอร์เน็ตแล้วลองอีกครั้ง");
    } finally {
      setSending(false);
    }
  }

  async function discard() {
    if (!created) return;
    const res = await discardDraft(created.id);
    if (res.error) return setError(res.error);
    setCreated(null);
    setError(null);
    setFiles((list) => list.map((f) => ({ ...f, status: "waiting", progress: 0, attachmentId: undefined, error: undefined })));
  }

  if (done && created) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card px-4 py-8 text-center">
        <CheckCircle2 className="h-10 w-10 text-success" />
        <p className="font-medium">ส่งเข้าทะเบียนแล้ว</p>
        {created.refNo && <p className="rounded-lg bg-primary/10 px-3 py-1.5 text-base font-semibold text-primary">{created.refNo}</p>}
        <p className="break-words text-xs text-muted-foreground">
          เก็บที่ {created.folderPath}
          <br />
          ชื่อไฟล์ {created.fileBase}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/records?tab=register" className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
            ดูทะเบียน
          </Link>
          <Link href="/records" className="rounded-lg border border-border px-3 py-2 text-sm">
            ส่งฟอร์มอื่น
          </Link>
        </div>
      </div>
    );
  }

  const preview =
    subject.trim() && isIsoDate(docDate)
      ? recordFileName(recordFileBase(rule, { docDate, subject, refNo: created?.refNo ?? (carNo || null) }), files[0]?.file.name ?? "x.pdf", 1)
      : null;

  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {blankForms.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          ยังไม่มีฟอร์มเปล่า?
          {blankForms.map((f) => (
            <a key={f.href} href={f.href} className="inline-flex items-center gap-1 text-primary hover:underline">
              <Download className="h-3.5 w-3.5" /> ดาวน์โหลด
            </a>
          ))}
        </div>
      )}
      {rule.confidential && (
        <p className="flex items-center gap-1.5 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" /> บันทึกจำกัดสิทธิ์ — เห็นได้เฉพาะคุณ DCC/QMR และผู้ดูแลระบบ
        </p>
      )}

      <fieldset disabled={locked} className="flex flex-col gap-3 disabled:opacity-60">
        <div className="flex flex-col gap-1">
          <Label htmlFor="docDate">วันที่ในเอกสาร</Label>
          <Input id="docDate" type="date" className="h-9" value={docDate} onChange={(e) => setDocDate(e.target.value)} required />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="subject">เรื่อง (สั้นๆ)</Label>
          <Input id="subject" className="h-9" maxLength={80} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="เช่น เครื่องพิมพ์ชั้น 17, ชื่อโครงการ, เลขที่ PO" required />
          <p className="text-[11px] text-muted-foreground">ใช้ตั้งชื่อไฟล์ — ไม่ใส่ชื่อคน เลขบัตรประชาชน หรือเบอร์โทร</p>
        </div>

        {rule.byDepartment && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="dept">ฝ่ายเจ้าของเรื่อง</Label>
            <select
              id="dept"
              className={selectClass}
              value={departmentId}
              onChange={(e) => {
                setDepartmentId(e.target.value);
                setWorkFolder("");
              }}
              required
            >
              <option value="">เลือกฝ่าย</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {rule.shape === "dept_work" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="work">งานของฝ่าย</Label>
            <select id="work" className={selectClass} value={workFolder} onChange={(e) => setWorkFolder(e.target.value)} required>
              <option value="">เลือกงาน</option>
              {workFolders.map((w) => (
                <option key={w}>{w}</option>
              ))}
            </select>
          </div>
        )}
        {needsProject && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="project">{rule.shape === "product" ? "ผลิตภัณฑ์ (รหัส ชื่อย่อ)" : "โครงการ/งาน (รหัส ชื่อย่อ)"}</Label>
            <Input id="project" className="h-9" list="projectList" value={project} onChange={(e) => setProject(e.target.value)} placeholder="เช่น P70-012 ESG รุ่น7" required />
            <datalist id="projectList">
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
        )}
        {isRound && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="round">{rule.shape === "audit_round" ? "การตรวจครั้งที่ (ของปี)" : "ประชุมทบทวนครั้งที่ (ของปี)"}</Label>
            <Input id="round" type="number" min={1} max={30} className="h-9 w-28" value={roundNo} onChange={(e) => setRoundNo(e.target.value)} required />
          </div>
        )}
        {rule.shape === "car" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="car">{rule.carNumber === "issue" ? "เลข CAR เดิม (เว้นว่าง = ออกเลขใหม่ให้)" : "เลข CAR ที่อ้างถึง"}</Label>
            <Input id="car" className="h-9" value={carNo} onChange={(e) => setCarNo(e.target.value.toUpperCase())} placeholder="CAR-2570-001" required={rule.carNumber === "existing"} />
          </div>
        )}
        {rule.shape === "employee" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="emp">แฟ้มของพนักงาน</Label>
            <select id="emp" className={selectClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.full_name}
                  {e.employee_code ? ` (${e.employee_code})` : " — ยังไม่มีรหัส"}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="note">หมายเหตุ (ไม่บังคับ)</Label>
          <Textarea id="note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <Label>ฟอร์มที่กรอกแล้ว</Label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="lg" className="gap-1.5" disabled={sending} onClick={() => fileRef.current?.click()}>
            <Paperclip className="h-4 w-4" /> แนบไฟล์
          </Button>
          <Button type="button" variant="outline" size="lg" className="gap-1.5" disabled={sending} onClick={() => camRef.current?.click()}>
            <Camera className="h-4 w-4" /> ถ่ายรูป
          </Button>
          <input
            ref={fileRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={camRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        <ul className="flex flex-col gap-1.5">
          {files.map((f) => (
            <li key={f.key} className="flex flex-col gap-1 rounded-md border border-border bg-surface px-2 py-1.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <FileTypeIcon mime={f.file.type} className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate">{f.file.name}</span>
                <span className="shrink-0 text-muted-foreground">{formatBytes(f.file.size)}</span>
                {f.status === "uploading" && <span className="shrink-0 tabular-nums text-primary">{f.progress}%</span>}
                {f.status === "done" && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />}
                {!sending && (
                  <button type="button" onClick={() => drop(f)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-danger" aria-label={`เอา ${f.file.name} ออก`}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {f.error && <span className="text-danger">{f.error}</span>}
            </li>
          ))}
        </ul>
      </div>

      {preview && <p className="break-words text-[11px] text-muted-foreground">ระบบจะตั้งชื่อ: {preview}</p>}
      {created && !sending && (
        <p className="text-xs text-muted-foreground">
          สร้างรายการไว้แล้ว{created.refNo ? ` (${created.refNo})` : ""} ยังส่งไม่ครบ ·{" "}
          <button type="button" onClick={discard} className="text-danger hover:underline">
            ทิ้งร่างแล้วแก้ข้อมูล
          </button>
        </p>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <Button type="submit" size="lg" disabled={sending}>
        {sending ? "กำลังส่ง..." : created ? "ส่งอีกครั้ง" : "ส่งเข้าทะเบียน"}
      </Button>
    </form>
  );
}
