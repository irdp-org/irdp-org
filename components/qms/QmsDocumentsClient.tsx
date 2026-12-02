"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  FileText,
  ExternalLink,
  Plus,
  History,
  Trash2,
  Users,
  X,
  Download,
  Paperclip,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  uploadQmsDocument,
  obsoleteQmsDocument,
  deleteQmsDocument,
  addDcc,
  removeDcc,
  addConfidentialReader,
  removeConfidentialReader,
  attachQmsEditableFile,
  removeQmsEditableFile,
} from "@/app/(app)/qms/actions";
import type { QmsDocTypeT, QmsDocTypeCodeT, QmsDocStatusT } from "@/lib/database.types";
import { DOC_TYPE_CODE_LABEL, PROCESS_LABEL } from "@/lib/qms-dar";

/** Editable Word/Excel source of a form. Opened in the Google Drive viewer
 * (view-only, Drive's own download button); restricted documents instead go
 * through /api/qms/files/[id] because their Drive files are not shared. */
export type QmsDocFile = { id: string; label: string | null; file_name: string; google_file_id: string };

const fileKind = (f: QmsDocFile) => (/\.xlsx?$/i.test(f.file_name) ? "Excel" : "Word");

export type QmsDocRow = {
  files: QmsDocFile[];
  id: string;
  doc_code: string;
  title: string;
  doc_type: QmsDocTypeT;
  /** QM/PM/WI/FM/SD — null only on rows uploaded before DAR existed. */
  doc_type_code: QmsDocTypeCodeT | null;
  process_code: string | null;
  department_id: string;
  version: string;
  status: QmsDocStatusT;
  effective_date: string;
  superseded_by: string | null;
  google_file_id: string;
  google_view_url: string;
  file_size_bytes: number | null;
  confidentiality: string | null;
  created_at: string;
};

// Older rows only carry the legacy doc_type (which folds SD into "form").
const LEGACY_TO_CODE: Record<QmsDocTypeT, QmsDocTypeCodeT> = {
  manual: "QM",
  procedure: "PM",
  work_instruction: "WI",
  form: "FM",
};
const docTypeCodeOf = (d: QmsDocRow): QmsDocTypeCodeT => d.doc_type_code ?? LEGACY_TO_CODE[d.doc_type];

const TYPE_CODES: QmsDocTypeCodeT[] = ["QM", "PM", "WI", "FM", "SD"];
const TYPE_SHORT: Record<QmsDocTypeCodeT, string> = {
  QM: "คู่มือคุณภาพ",
  PM: "ระเบียบปฏิบัติงาน",
  WI: "วิธีปฏิบัติงาน",
  FM: "แบบฟอร์ม",
  SD: "เอกสารประกอบ",
};

const STATUS_LABEL: Record<QmsDocStatusT, string> = {
  active: "ใช้งาน",
  superseded: "ถูกแทนที่แล้ว",
  obsolete: "ยกเลิกใช้งาน",
};

const STATUS_BADGE: Record<QmsDocStatusT, string> = {
  active: "bg-success/10 text-success",
  superseded: "bg-muted text-muted-foreground",
  obsolete: "bg-danger/10 text-danger",
};

const ALL_TAB = "ทั้งหมด";

// ── Grouping by process (HR / PA / TR / SALE …) ─────────────────────────────
// A document belongs to the process in its code (PM-HR-01, FM-HR-01-03 -> HR),
// so a procedure and its forms sit together regardless of which department
// uploaded them.
const PROCESS_ORDER = ["DCC", "QMS", "MGT", "PA", "RD", "TR", "SALE", "HR", "ADM", "FIN", "IT", "DPO"];
const OTHER_PROCESS = "OTHER";
const TYPE_RANK: Record<QmsDocTypeCodeT, number> = { QM: 0, PM: 1, WI: 2, FM: 3, SD: 4 };

function processOf(d: QmsDocRow): string {
  if (d.process_code) return d.process_code;
  return d.doc_code.match(/^[A-Z]{2,3}-([A-Z]+)-/)?.[1] ?? OTHER_PROCESS;
}
/** "HR-01" for PM-HR-01 and FM-HR-01-03 — links a procedure to its forms. */
function familyOf(d: QmsDocRow): string {
  const m = d.doc_code.match(/^[A-Z]{2,3}-([A-Z]+-\d+)/);
  return m?.[1] ?? d.doc_code;
}
function processShortName(code: string): string {
  if (code === OTHER_PROCESS) return "อื่นๆ";
  return PROCESS_LABEL[code]?.replace(/\s*\(.*\)\s*$/, "") ?? code;
}
function processRank(code: string): number {
  const i = PROCESS_ORDER.indexOf(code);
  return i === -1 ? PROCESS_ORDER.length : i;
}

function formatFileSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function QmsDocumentsClient({
  docs,
  departments,
  isDcc,
  isAdmin,
  controllers,
  confidentialReaders,
  employeeOptions,
}: {
  docs: QmsDocRow[];
  departments: { id: string; name: string }[];
  isDcc: boolean;
  isAdmin: boolean;
  controllers: { employee_id: string; full_name: string }[];
  confidentialReaders: { employee_id: string; full_name: string }[];
  employeeOptions: { id: string; full_name: string }[];
}) {
  const router = useRouter();
  const [activeProcess, setActiveProcess] = useState(ALL_TAB);
  const [activeType, setActiveType] = useState<QmsDocTypeCodeT | typeof ALL_TAB>(ALL_TAB);
  const [search, setSearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [controllersOpen, setControllersOpen] = useState(false);
  const [readersOpen, setReadersOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmFileId, setConfirmFileId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const deptNameById = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);

  // Everything except the type chip applies first, so each chip's count shows
  // how many documents of that type the current department/search/history view holds.
  const typeScopedDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs
      .filter((d) => (showHistory ? true : d.status === "active"))
      .filter((d) => activeProcess === ALL_TAB || processOf(d) === activeProcess)
      .filter((d) => !q || d.doc_code.toLowerCase().includes(q) || d.title.toLowerCase().includes(q));
  }, [docs, activeProcess, search, showHistory]);

  // Process tabs: only processes that have at least one document (any status).
  const processTabs = useMemo(() => {
    const codes = [...new Set(docs.map(processOf))];
    return codes.sort((a, b) => processRank(a) - processRank(b) || a.localeCompare(b));
  }, [docs]);

  const typeCounts = useMemo(() => {
    const counts: Record<QmsDocTypeCodeT, number> = { QM: 0, PM: 0, WI: 0, FM: 0, SD: 0 };
    for (const d of typeScopedDocs) counts[docTypeCodeOf(d)]++;
    return counts;
  }, [typeScopedDocs]);

  const visibleDocs = useMemo(
    () => typeScopedDocs.filter((d) => activeType === ALL_TAB || docTypeCodeOf(d) === activeType),
    [typeScopedDocs, activeType]
  );

  function handleRemoveFile(fileId: string) {
    setConfirmFileId(null);
    startTransition(async () => {
      const res = await removeQmsEditableFile(fileId);
      if (res?.error) setError(res.error);
      router.refresh();
    });
  }

  function handleObsolete(id: string) {
    startTransition(async () => {
      const res = await obsoleteQmsDocument(id);
      if (res?.error) setError(res.error);
      router.refresh();
    });
  }

  function handleDelete(id: string, googleFileId: string) {
    startTransition(async () => {
      const res = await deleteQmsDocument(id, googleFileId);
      if (res?.error) setError(res.error);
      setConfirmDeleteId(null);
      router.refresh();
    });
  }

  // Sections by process; inside one, each PM is followed by its own forms
  // (same family number), then the rest by code. Forms of a PM get an indent.
  const groups = useMemo(() => {
    const byProcess = new Map<string, QmsDocRow[]>();
    for (const d of visibleDocs) {
      const p = processOf(d);
      byProcess.set(p, [...(byProcess.get(p) ?? []), d]);
    }
    return [...byProcess.entries()]
      .sort((a, b) => processRank(a[0]) - processRank(b[0]) || a[0].localeCompare(b[0]))
      .map(([code, list]) => {
        const sorted = [...list].sort(
          (a, b) =>
            familyOf(a).localeCompare(familyOf(b)) ||
            TYPE_RANK[docTypeCodeOf(a)] - TYPE_RANK[docTypeCodeOf(b)] ||
            a.doc_code.localeCompare(b.doc_code) ||
            b.created_at.localeCompare(a.created_at)
        );
        const procFamilies = new Set(sorted.filter((d) => docTypeCodeOf(d) === "PM").map(familyOf));
        const indented = new Set(
          sorted.filter((d) => docTypeCodeOf(d) !== "PM" && procFamilies.has(familyOf(d))).map((d) => d.id)
        );
        return { code, docs: sorted, indented };
      });
  }, [visibleDocs]);

  return (
    <div className="flex flex-col gap-4 pb-8">
      {isDcc && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" className="gap-1.5" onClick={() => setUploadOpen(true)}>
            <Plus className="h-4 w-4" /> อัปโหลดเอกสารใหม่
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => setShowHistory((v) => !v)}
          >
            <History className="h-4 w-4" /> {showHistory ? "ซ่อนประวัติ" : "แสดงประวัติ/ยกเลิกแล้ว"}
          </Button>
          {isAdmin && (
            <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => setControllersOpen(true)}>
              <Users className="h-4 w-4" /> จัดการสิทธิ์ DCC
            </Button>
          )}
          {isAdmin && (
            <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => setReadersOpen(true)}>
              <Lock className="h-4 w-4" /> สิทธิ์เอกสารลับ
            </Button>
          )}
        </div>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap gap-1 border-b border-border">
        {[ALL_TAB, ...processTabs].map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveProcess(tab)}
            className={cn(
              "px-3 py-1.5 text-sm font-medium border-b-2 -mb-px transition-colors",
              activeProcess === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {tab === ALL_TAB ? tab : `${tab === OTHER_PROCESS ? "" : tab + " "}${processShortName(tab)}`}
          </button>
        ))}
      </div>

      {/* Document type: QM / PM / WI / FM / SD */}
      <div className="-mt-1 flex flex-wrap gap-1.5">
        {[ALL_TAB, ...TYPE_CODES].map((t) => {
          const active = activeType === t;
          const count = t === ALL_TAB ? typeScopedDocs.length : typeCounts[t as QmsDocTypeCodeT];
          return (
            <button
              key={t}
              type="button"
              onClick={() => setActiveType(t as QmsDocTypeCodeT | typeof ALL_TAB)}
              className={cn(
                "flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
                !active && count === 0 && "opacity-50"
              )}
            >
              {t === ALL_TAB ? "ทุกประเภท" : `${t} ${TYPE_SHORT[t as QmsDocTypeCodeT]}`}
              <span className={cn("text-[10px]", active ? "text-primary-foreground/80" : "text-muted-foreground/70")}>{count}</span>
            </button>
          );
        })}
      </div>

      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหารหัสเอกสาร หรือชื่อเรื่อง..." />

      {visibleDocs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border py-10 text-center">
          <FileText className="h-8 w-8 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">ไม่พบเอกสาร</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((g) => (
          <div key={g.code} className="rounded-2xl border border-border bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-border bg-surface px-4 py-2">
              <p className="text-sm font-semibold text-foreground">
                {g.code === OTHER_PROCESS ? "อื่นๆ" : `${g.code} · ${processShortName(g.code)}`}
              </p>
              <span className="text-xs text-muted-foreground">{g.docs.length} รายการ</span>
            </div>
          <ul className="divide-y divide-border">
            {g.docs.map((doc) => (
              <li key={doc.id} className={cn("flex items-start gap-3 py-3 pr-4", g.indented.has(doc.id) ? "pl-9" : "pl-4")}>
                <FileText className="h-4 w-4 shrink-0 mt-0.5 text-primary/60" />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-mono text-muted-foreground">{doc.doc_code}</span>
                    <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-medium", STATUS_BADGE[doc.status])}>
                      {STATUS_LABEL[doc.status]}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-primary/10 text-primary">v{doc.version}</span>
                    {doc.confidentiality === "confidential" && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-danger/10 text-danger">
                        <Lock className="h-2.5 w-2.5" /> จำกัดสิทธิ์
                      </span>
                    )}
                  </div>
                  <a
                    href={doc.confidentiality === "confidential" ? `/api/qms/docs/${doc.id}/file` : doc.google_view_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-sm font-medium text-foreground hover:text-primary"
                  >
                    {doc.title}
                    <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground/50" />
                  </a>
                  <p className="text-xs text-muted-foreground">
                    {DOC_TYPE_CODE_LABEL[docTypeCodeOf(doc)]} · {deptNameById.get(doc.department_id) ?? "—"} · มีผลบังคับใช้{" "}
                    {new Date(doc.effective_date).toLocaleDateString("th-TH", { year: "numeric", month: "long", day: "numeric" })}
                    {doc.file_size_bytes ? ` · ${formatFileSize(doc.file_size_bytes)}` : ""}
                  </p>
                  {(doc.files.length > 0 || (isDcc && docTypeCodeOf(doc) === "FM")) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {doc.files.map((f) => (
                        <span key={f.id} className="inline-flex items-center overflow-hidden rounded-lg border border-primary/30 bg-primary/5">
                          <a
                            href={
                              doc.confidentiality === "confidential"
                                ? `/api/qms/files/${f.id}`
                                : `https://drive.google.com/file/d/${f.google_file_id}/view`
                            }
                            {...(doc.confidentiality === "confidential" ? { download: true } : { target: "_blank", rel: "noopener noreferrer" })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/10"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {doc.confidentiality === "confidential" ? "ดาวน์โหลด" : "เปิดดู"} {fileKind(f)}
                            {f.label ? ` · ${f.label}` : ""}
                          </a>
                          {isDcc &&
                            (confirmFileId === f.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isPending}
                                  onClick={() => handleRemoveFile(f.id)}
                                  className="border-l border-primary/20 px-2 py-1.5 text-xs font-medium text-danger hover:bg-danger/10"
                                >
                                  ยืนยันลบ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmFileId(null)}
                                  className="border-l border-primary/20 px-2 py-1.5 text-xs text-muted-foreground hover:bg-primary/10"
                                >
                                  ยกเลิก
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isPending}
                                aria-label="ลบไฟล์แนบ"
                                title="ลบไฟล์แนบ"
                                onClick={() => setConfirmFileId(f.id)}
                                className="border-l border-primary/20 px-1.5 py-1.5 text-muted-foreground/60 hover:text-danger"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            ))}
                        </span>
                      ))}
                      {isDcc && docTypeCodeOf(doc) === "FM" && (
                        <AttachEditableButton documentId={doc.id} hasFiles={doc.files.length > 0} onError={setError} />
                      )}
                    </div>
                  )}
                  {isDcc && doc.status === "active" && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <Button type="button" variant="ghost" size="sm" className="text-xs" disabled={isPending} onClick={() => handleObsolete(doc.id)}>
                        ยกเลิกใช้งาน
                      </Button>
                      {isAdmin &&
                        (confirmDeleteId === doc.id ? (
                          <>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleDelete(doc.id, doc.google_file_id)}
                              className="text-xs font-medium text-danger"
                            >
                              ยืนยันลบ
                            </button>
                            <button type="button" onClick={() => setConfirmDeleteId(null)} className="text-xs text-muted-foreground">
                              ยกเลิก
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(doc.id)}
                            className="flex items-center gap-1 text-xs text-muted-foreground/60 hover:text-danger"
                          >
                            <Trash2 className="h-3 w-3" /> ลบ
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          </div>
          ))}
        </div>
      )}

      {isDcc && (
        <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} departments={departments} />
      )}
      {isAdmin && (
        <ControllersDialog
          open={controllersOpen}
          onOpenChange={setControllersOpen}
          title="จัดการสิทธิ์ DCC"
          emptyText="ยังไม่มี DCC เพิ่มเติม (admin ทุกคนแก้ไขได้อยู่แล้วโดยปริยาย)"
          controllers={controllers}
          employeeOptions={employeeOptions}
          onAdd={addDcc}
          onRemove={removeDcc}
        />
      )}
      {isAdmin && (
        <ControllersDialog
          open={readersOpen}
          onOpenChange={setReadersOpen}
          title="สิทธิ์เอกสารลับ"
          description="เอกสารที่ติดป้าย 'จำกัดสิทธิ์' เห็นได้เฉพาะรายชื่อนี้ รวมถึง DCC และ admin (ซึ่งเห็นอยู่แล้วโดยปริยาย)"
          emptyText="ยังไม่มีรายชื่อ — มีเพียง DCC/admin ที่เห็นเอกสารลับ"
          controllers={confidentialReaders}
          employeeOptions={employeeOptions}
          onAdd={addConfidentialReader}
          onRemove={removeConfidentialReader}
        />
      )}
    </div>
  );
}

/** DCC: pick a .docx/.xlsx and attach it to a form straight from the list. */
function AttachEditableButton({
  documentId,
  hasFiles,
  onError,
}: {
  documentId: string;
  hasFiles: boolean;
  onError: (msg: string | null) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handlePick(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.set("file", file);
    onError(null);
    startTransition(async () => {
      const res = await attachQmsEditableFile(documentId, fd);
      if (res?.error) onError(res.error);
      input.value = "";
      router.refresh();
    });
  }

  return (
    <label
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground",
        isPending && "pointer-events-none opacity-60"
      )}
    >
      <Paperclip className="h-3.5 w-3.5" />
      {isPending ? "กำลังอัปโหลด..." : hasFiles ? "เพิ่มไฟล์ Word/Excel" : "แนบไฟล์ Word/Excel"}
      <input type="file" accept=".doc,.docx,.xls,.xlsx" className="hidden" onChange={handlePick} />
    </label>
  );
}

function UploadDialog({
  open,
  onOpenChange,
  departments,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  departments: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [docTypeCode, setDocTypeCode] = useState<QmsDocTypeCodeT>("PM");
  const [departmentId, setDepartmentId] = useState(departments[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set("docTypeCode", docTypeCode);
    formData.set("departmentId", departmentId);
    setError(null);
    startTransition(async () => {
      const res = await uploadQmsDocument(formData);
      if (res?.error) {
        setError(res.error);
        return;
      }
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>อัปโหลดเอกสาร QMS</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label>รหัสเอกสาร *</Label>
            <Input name="docCode" placeholder="เช่น PM-HR-01" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>ชื่อเอกสาร *</Label>
            <Input name="title" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>ประเภท</Label>
            <Select value={docTypeCode} onValueChange={(v) => setDocTypeCode(v as QmsDocTypeCodeT)}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TYPE_CODES.map((t) => (
                  <SelectItem key={t} value={t}>{DOC_TYPE_CODE_LABEL[t]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>ฝ่ายเจ้าของกระบวนการ</Label>
            <Select value={departmentId} onValueChange={setDepartmentId}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {departments.map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>เวอร์ชัน *</Label>
              <Input name="version" placeholder="เช่น 1.0" required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>วันที่มีผลบังคับใช้ *</Label>
              <Input type="date" name="effectiveDate" required />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>ไฟล์ *</Label>
            <input
              name="file"
              type="file"
              required
              accept=".pdf,.doc,.docx,.xls,.xlsx"
              className="text-sm text-muted-foreground file:mr-2 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1 file:text-xs file:font-medium file:text-primary"
            />
          </div>
          {docTypeCode === "FM" && (
            <div className="flex flex-col gap-1.5">
              <Label>ไฟล์ Word / Excel สำหรับดาวน์โหลด (ไม่บังคับ)</Label>
              <input
                name="editableFile"
                type="file"
                accept=".doc,.docx,.xls,.xlsx"
                className="text-sm text-muted-foreground file:mr-2 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1 file:text-xs file:font-medium file:text-primary"
              />
              <p className="text-xs text-muted-foreground">พนักงานจะเห็นปุ่มดาวน์โหลดไฟล์นี้ในรายการ (ไฟล์ PDF ด้านบนยังเป็นแบบดูอย่างเดียว)</p>
            </div>
          )}
          <label className="flex items-start gap-2 rounded-lg bg-surface px-3 py-2 text-sm">
            <input type="checkbox" name="confidential" value="1" className="mt-0.5" />
            <span>
              จำกัดสิทธิ์ (ลับ)
              <span className="block text-xs text-muted-foreground">
                เห็นเฉพาะ DCC/admin และรายชื่อใน &ldquo;สิทธิ์เอกสารลับ&rdquo; — พนักงานทั่วไปไม่เห็นเอกสารนี้ในรายการ
              </span>
            </span>
          </label>
          <p className="text-xs text-muted-foreground">
            ถ้ารหัสเอกสารนี้มีเวอร์ชันที่ &ldquo;ใช้งาน&rdquo; อยู่แล้ว ระบบจะเปลี่ยนเวอร์ชันเดิมเป็น &ldquo;ถูกแทนที่แล้ว&rdquo; อัตโนมัติ (ไม่ลบของเดิม)
          </p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={isPending} className="w-full">
              {isPending ? "กำลังอัปโหลด..." : "อัปโหลด"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Add/remove-employees list. Used for both the DCC list and the restricted-
 * document reader allowlist — they differ only in title and server actions. */
function ControllersDialog({
  open,
  onOpenChange,
  title,
  description,
  emptyText,
  controllers,
  employeeOptions,
  onAdd,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  emptyText: string;
  controllers: { employee_id: string; full_name: string }[];
  employeeOptions: { id: string; full_name: string }[];
  onAdd: (employeeId: string) => Promise<{ error?: string }>;
  onRemove: (employeeId: string) => Promise<{ error?: string }>;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState("");
  const [isPending, startTransition] = useTransition();

  const availableToAdd = employeeOptions.filter((e) => !controllers.some((c) => c.employee_id === e.id));

  function handleAdd() {
    if (!selected) return;
    startTransition(async () => {
      await onAdd(selected);
      setSelected("");
      router.refresh();
    });
  }

  function handleRemove(employeeId: string) {
    startTransition(async () => {
      await onRemove(employeeId);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            {controllers.length === 0 ? (
              <p className="text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              controllers.map((c) => (
                <div key={c.employee_id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-sm">
                  <span>{c.full_name}</span>
                  <button type="button" disabled={isPending} onClick={() => handleRemove(c.employee_id)}>
                    <X className="h-4 w-4 text-muted-foreground hover:text-danger" />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="flex gap-2">
            <Select value={selected} onValueChange={setSelected}>
              <SelectTrigger className="flex-1"><SelectValue placeholder="เลือกพนักงาน" /></SelectTrigger>
              <SelectContent>
                {availableToAdd.map((e) => (
                  <SelectItem key={e.id} value={e.id}>{e.full_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" disabled={!selected || isPending} onClick={handleAdd}>
              เพิ่ม
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
