"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { updateLineContact } from "@/app/(app)/profile/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { lineHref } from "@/lib/line";

export function LineContactCard({ value }: { value: string | null }) {
  const router = useRouter();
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
    <Card className="mb-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageCircle className="h-4 w-4 text-[#06C755]" /> LINE ของฉัน
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            ใส่ครั้งเดียว เพื่อนร่วมงานกดทักคุณจากสมุดรายชื่อได้เลย — ในแอป LINE กด เพิ่มเพื่อน › คิวอาร์โค้ด › คิวอาร์โค้ดของฉัน › คัดลอกลิงก์ แล้ววางที่นี่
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
      </CardContent>
    </Card>
  );
}
