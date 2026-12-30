"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import type { VaultEntry } from "@/lib/vault-shared";

/** One stored password: masked until asked for. */
export function EntryRow({ entry, children }: { entry: VaultEntry; children?: ReactNode }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(entry.secret);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-sm font-medium text-foreground">{entry.label}</p>
      {entry.username && <p className="break-all text-xs text-muted-foreground">ผู้ใช้: {entry.username}</p>}
      <div className="flex items-center gap-1.5">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-muted px-2.5 py-1.5 text-sm">{shown ? entry.secret : "••••••••"}</code>
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "ซ่อนรหัส" : "แสดงรหัส"} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border">
          {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
        <button type="button" onClick={copy} aria-label="คัดลอกรหัส" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border">
          {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
      {entry.note && <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{entry.note}</p>}
      {children}
    </div>
  );
}
