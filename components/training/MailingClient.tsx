"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, FileSpreadsheet, Mail, MailPlus, Pencil, Phone, Plus, Printer, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState } from "@/components/shell/EmptyState";
import { cn } from "@/lib/utils";
import { csvToObjects } from "@/lib/csv";
import {
  MAILING_CATEGORIES,
  MAILING_CATEGORY_LABEL,
  MAILING_CSV_HEADER_KEY,
  mailingLabelLines,
  type MailingContact,
} from "@/lib/tms-contacts";
import { saveMailingContact, deleteMailingContact, importMailingContacts } from "@/app/(app)/training/contacts-actions";

const badgeOf = (cat: string) => MAILING_CATEGORIES.find((c) => c.value === cat)?.badge ?? "bg-gray-100 text-gray-600";

export function MailingClient({ contacts }: { contacts: MailingContact[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<MailingContact | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of contacts) m.set(c.category, (m.get(c.category) ?? 0) + 1);
    return m;
  }, [contacts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return contacts
      .filter((c) => category === "all" || c.category === category)
      .filter((c) =>
        !q
          ? true
          : [c.organization, c.division, c.recipient, c.address, c.province, c.postal_code, c.phone, c.email]
              .filter(Boolean)
              .join(" ")
              .toLowerCase()
              .includes(q)
      );
  }, [contacts, category, query]);

  const allShownSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllShown() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allShownSelected) filtered.forEach((c) => next.delete(c.id));
      else filtered.forEach((c) => next.add(c.id));
      return next;
    });
  }

  function openSheet(c: MailingContact | null) {
    setEditing(c);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      await deleteMailingContact(id);
      setConfirmId(null);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      router.refresh();
    });
  }

  async function handleImport(file: File) {
    setImportMsg(null);
    const rows = csvToObjects(await file.text(), MAILING_CSV_HEADER_KEY);
    startTransition(async () => {
      const res = await importMailingContacts(rows);
      if ("error" in res && res.error) {
        setImportMsg(`นำเข้าไม่สำเร็จ: ${res.error}`);
        return;
      }
      if ("inserted" in res) {
        const errs = res.rowErrors ?? [];
        const skipped = errs.length ? ` · ข้าม ${errs.length} แถว (${errs.slice(0, 3).map((e) => `แถว ${e.row}: ${e.message}`).join(", ")})` : "";
        setImportMsg(`นำเข้าแล้ว ${res.inserted} รายการ${skipped}`);
      }
      router.refresh();
    });
  }

  const printHref = selected.size
    ? `/print/mailing-labels?ids=${[...selected].join(",")}`
    : `/print/mailing-labels${category !== "all" ? `?category=${category}` : ""}`;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-700">
          <MailPlus className="h-4 w-4 text-blue-500" /> ที่อยู่ส่งไปรษณีย์ ({contacts.length})
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={isPending} onClick={() => fileRef.current?.click()}>
            <Upload className="mr-1 h-4 w-4" /> นำเข้า CSV
          </Button>
          <a href="/training/mailing/export?template=1" className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-3 text-sm text-muted-foreground hover:text-foreground">
            <FileSpreadsheet className="h-4 w-4" /> แม่แบบ
          </a>
          <a
            href={`/training/mailing/export${category !== "all" ? `?category=${category}` : ""}`}
            className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-3 text-sm text-muted-foreground hover:text-foreground"
          >
            <Download className="h-4 w-4" /> CSV
          </a>
          <Button size="sm" onClick={() => openSheet(null)}>
            <Plus className="mr-1 h-4 w-4" /> เพิ่มที่อยู่
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImport(f);
            e.target.value = "";
          }}
        />
      </div>
      {importMsg && <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-700">{importMsg}</p>}

      <div className="flex gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
        {[{ value: "all", label: "ทั้งหมด" }, ...MAILING_CATEGORIES].map((c) => {
          const n = c.value === "all" ? contacts.length : counts.get(c.value) ?? 0;
          return (
            <button
              key={c.value}
              type="button"
              onClick={() => setCategory(c.value)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1 text-sm",
                category === c.value ? "border-blue-600 bg-blue-600 text-white" : "border-border bg-white text-muted-foreground"
              )}
            >
              {c.label} <span className="opacity-70">{n}</span>
            </button>
          );
        })}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหา หน่วยงาน / ส่วนงาน / ผู้รับ / จังหวัด" className="pl-9" />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1.5 text-muted-foreground">
          <input type="checkbox" checked={allShownSelected} onChange={toggleAllShown} /> เลือกทั้งหมดที่แสดง
        </label>
        <span className="text-xs text-muted-foreground">เลือกแล้ว {selected.size}</span>
        <a href={printHref} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex h-9 items-center gap-1 rounded-md bg-blue-600 px-3 text-sm font-medium text-white">
          <Printer className="h-4 w-4" /> พิมพ์ฉลาก{selected.size ? ` (${selected.size})` : category !== "all" ? ` (${MAILING_CATEGORY_LABEL[category]})` : " (ทั้งหมด)"}
        </a>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={MailPlus} title={contacts.length ? "ไม่พบรายการ" : "ยังไม่มีที่อยู่"} description="เพิ่มทีละรายการ หรือนำเข้าจากไฟล์ CSV (ดาวน์โหลดแม่แบบก่อน)" />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((c) => (
            <div key={c.id} className={cn("flex gap-3 rounded-xl border bg-white p-4 shadow-sm", selected.has(c.id) ? "border-blue-300" : "border-gray-100")}>
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label="เลือก" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", badgeOf(c.category))}>{MAILING_CATEGORY_LABEL[c.category] ?? c.category}</span>
                    <p className="mt-1 font-semibold text-foreground">{c.organization}</p>
                    {c.division && <p className="text-xs text-muted-foreground">{c.division}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" aria-label="แก้ไข" onClick={() => openSheet(c)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {confirmId === c.id ? (
                      <>
                        <button disabled={isPending} onClick={() => handleDelete(c.id)} className="text-xs text-red-600">ยืนยัน</button>
                        <button onClick={() => setConfirmId(null)} className="text-xs text-gray-400">ยกเลิก</button>
                      </>
                    ) : (
                      <button onClick={() => setConfirmId(c.id)} className="text-xs text-gray-400">ลบ</button>
                    )}
                  </div>
                </div>
                <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-700">
                  {mailingLabelLines(c).map((l, i) => (
                    <p key={i}>{i === 0 && c.recipient ? `เรียน ${l}` : l}</p>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {c.phone && (
                    <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                      <Phone className="h-3.5 w-3.5" /> {c.phone}
                    </a>
                  )}
                  {c.email && (
                    <a href={`mailto:${c.email}`} className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                      <Mail className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{c.email}</span>
                    </a>
                  )}
                </div>
                {c.note && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{c.note}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      <MailingSheet key={sheetKey} open={sheetOpen} onOpenChange={setSheetOpen} existing={editing} />
    </div>
  );
}

function F({ name, label, type = "text", value, required, placeholder }: { name: string; label: string; type?: string; value?: string | null; required?: boolean; placeholder?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`ml-${name}`}>{label}{required ? " *" : ""}</Label>
      <Input id={`ml-${name}`} name={name} type={type} required={required} defaultValue={value ?? ""} placeholder={placeholder} />
    </div>
  );
}

function MailingSheet({ open, onOpenChange, existing }: { open: boolean; onOpenChange: (o: boolean) => void; existing: MailingContact | null }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    setError(null);
    startTransition(async () => {
      const res = await saveMailingContact(existing?.id ?? null, fd);
      if (res.error) {
        setError(res.error);
        return;
      }
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>{existing ? "แก้ไขที่อยู่" : "เพิ่มที่อยู่ส่งไปรษณีย์"}</SheetTitle>
        </SheetHeader>
        <form ref={formRef} onSubmit={submit} className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-6">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ml-category">ประเภทหน่วยงาน</Label>
            <select id="ml-category" name="category" defaultValue={existing?.category ?? "government"} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              {MAILING_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>
          <F name="recipient" label="ส่งถึง (ชื่อ / ตำแหน่ง)" value={existing?.recipient} placeholder="ผู้อำนวยการกองการเจ้าหน้าที่" />
          <F name="organization" label="หน่วยงาน" required value={existing?.organization} />
          <F name="division" label="ส่วนงาน / กอง / ฝ่าย" value={existing?.division} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ml-address">ที่อยู่</Label>
            <Textarea id="ml-address" name="address" rows={2} defaultValue={existing?.address ?? ""} placeholder="เลขที่ ถนน แขวง/ตำบล เขต/อำเภอ" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F name="province" label="จังหวัด" value={existing?.province} />
            <F name="postal_code" label="รหัสไปรษณีย์" value={existing?.postal_code} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F name="phone" label="เบอร์ติดต่อ" type="tel" value={existing?.phone} />
            <F name="email" label="อีเมล" type="email" value={existing?.email} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ml-note">หมายเหตุ</Label>
            <Textarea id="ml-note" name="note" rows={2} defaultValue={existing?.note ?? ""} />
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : "บันทึก"}</Button>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
