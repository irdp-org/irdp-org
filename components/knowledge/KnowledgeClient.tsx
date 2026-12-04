"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, Eye, Lightbulb, Pencil, Plus, Search, Wrench } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState } from "@/components/shell/EmptyState";
import { cn } from "@/lib/utils";
import { compressImage } from "@/lib/image-compress";
import { KB_CATEGORIES, kbCategory, type KbArticle, type KbPrefill } from "@/lib/knowledge";
import { saveArticle, deleteArticle, bumpArticleView } from "@/app/(app)/knowledge/actions";

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" });

export function KnowledgeClient({
  articles,
  canWrite,
  prefill,
  openNew,
}: {
  articles: KbArticle[];
  canWrite: boolean;
  prefill: KbPrefill | null;
  openNew: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ existing: KbArticle | null; key: number } | null>(openNew ? { existing: null, key: 1 } : null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const viewed = useRef(new Set<string>());

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of articles) m.set(a.category, (m.get(a.category) ?? 0) + 1);
    return m;
  }, [articles]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return articles
      .filter((a) => category === "all" || a.category === category)
      .filter((a) => {
        if (terms.length === 0) return true;
        const hay = [a.title, a.problem, a.solution, ...a.tags].filter(Boolean).join(" ").toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
  }, [articles, category, query]);

  function toggle(a: KbArticle) {
    const opening = openId !== a.id;
    setOpenId(opening ? a.id : null);
    if (opening && !viewed.current.has(a.id)) {
      viewed.current.add(a.id);
      void bumpArticleView(a.id);
    }
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      await deleteArticle(id);
      setConfirmId(null);
      setOpenId(null);
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{articles.length} บทความ</p>
        {canWrite ? (
          <Button size="sm" onClick={() => setEditor({ existing: null, key: Date.now() })}>
            <Plus className="mr-1 h-4 w-4" /> เขียนบทความ
          </Button>
        ) : (
          <Link href="/tasks?tab=it" className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-3 text-sm text-muted-foreground hover:text-foreground">
            <Wrench className="h-4 w-4" /> ไม่เจอคำตอบ? แจ้งซ่อม IT
          </Link>
        )}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหาอาการ เช่น ปริ้นไม่ออก, ลืมรหัสผ่าน, wifi" className="pl-9" />
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
        {[{ value: "all", label: "ทั้งหมด" }, ...KB_CATEGORIES].map((c) => {
          const n = c.value === "all" ? articles.length : counts.get(c.value) ?? 0;
          if (c.value !== "all" && n === 0) return null;
          return (
            <button
              key={c.value}
              type="button"
              onClick={() => setCategory(c.value)}
              className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", category === c.value ? "border-blue-600 bg-blue-600 text-white" : "border-border bg-white text-muted-foreground")}
            >
              {c.label} <span className="opacity-70">{n}</span>
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Lightbulb}
          title={articles.length ? "ไม่พบบทความ" : "ยังไม่มีบทความ"}
          description={articles.length ? "ลองใช้คำค้นอื่น หรือแจ้งซ่อม IT ได้ที่เมนู งาน / แจ้งซ่อม IT" : "ทีม IT บันทึกวิธีแก้ปัญหาที่พบบ่อยได้ที่นี่"}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((a) => {
            const open = openId === a.id;
            const cat = kbCategory(a.category);
            return (
              <div key={a.id} className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
                <button type="button" onClick={() => toggle(a)} className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{a.title}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className={cn("rounded-full px-2 py-0.5 font-medium", cat.badge)}>{cat.label}</span>
                      {a.tags.map((t) => <span key={t} className="rounded-full bg-gray-100 px-2 py-0.5">{t}</span>)}
                      <span>อัปเดต {fmtDate(a.updated_at)}</span>
                      <span className="inline-flex items-center gap-0.5"><Eye className="h-3 w-3" /> {a.view_count}</span>
                    </div>
                  </div>
                  {open ? <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />}
                </button>

                {open && (
                  <div className="flex flex-col gap-3 border-t border-gray-100 px-4 py-3 text-sm">
                    {a.problem && (
                      <div>
                        <p className="mb-1 text-xs font-semibold text-red-700">อาการ / ปัญหา</p>
                        <p className="whitespace-pre-wrap">{a.problem}</p>
                      </div>
                    )}
                    {a.solution && (
                      <div>
                        <p className="mb-1 text-xs font-semibold text-green-700">วิธีแก้</p>
                        <p className="whitespace-pre-wrap">{a.solution}</p>
                      </div>
                    )}
                    {a.images.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {a.images.map((img) => (
                          <a key={img.drive_id} href={img.view_url} target="_blank" rel="noopener noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={img.url} alt={img.name} className="h-28 w-auto rounded-lg border border-border object-cover" />
                          </a>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{a.author_name ? `เขียนโดย ${a.author_name}` : ""}</span>
                      {canWrite && (
                        <span className="flex items-center gap-3">
                          <button type="button" className="inline-flex items-center gap-1 text-primary" onClick={() => setEditor({ existing: a, key: Date.now() })}>
                            <Pencil className="h-3.5 w-3.5" /> แก้ไข
                          </button>
                          {confirmId === a.id ? (
                            <>
                              <button disabled={isPending} onClick={() => handleDelete(a.id)} className="text-red-600">ยืนยันลบ</button>
                              <button onClick={() => setConfirmId(null)} className="text-gray-400">ยกเลิก</button>
                            </>
                          ) : (
                            <button onClick={() => setConfirmId(a.id)} className="text-gray-400">ลบ</button>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editor && (
        <ArticleSheet
          key={editor.key}
          existing={editor.existing}
          prefill={editor.existing ? null : prefill}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  );
}

function ArticleSheet({ existing, prefill, onClose }: { existing: KbArticle | null; prefill: KbPrefill | null; onClose: () => void }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();

  const init = existing ?? (prefill ? { ...prefill, images: [], tags: prefill.tags } : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!formRef.current) return;
    setError(null);
    const fd = new FormData(formRef.current);
    fd.delete("images");
    const files = await Promise.all([...(fileRef.current?.files ?? [])].map((f) => compressImage(f)));
    if (files.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024) {
      setError("ไฟล์รวมใหญ่เกินไป แนบได้ไม่เกิน 4MB ต่อครั้ง");
      return;
    }
    files.forEach((f) => fd.append("images", f));
    removed.forEach((id) => fd.append("removeImage", id));
    if (prefill && !existing) fd.set("sourceTaskId", prefill.source_task_id);
    startTransition(async () => {
      const res = await saveArticle(existing?.id ?? null, fd);
      if (res.error) {
        setError(res.error);
        return;
      }
      onClose();
      router.refresh();
    });
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[92vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>{existing ? "แก้ไขบทความ" : "เขียนบทความความรู้"}</SheetTitle>
        </SheetHeader>
        <form ref={formRef} onSubmit={submit} className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-6">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kb-title">หัวข้อ *</Label>
            <Input id="kb-title" name="title" required defaultValue={init?.title ?? ""} placeholder="เช่น ปริ้นเตอร์ขึ้น Offline" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kb-cat">หมวด</Label>
              <select id="kb-cat" name="category" defaultValue={init?.category ?? "it"} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                {KB_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kb-tags">แท็ก (คั่นด้วย ,)</Label>
              <Input id="kb-tags" name="tags" defaultValue={init?.tags.join(", ") ?? ""} placeholder="ปริ้นเตอร์, wifi" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kb-problem">อาการ / ปัญหาที่พบ</Label>
            <Textarea id="kb-problem" name="problem" rows={3} defaultValue={init?.problem ?? ""} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kb-solution">วิธีแก้ (เขียนเป็นขั้นตอน บรรทัดละข้อ)</Label>
            <Textarea id="kb-solution" name="solution" rows={5} defaultValue={init?.solution ?? ""} />
          </div>

          {existing && existing.images.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {existing.images.filter((i) => !removed.has(i.drive_id)).map((img) => (
                <div key={img.drive_id} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.url} alt={img.name} className="h-20 w-auto rounded-lg border border-border object-cover" />
                  <button type="button" aria-label="ลบรูป" onClick={() => setRemoved((p) => new Set(p).add(img.drive_id))} className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 px-1.5 text-xs text-white">×</button>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kb-images">รูปประกอบ / ภาพหน้าจอ (เก็บใน Google Drive)</Label>
            <input ref={fileRef} id="kb-images" type="file" multiple accept="image/*" className="text-sm" />
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : "บันทึก"}</Button>
            <Button type="button" variant="ghost" onClick={onClose}>ยกเลิก</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
