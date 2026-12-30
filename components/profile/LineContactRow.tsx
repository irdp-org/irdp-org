"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, MessageCircle } from "lucide-react";
import { updateLineContact } from "@/app/(app)/profile/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lineHref } from "@/lib/line";

/** One quiet line in the profile's shortcut list; opens to edit. */
export function LineContactRow({ value, defaultOpen }: { value: string | null; defaultOpen: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState(value ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();
  const href = lineHref(value);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const res = await updateLineContact(text);
      setMessage(res.error ? { ok: false, text: res.error } : { ok: true, text: "บันทึกแล้ว ✓" });
      if (!res.error) router.refresh();
    });
  }

  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm">
        <MessageCircle className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-foreground">LINE ของฉัน</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{value || "ยังไม่ได้ใส่"}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <form onSubmit={save} className="flex flex-col gap-2 px-4 pb-3">
          <p className="text-xs text-muted-foreground">
            เพื่อนร่วมงานจะกดทักคุณจากสมุดรายชื่อได้ — ในแอป LINE กด เพิ่มเพื่อน › คิวอาร์โค้ด › คิวอาร์โค้ดของฉัน › คัดลอกลิงก์ แล้ววางที่นี่
          </p>
          <div className="flex gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="วางลิงก์ หรือ LINE ID" autoCapitalize="none" autoCorrect="off" />
            <Button type="submit" disabled={isPending}>
              {isPending ? "กำลังบันทึก…" : "บันทึก"}
            </Button>
          </div>
          {message && <p className={`text-sm ${message.ok ? "text-success" : "text-danger"}`}>{message.text}</p>}
          {href && (
            <a href={href} target="_blank" rel="noopener noreferrer" className="self-start text-xs text-primary hover:underline">
              ลองกดดูว่าเปิดเป็นบัญชีของคุณ →
            </a>
          )}
        </form>
      )}
    </div>
  );
}
