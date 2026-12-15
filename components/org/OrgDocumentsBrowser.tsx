"use client";

import { useMemo, useState } from "react";
import { ExternalLink, FileText, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type OrgDocRow = {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  google_view_url: string | null;
  file_size_bytes: number | null;
};

const CATEGORY_LABELS: Record<string, string> = {
  regulation: "ระเบียบ",
  directive: "คำสั่ง",
  announcement: "ประกาศ",
  founding: "เอกสารจัดตั้ง",
  tax: "ภาษี / เลขประจำตัว",
  consultant: "ที่ปรึกษาไทย",
  other: "อื่นๆ",
};
const CATEGORY_ORDER = ["regulation", "announcement", "directive", "founding", "tax", "consultant", "other"];

function fileSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Regulations, announcements and directives — search + category chips, top of /org. */
export function OrgDocumentsBrowser({ docs }: { docs: OrgDocRow[] }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of docs) m.set(d.category ?? "other", (m.get(d.category ?? "other") ?? 0) + 1);
    return m;
  }, [docs]);
  const cats = CATEGORY_ORDER.filter((c) => counts.get(c));

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return docs
      .filter((d) => cat === "all" || (d.category ?? "other") === cat)
      .filter((d) => !needle || d.title.toLowerCase().includes(needle) || (d.description ?? "").toLowerCase().includes(needle))
      .sort((a, b) => CATEGORY_ORDER.indexOf(a.category ?? "other") - CATEGORY_ORDER.indexOf(b.category ?? "other"));
  }, [docs, q, cat]);

  if (docs.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border py-8 text-center">
        <FileText className="h-8 w-8 text-muted-foreground/40" />
        <p className="text-sm text-muted-foreground">ยังไม่มีเอกสาร</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาระเบียบ ประกาศ คำสั่ง..." className="pl-9" />
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        {[{ key: "all", label: "ทั้งหมด", n: docs.length }, ...cats.map((c) => ({ key: c, label: CATEGORY_LABELS[c] ?? c, n: counts.get(c) ?? 0 }))].map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setCat(c.key)}
            className={cn(
              "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors",
              cat === c.key ? "bg-primary text-primary-foreground" : "border border-border bg-white text-foreground"
            )}
          >
            {c.label} {c.n}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">ไม่พบเอกสารที่ค้นหา</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
          {shown.map((doc) => (
            <li key={doc.id}>
              <a
                href={doc.google_view_url ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={cn("flex items-center gap-3 px-4 py-3", doc.google_view_url ? "hover:bg-surface" : "pointer-events-none opacity-50")}
              >
                <FileText className="h-4 w-4 shrink-0 text-primary/60" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-foreground">{doc.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {CATEGORY_LABELS[doc.category ?? "other"] ?? doc.category}
                    {doc.description ? ` · ${doc.description}` : ""}
                    {doc.file_size_bytes ? ` · ${fileSize(doc.file_size_bytes)}` : ""}
                  </span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
