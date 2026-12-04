"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Mail, MessageCircle, Mic, Pencil, Phone, Plus, Search, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState } from "@/components/shell/EmptyState";
import { saveSpeaker, deleteSpeaker } from "@/app/(app)/training/contacts-actions";
import { speakerFullName, type Speaker } from "@/lib/tms-contacts";

function ContactLinks({ phone, email, lineId }: { phone: string | null; email: string | null; lineId?: string | null }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {phone && (
        <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
          <Phone className="h-3.5 w-3.5" /> {phone}
        </a>
      )}
      {email && (
        <a href={`mailto:${email}`} className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
          <Mail className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{email}</span>
        </a>
      )}
      {lineId && (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-700">
          <MessageCircle className="h-3.5 w-3.5" /> LINE: {lineId}
        </span>
      )}
    </div>
  );
}

export function SpeakersClient({ speakers }: { speakers: Speaker[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Speaker | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return speakers;
    return speakers.filter((s) =>
      [speakerFullName(s), s.title, s.organization, s.secretary_name, s.phone, s.email, ...s.topics]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [speakers, query]);

  function openSheet(s: Speaker | null) {
    setEditing(s);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      await deleteSpeaker(id);
      setConfirmId(null);
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-700">
          <Mic className="h-4 w-4 text-blue-500" /> รายชื่อวิทยากร ({speakers.length})
        </h2>
        <div className="flex gap-2">
          <a href="/training/speakers/export" className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-3 text-sm text-muted-foreground hover:text-foreground">
            <Download className="h-4 w-4" /> CSV
          </a>
          <Button size="sm" onClick={() => openSheet(null)}>
            <Plus className="mr-1 h-4 w-4" /> เพิ่มวิทยากร
          </Button>
        </div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหา ชื่อ / หน่วยงาน / หัวข้อ / เลขา" className="pl-9" />
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={Mic} title={speakers.length ? "ไม่พบวิทยากร" : "ยังไม่มีรายชื่อวิทยากร"} description="กด 'เพิ่มวิทยากร' เพื่อบันทึกข้อมูลติดต่อ" />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((s) => (
            <div key={s.id} className="flex flex-col gap-2 rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{speakerFullName(s)}</p>
                  {(s.title || s.organization) && (
                    <p className="text-xs text-muted-foreground">{[s.title, s.organization].filter(Boolean).join(" · ")}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" aria-label="แก้ไข" onClick={() => openSheet(s)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  {confirmId === s.id ? (
                    <>
                      <button disabled={isPending} onClick={() => handleDelete(s.id)} className="text-xs text-red-600">ยืนยัน</button>
                      <button onClick={() => setConfirmId(null)} className="text-xs text-gray-400">ยกเลิก</button>
                    </>
                  ) : (
                    <button onClick={() => setConfirmId(s.id)} className="text-xs text-gray-400">ลบ</button>
                  )}
                </div>
              </div>

              {s.topics.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {s.topics.map((t) => (
                    <span key={t} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">{t}</span>
                  ))}
                </div>
              )}

              <ContactLinks phone={s.phone} email={s.email} lineId={s.line_id} />

              {(s.secretary_name || s.secretary_phone || s.secretary_email) && (
                <div className="flex flex-col gap-1.5 rounded-lg bg-amber-50 px-3 py-2">
                  <p className="flex items-center gap-1 text-xs font-medium text-amber-800">
                    <UserRound className="h-3.5 w-3.5" /> ประสานงานผ่าน: {s.secretary_name || "เลขา"}
                  </p>
                  <ContactLinks phone={s.secretary_phone} email={s.secretary_email} />
                </div>
              )}

              {s.note && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{s.note}</p>}
            </div>
          ))}
        </div>
      )}

      <SpeakerSheet key={sheetKey} open={sheetOpen} onOpenChange={setSheetOpen} existing={editing} />
    </div>
  );
}

function F({ name, label, type = "text", value, placeholder }: { name: string; label: string; type?: string; value?: string | null; placeholder?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`sp-${name}`}>{label}</Label>
      <Input id={`sp-${name}`} name={name} type={type} defaultValue={value ?? ""} placeholder={placeholder} />
    </div>
  );
}

function SpeakerSheet({ open, onOpenChange, existing }: { open: boolean; onOpenChange: (o: boolean) => void; existing: Speaker | null }) {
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
      const res = await saveSpeaker(existing?.id ?? null, fd);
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
          <SheetTitle>{existing ? "แก้ไขข้อมูลวิทยากร" : "เพิ่มวิทยากร"}</SheetTitle>
        </SheetHeader>
        <form ref={formRef} onSubmit={submit} className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-6">
          <div className="grid grid-cols-[6rem_1fr] gap-3">
            <F name="prefix" label="คำนำหน้า" value={existing?.prefix} placeholder="ดร." />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sp-first_name">ชื่อ *</Label>
              <Input id="sp-first_name" name="first_name" required defaultValue={existing?.first_name ?? ""} />
            </div>
          </div>
          <F name="last_name" label="นามสกุล" value={existing?.last_name} />
          <F name="title" label="ตำแหน่ง / ตำแหน่งทางวิชาการ" value={existing?.title} />
          <F name="organization" label="หน่วยงาน" value={existing?.organization} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sp-topics">หัวข้อที่เชี่ยวชาญ / เคยบรรยาย (คั่นด้วย ,)</Label>
            <Input id="sp-topics" name="topics" defaultValue={existing?.topics.join(", ") ?? ""} placeholder="ภาวะผู้นำ, การบริหารความเสี่ยง" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <F name="phone" label="เบอร์โทร" type="tel" value={existing?.phone} />
            <F name="email" label="อีเมล" type="email" value={existing?.email} />
            <F name="line_id" label="LINE ID" value={existing?.line_id} />
          </div>

          <p className="mt-2 text-sm font-semibold text-gray-700">เลขา / ผู้ประสานงาน (ถ้ามี)</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <F name="secretary_name" label="ชื่อ" value={existing?.secretary_name} />
            <F name="secretary_phone" label="เบอร์โทร" type="tel" value={existing?.secretary_phone} />
            <F name="secretary_email" label="อีเมล" type="email" value={existing?.secretary_email} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sp-note">หมายเหตุ</Label>
            <Textarea id="sp-note" name="note" rows={2} defaultValue={existing?.note ?? ""} placeholder="เช่น ค่าตอบแทน, ช่วงเวลาที่สะดวก, ต้องทำหนังสือเชิญล่วงหน้า" />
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
