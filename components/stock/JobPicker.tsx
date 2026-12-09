"use client";

import { useMemo, useRef, useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export type JobOption = { id: string; job_code: string; name: string; is_active: boolean };
export type JobValue = { code: string; name: string };

/**
 * Pick a JOB from the register (type part of the code or the name — "BEP",
 * "02-69", "รุ่นที่ 8") and both the รหัส JOB and the ชื่อ JOB are filled in
 * together, so they can't be mismatched. A job that isn't in the register yet
 * can be typed once ("เพิ่ม JOB ใหม่") and is remembered when the slip is saved.
 * Newest codes first, cancelled jobs hidden.
 */
export function JobPicker({ jobs, value, onChange, label = "JOB / หลักสูตร" }: { jobs: JobOption[]; value: JobValue; onChange: (v: JobValue) => void; label?: string }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return jobs
      .filter((j) => j.is_active)
      .filter((j) => terms.every((t) => `${j.job_code} ${j.name}`.toLowerCase().includes(t)))
      .slice(0, 12);
  }, [jobs, query]);

  const selected = value.code || value.name;
  const known = jobs.find((j) => j.job_code === value.code);

  if (selected && !adding) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label>{label}</Label>
        <div className="flex items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm">
          <span className="min-w-0">
            {value.code && <span className="font-semibold">{value.code}</span>}
            {value.code && value.name ? " · " : ""}
            <span>{value.name}</span>
            {value.code && !known && <span className="ml-1 rounded bg-amber-100 px-1.5 text-[11px] text-amber-700">JOB ใหม่ — จะจำไว้</span>}
          </span>
          <button type="button" onClick={() => { onChange({ code: "", name: "" }); setQuery(""); }} className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="เปลี่ยน JOB">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  if (adding) {
    return (
      <div className="flex flex-col gap-1.5 rounded-lg border border-border p-2">
        <Label>เพิ่ม JOB ใหม่ (ใส่ครั้งเดียว ครั้งต่อไปเลือกได้เลย)</Label>
        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <Input value={value.code} onChange={(e) => onChange({ ...value, code: e.target.value.trim() })} placeholder="รหัส 02-69-018" autoFocus />
          <Input value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="ชื่อ JOB เช่น BEP รุ่นที่ 8" />
        </div>
        <div className="flex gap-3 text-xs">
          <button type="button" disabled={!value.code || !value.name} onClick={() => setAdding(false)} className="inline-flex items-center gap-1 font-medium text-primary disabled:opacity-40">
            <Check className="h-3.5 w-3.5" /> ใช้ JOB นี้
          </button>
          <button type="button" onClick={() => { setAdding(false); onChange({ code: "", name: "" }); }} className="text-muted-foreground">ยกเลิก</button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col gap-1.5" ref={boxRef}>
      <Label>{label}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="ค้นหารหัสหรือชื่อ เช่น BEP, 02-69, รุ่นที่ 8"
          className="pl-8"
        />
      </div>
      {open && (
        <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-md border border-border bg-background shadow-md">
          {matches.map((j) => (
            <li key={j.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange({ code: j.job_code, name: j.name }); setQuery(""); setOpen(false); }}
                className={cn("flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-muted")}
              >
                <span className="shrink-0 font-medium">{j.job_code}</span>
                <span className="text-muted-foreground">{j.name}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">ไม่พบ JOB ที่ตรงกับคำค้น</li>}
          <li className="border-t border-border">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setAdding(true); setOpen(false); onChange({ code: "", name: "" }); }}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm text-primary hover:bg-muted"
            >
              <Plus className="h-3.5 w-3.5" /> เพิ่ม JOB ใหม่
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}
