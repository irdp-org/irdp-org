import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getCurrentEmployee } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RequisitionActions } from "@/components/stock/RequisitionActions";
import { canDecideRequisition, canViewRequisition, loadRequisition, REQUISITION_STATUS_LABEL } from "@/lib/stock-requisition";
import { formatThaiDate, bkkTimeHHMM } from "@/lib/format-th";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const STATUS_STYLE = {
  pending: "bg-amber-100 text-amber-700",
  approved: "bg-success/10 text-success",
  rejected: "bg-danger/10 text-danger",
  cancelled: "bg-muted text-muted-foreground",
} as const;

const when = (iso: string | null) => (iso ? `${formatThaiDate(iso)} ${bkkTimeHHMM(iso)} น.` : null);

/**
 * Approval page for one ใบเบิกวัสดุย่อย. Opened from the notification the dept
 * head gets; unlike /stock it is not limited to stock staff — the people on
 * the slip, its dept head and stock staff may open it (canViewRequisition).
 */
export default async function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");
  const { id } = await params;

  const d = await loadRequisition(id);
  if (!d) notFound();
  if (!(await canViewRequisition(me, d.slip))) redirect("/");

  const { slip } = d;
  const pending = slip.status === "pending";
  const canDecide = pending && canDecideRequisition(me, slip);
  const canCancel = pending && (me.id === slip.issuer_id || me.role === "admin");
  const canIssue = slip.status === "approved" && !slip.issued_at && me.id === slip.issuer_id;
  const short = d.lines.filter((l) => pending && l.onHand != null && l.qty > l.onHand);

  const timeline = [
    { label: "บันทึกใบเบิก", who: d.issuer?.full_name, at: when(slip.created_at) },
    slip.status === "approved" || slip.status === "rejected"
      ? {
          label: slip.status === "approved" ? (slip.auto_approved ? "อนุมัติอัตโนมัติ + ตัดสต๊อค" : "อนุมัติ + ตัดสต๊อค") : "ไม่อนุมัติ",
          who: d.approver?.full_name,
          at: when(slip.approved_at),
        }
      : null,
    slip.issued_at ? { label: "จ่ายของแล้ว", who: d.issuer?.full_name, at: when(slip.issued_at) } : null,
  ].filter((x): x is { label: string; who: string | undefined; at: string | null } => !!x);

  return (
    <div className="flex flex-col gap-4 pb-8">
      <PageHeader title={`ใบเบิกวัสดุ ${slip.doc_no}`} description={d.deptName ? `ฝ่าย${d.deptName}` : undefined} />
      <div className="flex flex-col gap-4 px-4 md:px-6">
        <Link href="/stock/requisition" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4" /> ใบเบิกวัสดุ
        </Link>

        <div className="rounded-2xl border border-border bg-white p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[slip.status])}>{REQUISITION_STATUS_LABEL[slip.status]}</span>
            <span className="text-xs text-muted-foreground">วันที่เบิก {formatThaiDate(`${slip.requisition_date}T12:00:00+07:00`)}</span>
          </div>
          <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">ผู้เบิก</dt><dd className="text-right text-foreground">{d.requester?.full_name ?? "—"}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">ตำแหน่ง</dt><dd className="text-right text-foreground">{d.requester?.position ?? "—"}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">เพื่อใช้ในงาน</dt><dd className="text-right text-foreground">{[slip.job_code, slip.project].filter(Boolean).join(" ") || "—"}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">ผู้จ่ายวัสดุ</dt><dd className="text-right text-foreground">{d.issuer?.full_name ?? "—"}</dd></div>
            {pending && d.head && (
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">รออนุมัติโดย</dt><dd className="text-right text-foreground">{d.head.full_name}</dd></div>
            )}
          </dl>
          {slip.note && <p className="mt-2 text-sm text-muted-foreground">หมายเหตุ: {slip.note}</p>}
          {slip.decision_note && (
            <p className={cn("mt-2 rounded-lg px-3 py-2 text-sm", slip.status === "rejected" ? "bg-danger/10 text-danger" : "bg-surface text-muted-foreground")}>
              {slip.status === "rejected" ? "เหตุผลที่ไม่อนุมัติ: " : "หมายเหตุการอนุมัติ: "}{slip.decision_note}
            </p>
          )}
        </div>

        <div className="overflow-hidden rounded-2xl border border-border bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-surface text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">รายการ</th>
                <th className="px-3 py-2 text-right font-medium">จำนวน</th>
                {pending && <th className="px-3 py-2 text-right font-medium">คงเหลือ</th>}
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.no} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 text-foreground">
                    {l.name}
                    {l.note && <span className="block text-xs text-muted-foreground">{l.note}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right text-foreground">{l.qty.toLocaleString("th-TH")} {l.unit}</td>
                  {pending && (
                    <td className={cn("whitespace-nowrap px-3 py-2 text-right", l.onHand != null && l.qty > l.onHand ? "text-danger" : "text-muted-foreground")}>
                      {l.onHand?.toLocaleString("th-TH") ?? "—"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {short.length > 0 && (
          <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">
            สต๊อคตอนนี้ไม่พอสำหรับ {short.map((l) => l.name).join(", ")} — อนุมัติไม่ได้จนกว่าจะมีของเข้า
          </p>
        )}

        <ol className="flex flex-col gap-1.5 text-sm">
          {timeline.map((t, i) => (
            <li key={i} className="flex flex-wrap gap-x-2 text-muted-foreground">
              <span className="text-foreground">{t.label}</span>
              {t.who && <span>โดย {t.who}</span>}
              {t.at && <span>· {t.at}</span>}
            </li>
          ))}
        </ol>

        <RequisitionActions id={slip.id} canDecide={canDecide} canCancel={canCancel} canIssue={canIssue} hasSignature={!!me.signature_url} />
      </div>
    </div>
  );
}
