"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { th } from "date-fns/locale";
import { Plus, PackageMinus, PackagePlus, Undo2, History, Trash2, Download, FileText, Pencil, Paperclip, Printer } from "lucide-react";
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
  deductStock,
  returnStock,
  updateStockTxDocs,
  deleteStockItem,
  deleteStockTransaction,
} from "@/app/(app)/stock/actions";
import type { StockTxKindT } from "@/lib/database.types";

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
  created_at: string;
};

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

type AdjustMode = "in" | "out" | "return";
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
  canDelete = false,
}: {
  items: StockItemRow[];
  currentEmployeeId: string;
  currentEmployeeName: string;
  employees: { id: string; full_name: string }[];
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

  // Job codes/names used before → suggestions when withdrawing.
  const jobSuggestions = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) for (const t of i.transactions) if (t.job_code) m.set(t.job_code, t.project ?? "");
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [items]);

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
    run(
      () => (mode === "in" ? purchaseStock(item.id, fd) : mode === "out" ? deductStock(item.id, fd) : returnStock(item.id, fd)),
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

  function openAdjust(item: StockItemRow, mode: AdjustMode) {
    setError(null);
    setQtyInput("");
    setPriceInput(mode === "in" ? String(latestPrice(item) ?? "") : "");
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
        const p = latestPrice(i);
        return (
          <div className="flex flex-col whitespace-nowrap">
            <span className="text-foreground">{i.quantity_on_hand.toLocaleString()} {i.unit ?? ""}</span>
            {p != null && <span className="text-xs text-muted-foreground">≈ {baht(p * i.quantity_on_hand)} บาท</span>}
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
          <Button type="button" variant="outline" size="sm" className="gap-1 text-xs" onClick={() => openAdjust(i, "out")}>
            <PackageMinus className="h-3.5 w-3.5" /> เบิก/ตัดสต๊อค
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
  const adjustPrice = adjustTarget ? latestPrice(adjustTarget.item) : null;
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
        <Button type="button" onClick={() => { setError(null); setQtyInput(""); setPriceInput(""); setItemForm({ existing: null }); }}>
          <Plus className="h-4 w-4" /> เพิ่มวัสดุใหม่
        </Button>
        {items.some((i) => i.transactions.length > 0) && (
          <Button type="button" variant="outline" className="gap-1" onClick={exportAllCsv}>
            <Download className="h-4 w-4" /> ดาวน์โหลดรายงาน CSV
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState icon={PackagePlus} title="ยังไม่มีรายการสต๊อค" description="กด 'เพิ่มวัสดุใหม่' เพื่อเริ่มต้น" />
      ) : (
        <SortableTable columns={columns} rows={items} rowKey={(i) => i.id} />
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
                  {adjustTarget.mode === "in" ? "นำเข้าสต๊อค (รับ)" : adjustTarget.mode === "out" ? "เบิก / ตัดสต๊อค (จ่าย)" : "คืนสต๊อค"}: {adjustTarget.item.name}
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
                      <Label>จำนวน{adjustTarget.mode === "out" ? "ที่เบิก" : "ที่คืน"} ({unitLabel})</Label>
                      <Input type="number" name="qty" min={1} step={1} required autoFocus value={qtyInput} onChange={(e) => setQtyInput(e.target.value)} />
                    </div>
                    {adjustPrice != null && qtyNum > 0 && (
                      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                        คิดมูลค่า {baht(adjustPrice * qtyNum)} บาท (ราคาต่อหน่วยล่าสุด {baht(adjustPrice)} บาท รวม VAT)
                      </p>
                    )}
                    <div className="flex flex-col gap-1.5">
                      <Label>{adjustTarget.mode === "out" ? "รับ/จ่ายให้ (ผู้รับของ)" : "คืนโดย"}</Label>
                      <select name="recipientId" defaultValue={currentEmployeeId} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                        {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
                      </select>
                    </div>
                    <div className="grid grid-cols-[8rem_1fr] gap-2">
                      <div className="flex flex-col gap-1.5">
                        <Label>รหัส JOB</Label>
                        <Input name="jobCode" list="stock-jobs" placeholder="02-69-018" />
                        <datalist id="stock-jobs">
                          {jobSuggestions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                        </datalist>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label>ชื่อ JOB / หลักสูตร</Label>
                        <Input name="project" placeholder="เช่น BEP รุ่นที่ 8" />
                      </div>
                    </div>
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
