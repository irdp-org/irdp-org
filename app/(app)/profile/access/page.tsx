import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { getCurrentEmployee } from "@/lib/auth";
import { driveAccessFor } from "@/lib/drive-access";
import { loadPresenceMap } from "@/lib/presence";
import { roleLabelTh } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/shell/PageHeader";

export const dynamic = "force-dynamic";

const ROLE_CAN: Record<string, string> = {
  employee: "ดูและจัดการคำขอ/ข้อมูลของตัวเอง",
  dept_head: "อนุมัติ ตีกลับ ยกเลิก และแก้คำขอของคนในฝ่าย",
  hr: "เห็นทุกฝ่าย แก้ข้อมูลพนักงานและเวลาในคำขอ ออกรีพอร์ต (อนุมัติไม่ได้)",
  admin: "จัดการผู้ใช้และข้อมูลทั้งระบบ",
  exec: "ดูได้ทุกฝ่ายและกดรับทราบ",
};

const card = "rounded-xl border border-border bg-card px-3 py-3";

async function Drives({ email }: { email: string }) {
  const drives = await driveAccessFor(email);
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {drives.map((d) => (
        <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm text-foreground">{d.name}</p>
            <p className={`text-xs ${d.role ? "text-success" : "text-muted-foreground"}`}>
              {d.role ?? (d.role === undefined ? "อ่านสิทธิ์ไม่ได้ตอนนี้" : d.groups.length ? "ไม่มีสิทธิ์ของตัวเอง (อาจได้ผ่านกลุ่ม)" : "ไม่มีสิทธิ์")}
            </p>
          </div>
          {d.role && (
            <a href={`https://drive.google.com/drive/folders/${d.id}`} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 text-xs text-primary">
              เปิด <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function MyAccessPage() {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");
  const admin = createAdminClient();
  const [{ data: dept }, { data: dcc }, { data: qmr }, { data: reader }, presence] = await Promise.all([
    me.department_id ? admin.from("departments").select("name").eq("id", me.department_id).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("qms_document_controllers").select("employee_id").eq("employee_id", me.id).maybeSingle(),
    admin.from("qms_qmr").select("employee_id").eq("employee_id", me.id).maybeSingle(),
    admin.from("qms_confidential_readers").select("employee_id").eq("employee_id", me.id).maybeSingle(),
    loadPresenceMap([me.id]),
  ]);
  const today = presence.get(me.id);
  const duties = [dcc && "ผู้ควบคุมเอกสาร (DCC)", qmr && "ตัวแทนฝ่ายบริหารคุณภาพ (QMR)", reader && "อ่านเอกสารลับได้"].filter(Boolean) as string[];

  return (
    <div>
      <PageHeader
        title="สิทธิ์ของฉัน"
        action={
          <Link href="/profile" className="shrink-0 text-sm text-primary hover:underline">
            กลับ
          </Link>
        }
      />
      <div className="flex max-w-xl flex-col gap-4 px-4 pb-8 md:px-6">
        <div className={card}>
          <p className="text-xs text-muted-foreground">บทบาทในระบบ</p>
          <p className="text-base font-semibold text-foreground">
            {roleLabelTh[me.role]}
            {dept?.name ? ` · ฝ่าย${dept.name}` : ""}
          </p>
          <p className="text-sm text-muted-foreground">{ROLE_CAN[me.role]}</p>
          {duties.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {duties.map((d) => (
                <span key={d} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  {d}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className={card}>
          <p className="text-xs text-muted-foreground">สถานะที่เพื่อนร่วมงานเห็นตอนนี้</p>
          <p className="text-sm text-foreground">{today?.label ? `${today.label} · ${today.lastSeenText ?? ""}` : (today?.lastSeenText ?? "ออนไลน์")}</p>
          <p className="text-xs text-muted-foreground">เปลี่ยนเองตามใบลาและคำขอ WFH / นอกสถานที่ของวันนี้</p>
        </div>
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">ไดรฟ์กลาง (ISO)</h2>
          <Suspense fallback={<p className={`${card} text-sm text-muted-foreground`}>กำลังตรวจสิทธิ์จาก Google Drive…</p>}>
            <Drives email={me.email} />
          </Suspense>
          <p className="text-xs text-muted-foreground">ต้องการสิทธิ์เพิ่ม ให้แจ้งผู้ดูแลระบบ</p>
        </section>
      </div>
    </div>
  );
}
