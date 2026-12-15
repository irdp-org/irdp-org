"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { th } from "date-fns/locale";
import { Plus, PackageMinus, PackagePlus, Undo2, History, Trash2, Download, FileText, Pencil, Paperclip, Printer, ClipboardList, X, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shell/EmptyState";
import { SortableTable, type Column } from "@/components/shared/SortableTable";
import { compressImage } from "@/lib/image-compress";
import { bkkDateKey } from "@/lib/format-th";
import {
  createStockItem,
  updateStockItem,
  purchaseStock,
  createRequisition,
  saveStockJob,
  returnStock,
  updateStockTxDocs,
  deleteStockItem,
  deleteStockTransaction,
} from "@/app/(app)/stock/actions";
import type { StockTxKindT } from "@/lib/database.types";
import { fifoCost, remainingLots, lotsValue } from "@/lib/stock-fifo";
import { JobPicker, type JobOption, type JobValue } from "./JobPicker";

export type StockTxRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  delta: number;
  remaining_after: number;
  note: string | null;
  kind: StockTxKindT;
  total_price: number | null;
  unit_price: number | null;
  vendor: string | null;
  purchase_date: string | null;
  project: string | null;
  job_code: string | null;
  ref_doc_no: string | null;
  accounting_ref: string | null;
  recipient_id: string | null;
  recipient_name: string | null;
  attachment_url: string | null;
  attachment_name: string | null;
  requisition_id: string | null;
  requisition_doc_no: string | null;
  created_at: string;
};

export type RequisitionRow = {
  id: string;
  doc_no: string;
  requisition_date: string;
  requester_name: string;
  job: string;
  lines: number;
  status: "pending" | "approved" | "rejected" | "cancelled";
  issued: boolean;
};

const REQ_STATUS: Record<RequisitionRow["status"], { label: string; cls: string }> = {
  pending: { label: "รออนุมัติ", cls: "bg-amber-100 text-amber-700" },
  approved: { label: "อนุมัติแล้ว", cls: "bg-success/10 text-success" },
  rejected: { label: "ไม่อนุมัติ", cls: "bg-danger/10 text-danger" },
  cancelled: { label: "ยกเลิก", cls: "bg-muted text-muted-foreground" },
};

type ReqLine = { itemId: string; qty: string; note: string };

export type StockItemRow = {
  id: string;
  name: string;
  unit: string | null;
  quantity_on_hand: number;
  category: string | null;
  spec: string | null;
  supplier: string | null;
  created_at: string;
  transactions: StockTxRow[];
};

const KIND_LABEL: Record<StockTxKindT, string> = {
  purchase: "นำเข้า (รับ)",
  deduct: "เบิก (จ่าย)",
  return: "คืนสต๊อค",
  adjust: "ปรับยอด",
};
const KIND_BADGE: Record<StockTxKindT, string> = {
  purchase: "bg-primary/10 text-primary",
  deduct: "bg-danger/10 text-danger",
  return: "bg-success/10 text-success",
  adjust: "bg-muted text-muted-foreground",
};

type AdjustMode = "in" | "return";
const MAX_FILE = 4 * 1024 * 1024;
const baht = (n: number) => n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function csvEscape(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Shrink photos of invoices on the phone and keep the upload under the cap. */
async function prepareAttachment(fd: FormData): Promise<string | null> {
  const f = fd.get("attachment");
  if (!(f instanceof File) || f.size === 0) {
    fd.delete("attachment");
    return null;
  }
  const small = await compressImage(f, { maxDim: 2000, quality: 0.8 });
  if (small.size > MAX_FILE) return `ไฟล์แนบใหญ่เกินไป (${(small.size / 1024 / 1024).toFixed(1)}MB) แนบได้ไม่เกิน 4MB`;
  fd.set("attachment", small, small.name);
  return null;
}

const latestPrice = (item: StockItemRow) =>
  item.transactions.find((t) => t.kind === "purchase" && t.unit_price != null)?.unit_price ?? null;

const txDate = (t: StockTxRow) => t.purchase_date ?? bkkDateKey(t.created_at);

export function StockClient({
  items,
  currentEmployeeId,
  currentEmployeeName,
  employees,
  requisitions,
  jobs,
  canDelete = false,
}: {
  items: StockItemRow[];
  currentEmployeeId: string;
  currentEmployeeName: string;
  employees: { id: string; full_name: string }[];
  requisitions: RequisitionRow[];
  jobs: JobOption[];
  canDelete?: boolean;
}) {
  const router = useRouter();
  const [itemForm, setItemForm] = useState<{ existing: StockItemRow | null } | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<{ item: StockItemRow; mode: AdjustMode } | null>(null);
  const [historyTarget, setHistoryTarget] = useState<StockItemRow | null>(null);
  const [historyMode, setHistoryMode] = useState<"all" | "month" | "year">("all");
  const [historyMonth, setHistoryMonth] = useState(bkkDateKey(new Date()).slice(0, 7));
  const [historyYear, setHistoryYear] = useState(bkkDateKey(new Date()).slice(0, 4));
  const [docsTarget, setDocsTarget] = useState<StockTxRow | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteTxId, setConfirmDeleteTxId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qtyInput, setQtyInput] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [isPending, startTransition] = useTransition();
  const [reqOpen, setReqOpen] = useState(false);
  const [reqLines, setReqLines] = useState<ReqLine[]>([]);
  const [createdSlip, setCreatedSlip] = useState<{ id: string; docNo: string; status: "pending" | "approved"; headNames: string[] } | null>(null);
  const [showAllSlips, setShowAllSlips] = useState(false);
  const [reqJob, setReqJob] = useState<JobValue>({ code: "", name: "" });
  const [adjJob, setAdjJob] = useState<JobValue>({ code: "", name: "" });
  const [jobsOpen, setJobsOpen] = useState(false);

  function run(action: () => Promise<{ error?: string } | { ok: boolean }>, after: () => void) {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      after();
      router.refresh();
    });
  }

  async function handleItemSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const err = await prepareAttachment(fd);
    if (err) return setError(err);
    const existing = itemForm?.existing;
    run(() => (existing ? updateStockItem(existing.id, fd) : createStockItem(fd)), () => setItemForm(null));
  }

  async function handleAdjustSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!adjustTarget) return;
    const fd = new FormData(e.currentTarget);
    const err = await prepareAttachment(fd);
    if (err) return setError(err);
    const { item, mode } = adjustTarget;
    fd.set("jobCode", adjJob.code);
    fd.set("project", adjJob.name);
    run(
      () => (mode === "in" ? purchaseStock(item.id, fd) : returnStock(item.id, fd)),
      () => setAdjustTarget(null)
    );
  }

  async function handleDocsSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!docsTarget) return;
    const fd = new FormData(e.currentTarget);
    const err = await prepareAttachment(fd);
    if (err) return setError(err);
    run(() => updateStockTxDocs(docsTarget.id, fd), () => setDocsTarget(null));
  }

  function openRequisition(item?: StockItemRow) {
    setError(null);
    setReqLines([{ itemId: item?.id ?? "", qty: "", note: "" }]);
    setReqJob({ code: "", name: "" });
    setReqOpen(true);
  }

  function handleReqSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("lines", JSON.stringify(reqLines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), note: l.note }))));
    fd.set("jobCode", reqJob.code);
    fd.set("project", reqJob.name);
    setError(null);
    startTransition(async () => {
      const res = await createRequisition(fd);
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      if ("id" in res && res.id && res.docNo) setCreatedSlip({ id: res.id, docNo: res.docNo, status: res.status, headNames: res.headNames });
      setReqOpen(false);
      router.refresh();
    });
  }

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const reqEstimate = reqLines.map((l) => {
    const it = itemById.get(l.itemId);
    const q = Number(l.qty) || 0;
    return it && q > 0 ? fifoCost(it.transactions, q) : null;
  });
  const reqTotal = reqEstimate.reduce((n, e) => n + (e?.total ?? 0), 0);

  function openAdjust(item: StockItemRow, mode: AdjustMode) {
    setError(null);
    setQtyInput("");
    setPriceInput(mode === "in" ? String(latestPrice(item) ?? "") : "");
    setAdjJob({ code: "", name: "" });
    setAdjustTarget({ item, mode });
  }

  const filteredHistory = useMemo(() => {
    if (!historyTarget) return [];
    return historyTarget.transactions.filter((t) => {
      const d = txDate(t);
      if (historyMode === "month") return d.slice(0, 7) === historyMonth;
      if (historyMode === "year") return d.slice(0, 4) === historyYear;
      return true;
    });
  }, [historyTarget, historyMode, historyMonth, historyYear]);

  const historyYears = useMemo(() => {
    if (!historyTarget) return [];
    return [...new Set(historyTarget.transactions.map((t) => txDate(t).slice(0, 4)))].sort((a, b) => Number(b) - Number(a));
  }, [historyTarget]);

  const CSV_HEADER = ["วันที่", "ประเภทรายการ", "รับ/จ่ายให้", "รหัส JOB", "ชื่อ JOB", "เลขที่เอกสารอ้างอิง", "ราคาต่อหน่วย (รวม VAT)", "จำนวน", "จำนวนเงิน", "คงเหลือ", "ร้านค้า/แหล่งที่มา", "บันทึกบัญชี", "ผู้ทำรายการ", "หมายเหตุ", "ไฟล์แนบ"];
  const csvRow = (t: StockTxRow) => [
    txDate(t),
    KIND_LABEL[t.kind],
    t.kind === "purchase" ? t.vendor ?? "" : t.recipient_name ?? "",
    t.job_code ?? "",
    t.project ?? "",
    t.ref_doc_no ?? "",
    t.unit_price != null ? String(t.unit_price) : "",
    String(t.delta),
    t.total_price != null ? String(t.total_price) : "",
    String(t.remaining_after),
    t.vendor ?? "",
    t.accounting_ref ?? "",
    t.employee_name,
    t.note ?? "",
    t.attachment_url ?? "",
  ];

  function exportAllCsv() {
    const rows: string[][] = [["ชื่อวัสดุ", ...CSV_HEADER]];
    for (const item of items) for (const t of item.transactions) rows.push([item.name, ...csvRow(t)]);
    downloadCsv(`stock-report-${format(new Date(), "yyyyMMdd")}.csv`, rows);
  }

  function exportHistoryCsv() {
    if (!historyTarget) return;
    downloadCsv(`${historyTarget.name}-${format(new Date(), "yyyyMMdd")}.csv`, [CSV_HEADER, ...filteredHistory.map(csvRow)]);
  }

  const columns: Column<StockItemRow>[] = [
    {
      key: "name",
      label: "วัสดุ",
      sortValue: (i) => i.name,
      render: (i) => (
        <div className="flex flex-col">
          <span className="font-medium text-foreground">{i.name}</span>
          <span className="text-xs text-muted-foreground">{[i.category, i.spec].filter(Boolean).join(" · ")}</span>
        </div>
      ),
    },
    {
      key: "quantity_on_hand",
      label: "คงเหลือ",
      sortValue: (i) => i.quantity_on_hand,
      render: (i) => {
        // What's left per purchase lot (lots can cost different amounts).
        const lots = remainingLots(i.transactions);
        const priced = lots.length > 0 && lots.some((l) => l.unit_price > 0);
        return (
          <div className="flex flex-col whitespace-nowrap">
            <span className="text-foreground">{i.quantity_on_hand.toLocaleString()} {i.unit ?? ""}</span>
            {priced && (
              <>
                <span className="text-xs text-muted-foreground">มูลค่า ≈ {baht(lotsValue(lots))} บาท</span>
                {lots.length > 1 && (
                  <span className="text-[11px] text-muted-foreground">
                    {lots.map((l) => `${l.qty.toLocaleString()} × ${baht(l.unit_price)}`).join(" · ")}
                  </span>
                )}
              </>
            )}
          </div>
        );
      },
    },
    {
      key: "actions",
      label: "จัดการ",
      render: (i) => (
        <div className="flex flex-wrap items-center gap-1">
          <Button type="button" variant="outline" size="sm" className="gap-1 text-xs" onClick={() => openAdjust(i, "in")}>
            <PackagePlus className="h-3.5 w-3.5" /> นำเข้า
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-1 text-xs" onClick={() => openRequisition(i)}>
            <PackageMinus className="h-3.5 w-3.5" /> เบิก (ใบเบิก)
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-1 text-xs" onClick={() => openAdjust(i, "return")}>
            <Undo2 className="h-3.5 w-3.5" /> คืน
          </Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs" onClick={() => { setHistoryTarget(i); setHistoryMode("all"); }}>
            <History className="h-3.5 w-3.5" /> ประวัติ
          </Button>
          <a href={`/print/stock-card/${i.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground">
            <Printer className="h-3.5 w-3.5" /> Stock Card
          </a>
          <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs" onClick={() => { setError(null); setItemForm({ existing: i }); }}>
            <Pencil className="h-3.5 w-3.5" /> แก้ไข
          </Button>
          {canDelete &&
            (confirmDeleteId === i.id ? (
              <span className="flex items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">ลบ?</span>
                <button type="button" onClick={() => run(() => deleteStockItem(i.id), () => setConfirmDeleteId(null))} disabled={isPending} className="font-medium text-danger">ยืนยัน</button>
                <button type="button" onClick={() => setConfirmDeleteId(null)} className="text-muted-foreground">ยกเลิก</button>
              </span>
            ) : (
              <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs text-danger hover:text-danger" onClick={() => setConfirmDeleteId(i.id)}>
                <Trash2 className="h-3.5 w-3.5" /> ลบ
              </Button>
            ))}
        </div>
      ),
    },
  ];

  const qtyNum = Number(qtyInput) || 0;
  const priceNum = Number(priceInput) || 0;
  const unitLabel = adjustTarget?.item.unit ?? "หน่วย";

  // Plain render helper (not a component) — it reads this component's state.
  const purchaseFields = (unit: string, defaultVendor?: string | null) => (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5">
          <Label>จำนวนที่รับ ({unit})</Label>
          <Input type="number" name="qty" min={1} step={1} value={qtyInput} onChange={(e) => setQtyInput(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>ราคาต่อ 1 {unit} (รวม VAT)</Label>
          <Input type="number" name="unitPrice" min={0} step="0.01" value={priceInput} onChange={(e) => setPriceInput(e.target.value)} placeholder="เช่น 92.02" />
        </div>
      </div>
      {qtyNum > 0 && priceNum > 0 && (
        <p className="rounded-lg bg-primary/5 px-3 py-2 text-sm text-foreground">
          จำนวนเงินรวม {baht(qtyNum * priceNum)} บาท <span className="text-xs text-muted-foreground">({qtyNum.toLocaleString()} × {baht(priceNum)})</span>
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5">
          <Label>วันที่รับของ</Label>
          <Input type="date" name="purchaseDate" defaultValue={bkkDateKey(new Date())} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>ร้านค้า / ผู้ขาย</Label>
          <Input name="vendor" defaultValue={defaultVendor ?? ""} placeholder="เช่น บจก.กิ๊ฟท์ซอร์ฟสซิ่ง" />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>เลขที่เอกสารอ้างอิง (ใบกำกับภาษี / ใบส่งสินค้า / ใบแจ้งหนี้)</Label>
        <Input name="refDocNo" placeholder="เช่น 6907036 ลว.30/7/69" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>บันทึกบัญชี (ถ้ามี)</Label>
        <Input name="accountingRef" placeholder="เช่น AP,PV6908-00014 ลว.10/8/69" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label className="flex items-center gap-1"><Paperclip className="h-3.5 w-3.5" /> ไฟล์แนบ (ใบกำกับภาษี / ใบส่งของ — รูปหรือ PDF ไม่เกิน 4MB)</Label>
        <input type="file" name="attachment" accept="image/*,application/pdf" className="text-sm" />
      </div>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => { setError(null); setQtyInput(""); setPriceInput(""); setItemForm({ existing: null }); }}>
            <Plus className="h-4 w-4" /> เพิ่มวัสดุใหม่
          </Button>
          {items.length > 0 && (
            <Button type="button" variant="outline" onClick={() => openRequisition()}>
              <ClipboardList className="h-4 w-4" /> ทำใบเบิกวัสดุ
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => { setError(null); setJobsOpen(true); }}>
            <Tags className="h-4 w-4" /> รหัส JOB ({jobs.filter((j) => j.is_active).length})
          </Button>
        </div>
        {items.some((i) => i.transactions.length > 0) && (
          <Button type="button" variant="outline" className="gap-1" onClick={exportAllCsv}>
            <Download className="h-4 w-4" /> ดาวน์โหลดรายงาน CSV
          </Button>
        )}
      </div>

      {createdSlip && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm">
          <span>
            บันทึกใบเบิกเลขที่ <span className="font-semibold">{createdSlip.docNo}</span>{" "}
            {createdSlip.status === "approved"
              ? "— อนุมัติอัตโนมัติและตัดสต๊อคแล้ว"
              : `— ส่งให้${createdSlip.headNames.length ? ` ${createdSlip.headNames.join(", ")} ` : "หัวหน้าฝ่าย"}อนุมัติแล้ว (ยังไม่ตัดสต๊อค จะตัดเมื่ออนุมัติ)`}
          </span>
          <a href={`/stock/requisition/${createdSlip.id}`} className="inline-flex items-center gap-1 font-medium text-primary">
            ดูสถานะ
          </a>
          <a href={`/print/stock-requisition/${createdSlip.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary">
            <Printer className="h-4 w-4" /> พิมพ์ใบเบิก
          </a>
          <button type="button" onClick={() => setCreatedSlip(null)} className="ml-auto text-muted-foreground" aria-label="ปิด">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState icon={PackagePlus} title="ยังไม่มีรายการสต๊อค" description="กด 'เพิ่มวัสดุใหม่' เพื่อเริ่มต้น" />
      ) : (
        <SortableTable columns={columns} rows={items} rowKey={(i) => i.id} />
      )}

      {requisitions.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ClipboardList className="h-4 w-4" /> ใบเบิกวัสดุล่าสุด</p>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {(showAllSlips ? requisitions : requisitions.slice(0, 5)).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
                <span className="font-medium">{r.doc_no}</span>
                <span className="text-xs text-muted-foreground">{format(new Date(`${r.requisition_date}T12:00:00`), "d MMM yyyy", { locale: th })}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${REQ_STATUS[r.status].cls}`}>{REQ_STATUS[r.status].label}</span>
                {r.status === "approved" && !r.issued && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">รอจ่ายของ</span>}
                <span className="text-xs text-muted-foreground">{r.requester_name} · {r.lines} รายการ{r.job ? ` · ${r.job}` : ""}</span>
                <a href={`/stock/requisition/${r.id}`} className="ml-auto inline-flex items-center gap-1 text-xs text-primary">
                  เปิด
                </a>
                <a href={`/print/stock-requisition/${r.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary">
                  <Printer className="h-3.5 w-3.5" /> พิมพ์
                </a>
              </li>
            ))}
          </ul>
          {requisitions.length > 5 && (
            <button type="button" onClick={() => setShowAllSlips((v) => !v)} className="self-start text-xs text-muted-foreground hover:text-foreground">
              {showAllSlips ? "ย่อ" : `ดูทั้งหมด (${requisitions.length})`}
            </button>
          )}
        </div>
      )}

      {/* Create / edit item (Stock Card header) */}
      <Dialog open={!!itemForm} onOpenChange={(o) => { if (!o) { setItemForm(null); setError(null); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          {itemForm && (
            <>
              <DialogHeader><DialogTitle>{itemForm.existing ? `แก้ไขข้อมูลวัสดุ: ${itemForm.existing.name}` : "เพิ่มวัสดุใหม่"}</DialogTitle></DialogHeader>
              <form onSubmit={handleItemSubmit} className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>ชื่อวัสดุ</Label>
                  <Input name="name" defaultValue={itemForm.existing?.name ?? ""} placeholder="เช่น สายคล้องพร้อมซองหนัง" required autoFocus />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1.5">
                    <Label>ประเภทวัสดุ</Label>
                    <Input name="category" list="stock-categories" defaultValue={itemForm.existing?.category ?? ""} placeholder="เช่น ของที่ระลึก" />
                    <datalist id="stock-categories">
                      {[...new Set(["ของที่ระลึก", "วัสดุสำนักงาน", ...items.map((i) => i.category).filter((c): c is string => !!c)])].map((c) => <option key={c} value={c} />)}
                    </datalist>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label>หน่วยนับ</Label>
                    <Input name="unit" defaultValue={itemForm.existing?.unit ?? ""} placeholder="เช่น ชิ้น, ใบ, เล่ม" />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>ขนาด / ลักษณะ</Label>
                  <Input name="spec" defaultValue={itemForm.existing?.spec ?? ""} placeholder="เช่น หนัง PU สกรีน 1 สี 15 มิล" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>แหล่งที่มา (ผู้ขาย/ผู้ผลิตหลัก)</Label>
                  <Input name="supplier" defaultValue={itemForm.existing?.supplier ?? ""} placeholder="เช่น บจก.กิ๊ฟท์ซอร์ฟสซิ่ง" />
                </div>

                {!itemForm.existing && (
                  <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
                    <p className="text-sm font-medium">นำเข้าครั้งแรก (ไม่บังคับ — นำเข้าทีหลังได้)</p>
                    {purchaseFields("หน่วย")}
                  </div>
                )}
                {error && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
                <DialogFooter>
                  <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : "บันทึก"}</Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Receive / withdraw / return */}
      <Dialog open={!!adjustTarget} onOpenChange={(o) => { if (!o) { setAdjustTarget(null); setError(null); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          {adjustTarget && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {adjustTarget.mode === "in" ? "นำเข้าสต๊อค (รับ)" : "คืนสต๊อค"}: {adjustTarget.item.name}
                </DialogTitle>
              </DialogHeader>
              <form onSubmit={handleAdjustSubmit} className="flex flex-col gap-3">
                <p className="text-xs text-muted-foreground">
                  คงเหลือปัจจุบัน {adjustTarget.item.quantity_on_hand.toLocaleString()} {unitLabel} — ผู้ทำรายการ: {currentEmployeeName}
                </p>

                {adjustTarget.mode === "in" ? (
                  purchaseFields(unitLabel, adjustTarget.item.supplier)
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label>จำนวนที่คืน ({unitLabel})</Label>
                      <Input type="number" name="qty" min={1} step={1} required autoFocus value={qtyInput} onChange={(e) => setQtyInput(e.target.value)} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label>คืนโดย</Label>
                      <select name="recipientId" defaultValue={currentEmployeeId} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                        {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
                      </select>
                    </div>
                    <JobPicker jobs={jobs} value={adjJob} onChange={setAdjJob} label="คืนจาก JOB / หลักสูตร" />
                  </>
                )}

                <div className="flex flex-col gap-1.5">
                  <Label>หมายเหตุ (ไม่บังคับ)</Label>
                  <Input name="note" placeholder="รายละเอียดเพิ่มเติม" />
                </div>
                {error && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
                <DialogFooter>
                  <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : "ยืนยัน"}</Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ใบเบิกวัสดุย่อย: one slip, one or more items */}
      <Dialog open={reqOpen} onOpenChange={(o) => { if (!o) { setReqOpen(false); setError(null); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader><DialogTitle>ใบเบิกวัสดุย่อย</DialogTitle></DialogHeader>
          <form onSubmit={handleReqSubmit} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label>วันที่เบิก</Label>
                <Input type="date" name="date" defaultValue={bkkDateKey(new Date())} required />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>ผู้เบิกวัสดุ</Label>
                <select name="requesterId" defaultValue={currentEmployeeId} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
                </select>
              </div>
            </div>
            <JobPicker jobs={jobs} value={reqJob} onChange={setReqJob} label="เพื่อใช้ในงาน (JOB / หลักสูตร)" />

            <div className="flex flex-col gap-2">
              <Label>รายการที่เบิก</Label>
              {reqLines.map((l, idx) => {
                const it = itemById.get(l.itemId);
                const est = reqEstimate[idx];
                const over = it && Number(l.qty) > it.quantity_on_hand;
                return (
                  <div key={idx} className="flex flex-col gap-1.5 rounded-lg border border-border p-2">
                    <div className="flex gap-2">
                      <select
                        value={l.itemId}
                        onChange={(e) => setReqLines((prev) => prev.map((x, i) => (i === idx ? { ...x, itemId: e.target.value } : x)))}
                        className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                        required
                      >
                        <option value="">— เลือกวัสดุ —</option>
                        {items.map((i) => (
                          <option key={i.id} value={i.id} disabled={reqLines.some((x, j) => j !== idx && x.itemId === i.id)}>
                            {i.name} (เหลือ {i.quantity_on_hand.toLocaleString()} {i.unit ?? ""})
                          </option>
                        ))}
                      </select>
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        value={l.qty}
                        onChange={(e) => setReqLines((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))}
                        placeholder="จำนวน"
                        className="w-24"
                        required
                      />
                      {reqLines.length > 1 && (
                        <button type="button" onClick={() => setReqLines((prev) => prev.filter((_, i) => i !== idx))} className="text-muted-foreground hover:text-danger" aria-label="ลบบรรทัด">
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                    <Input
                      value={l.note}
                      onChange={(e) => setReqLines((prev) => prev.map((x, i) => (i === idx ? { ...x, note: e.target.value } : x)))}
                      placeholder="หมายเหตุ (ไม่บังคับ)"
                      className="h-8 text-xs"
                    />
                    {over ? (
                      <p className="text-xs text-danger">คงเหลือไม่พอ (เหลือ {it!.quantity_on_hand.toLocaleString()} {it!.unit ?? ""})</p>
                    ) : est && est.unit != null ? (
                      <p className="text-xs text-muted-foreground">มูลค่า {baht(est.total)} บาท (เฉลี่ย {baht(est.unit)} บาท/{it?.unit ?? "หน่วย"} ตามล็อตที่ซื้อก่อน)</p>
                    ) : null}
                  </div>
                );
              })}
              <Button type="button" variant="ghost" size="sm" className="self-start gap-1 text-xs" onClick={() => setReqLines((prev) => [...prev, { itemId: "", qty: "", note: "" }])}>
                <Plus className="h-3.5 w-3.5" /> เพิ่มรายการ
              </Button>
              {reqTotal > 0 && <p className="text-sm">มูลค่ารวมทั้งใบ {baht(reqTotal)} บาท</p>}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>หมายเหตุ (ไม่บังคับ)</Label>
              <Input name="note" />
            </div>
            <p className="text-xs text-muted-foreground">ผู้จ่ายวัสดุ: {currentEmployeeName} · บันทึกแล้วระบบออกเลขที่ใบเบิกและส่งให้หัวหน้าฝ่ายของผู้เบิกอนุมัติ — ตัดสต๊อคเมื่ออนุมัติ</p>
            {error && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
            <DialogFooter>
              <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : "ส่งใบเบิกให้อนุมัติ"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <JobManager open={jobsOpen} onOpenChange={setJobsOpen} jobs={jobs} onSaved={() => router.refresh()} />

      {/* Add attachment / refs to an existing movement */}
      <Dialog open={!!docsTarget} onOpenChange={(o) => { if (!o) { setDocsTarget(null); setError(null); } }}>
        <DialogContent className="sm:max-w-sm">
          {docsTarget && (
            <>
              <DialogHeader><DialogTitle>เอกสารประกอบรายการ</DialogTitle></DialogHeader>
              <form onSubmit={handleDocsSubmit} className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>เลขที่เอกสารอ้างอิง</Label>
                  <Input name="refDocNo" defaultValue={docsTarget.ref_doc_no ?? ""} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>บันทึกบัญชี</Label>
                  <Input name="accountingRef" defaultValue={docsTarget.accounting_ref ?? ""} placeholder="เช่น AP,PV6908-00014" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>ไฟล์แนบ{docsTarget.attachment_url ? " (เลือกใหม่เพื่อแทนที่)" : ""}</Label>
                  <input type="file" name="attachment" accept="image/*,application/pdf" className="text-sm" />
                </div>
                {error && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
                <DialogFooter>
                  <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : "บันทึก"}</Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* History */}
      <Dialog open={!!historyTarget} onOpenChange={(o) => !o && setHistoryTarget(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          {historyTarget && (
            <>
              <DialogHeader><DialogTitle>ประวัติ: {historyTarget.name}</DialogTitle></DialogHeader>

              <div className="flex flex-wrap items-center gap-2">
                <select value={historyMode} onChange={(e) => setHistoryMode(e.target.value as "all" | "month" | "year")} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                  <option value="all">ทั้งหมด</option>
                  <option value="month">รายเดือน</option>
                  <option value="year">รายปี</option>
                </select>
                {historyMode === "month" && (
                  <input type="month" value={historyMonth} onChange={(e) => setHistoryMonth(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" />
                )}
                {historyMode === "year" && (
                  <select value={historyYear} onChange={(e) => setHistoryYear(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                    {historyYears.map((y) => <option key={y} value={y}>{Number(y) + 543}</option>)}
                  </select>
                )}
                <a href={`/print/stock-card/${historyTarget.id}`} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs">
                  <Printer className="h-3.5 w-3.5" /> Stock Card
                </a>
                {filteredHistory.length > 0 && (
                  <Button type="button" variant="outline" size="sm" className="gap-1" onClick={exportHistoryCsv}>
                    <Download className="h-3.5 w-3.5" /> CSV
                  </Button>
                )}
              </div>

              {filteredHistory.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">ไม่มีการเคลื่อนไหวในช่วงที่เลือก</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {filteredHistory.map((t) => (
                    <li key={t.id} className="flex flex-col gap-0.5 py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${KIND_BADGE[t.kind]}`}>{KIND_LABEL[t.kind]}</span>
                          <span className="font-medium text-foreground">
                            {t.delta > 0 ? "+" : ""}{t.delta.toLocaleString()} {historyTarget.unit ?? ""}
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">{format(new Date(`${txDate(t)}T12:00:00`), "d MMM yyyy", { locale: th })}</span>
                          <button type="button" onClick={() => { setError(null); setDocsTarget(t); }} className="text-muted-foreground hover:text-primary" aria-label="เอกสารประกอบ" title="เพิ่ม/แก้เอกสารประกอบ">
                            <Paperclip className="h-3.5 w-3.5" />
                          </button>
                          {canDelete &&
                            (confirmDeleteTxId === t.id ? (
                              <span className="flex items-center gap-1 text-xs">
                                <button type="button" onClick={() => run(() => deleteStockTransaction(t.id), () => setConfirmDeleteTxId(null))} disabled={isPending} className="font-medium text-danger">ยืนยัน</button>
                                <button type="button" onClick={() => setConfirmDeleteTxId(null)} className="text-muted-foreground">ยกเลิก</button>
                              </span>
                            ) : (
                              <button type="button" onClick={() => setConfirmDeleteTxId(t.id)} className="text-muted-foreground hover:text-danger" aria-label="ลบรายการนี้">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ))}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {t.kind === "purchase" ? `รับจาก ${t.vendor ?? "—"}` : `รับ/จ่ายให้ ${t.recipient_name ?? t.employee_name}`} · คงเหลือ {t.remaining_after.toLocaleString()} {historyTarget.unit ?? ""} · บันทึกโดย {t.employee_name}
                      </span>
                      {(t.unit_price != null || t.total_price != null) && (
                        <span className="text-xs text-muted-foreground">
                          {t.unit_price != null ? `ราคาต่อหน่วย ${baht(t.unit_price)} บาท (รวม VAT)` : ""}
                          {t.total_price != null ? ` · รวม ${baht(t.total_price)} บาท` : ""}
                        </span>
                      )}
                      {(t.job_code || t.project) && <span className="text-xs text-primary">JOB {[t.job_code, t.project].filter(Boolean).join(" · ")}</span>}
                      {t.requisition_id && (
                        <a href={`/print/stock-requisition/${t.requisition_id}`} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline">
                          <ClipboardList className="h-3.5 w-3.5" /> ใบเบิกเลขที่ {t.requisition_doc_no ?? ""}
                        </a>
                      )}
                      {(t.ref_doc_no || t.accounting_ref) && (
                        <span className="text-xs text-muted-foreground">
                          {[t.ref_doc_no ? `เอกสาร: ${t.ref_doc_no}` : null, t.accounting_ref ? `บัญชี: ${t.accounting_ref}` : null].filter(Boolean).join(" · ")}
                        </span>
                      )}
                      {t.attachment_url && (
                        <a href={t.attachment_url} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline">
                          <FileText className="h-3.5 w-3.5" /> {t.attachment_name ?? "ไฟล์แนบ"}
                        </a>
                      )}
                      {t.note && <span className="text-xs text-muted-foreground">{t.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Register of รหัส JOB ↔ ชื่อ JOB: search, add, rename, switch off. */
function JobManager({ open, onOpenChange, jobs, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; jobs: JobOption[]; onSaved: () => void }) {
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<JobOption | "new" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const list = useMemo(() => {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return jobs.filter((j) => (showInactive || j.is_active) && terms.every((t) => `${j.job_code} ${j.name}`.toLowerCase().includes(t)));
  }, [jobs, q, showInactive]);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const existing = editing && editing !== "new" ? editing : null;
    setMsg(null);
    start(async () => {
      const res = await saveStockJob(existing?.id ?? null, fd);
      if ("error" in res && res.error) return setMsg(res.error);
      setEditing(null);
      onSaved();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setEditing(null); setMsg(null); } }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>รหัส JOB ↔ ชื่อ JOB</DialogTitle></DialogHeader>
        {editing ? (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>รหัส JOB</Label>
              <Input name="jobCode" defaultValue={editing === "new" ? "" : editing.job_code} placeholder="เช่น 02-69-027" disabled={editing !== "new"} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>ชื่อ JOB / หลักสูตร</Label>
              <Input name="name" defaultValue={editing === "new" ? "" : editing.name} placeholder="เช่น BEP รุ่นที่ 9" required autoFocus />
            </div>
            {editing !== "new" && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" defaultChecked={editing.is_active} onChange={(e) => { const f = e.currentTarget.form; if (f) (f.elements.namedItem("isActive") as HTMLInputElement).value = String(e.currentTarget.checked); }} />
                ใช้งาน (ไม่ติ๊ก = ซ่อนจากตัวเลือก เช่น JOB ที่ยกเลิก)
                <input type="hidden" name="isActive" defaultValue={String(editing.is_active)} />
              </label>
            )}
            {msg && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{msg}</p>}
            <DialogFooter className="gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>ย้อนกลับ</Button>
              <Button type="submit" disabled={pending}>{pending ? "กำลังบันทึก..." : "บันทึก"}</Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <div className="flex gap-2">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหารหัสหรือชื่อ" />
              <Button type="button" size="sm" onClick={() => { setMsg(null); setEditing("new"); }}><Plus className="h-4 w-4" /> เพิ่ม</Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> แสดง JOB ที่ยกเลิก/ซ่อนไว้ด้วย
            </label>
            <ul className="flex flex-col divide-y divide-border">
              {list.map((j) => (
                <li key={j.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                  <span className={j.is_active ? "" : "text-muted-foreground line-through"}>
                    <span className="font-medium">{j.job_code}</span> · {j.name}
                  </span>
                  <button type="button" onClick={() => { setMsg(null); setEditing(j); }} className="text-muted-foreground hover:text-primary" aria-label="แก้ไข"><Pencil className="h-3.5 w-3.5" /></button>
                </li>
              ))}
              {list.length === 0 && <li className="py-4 text-center text-sm text-muted-foreground">ไม่พบ JOB</li>}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
