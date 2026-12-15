import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { REQUISITION_STATUS_LABEL, canUseStock, type RequisitionStatus } from "@/lib/stock-requisition";
import { formatThaiDate } from "@/lib/format-th";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const STATUS_STYLE: Record<RequisitionStatus, string> = {
  pending: "bg-amber-100 text-amber-700",
  approved: "bg-success/10 text-success",
  rejected: "bg-danger/10 text-danger",
  cancelled: "bg-muted text-muted-foreground",
};

/** ใบเบิกวัสดุ the viewer can see: for a dept head, their department's slips (pending first). */
export default async function RequisitionListPage() {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");

  const admin = createAdminClient();
  const stockStaff = await canUseStock(me);
  const all = ["admin", "hr", "exec"].includes(me.role) || stockStaff;

  let q = admin
    .from("stock_requisitions")
    .select("id, doc_no, requisition_date, status, requester_id, department_id, issuer_id, job_code, project, issued_at")
    .order("created_at", { ascending: false })
    .limit(60);
  if (!all) {
    const mine = [`requester_id.eq.${me.id}`, `issuer_id.eq.${me.id}`];
    if (me.role === "dept_head" && me.department_id) mine.push(`department_id.eq.${me.department_id}`);
    q = q.or(mine.join(","));
  }
  const { data: slips } = await q;
  const ids = [...new Set((slips ?? []).map((s) => s.requester_id))];
  const { data: people } = ids.length ? await admin.from("employees").select("id, full_name").in("id", ids) : { data: [] };
  const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name]));

  const toDecide = (slips ?? []).filter(
    (s) => s.status === "pending" && (me.role === "admin" || (me.role === "dept_head" && s.department_id === me.department_id && s.requester_id !== me.id))
  );
  const rest = (slips ?? []).filter((s) => !toDecide.includes(s));

  const Row = ({ s }: { s: NonNullable<typeof slips>[number] }) => (
    <li>
      <Link href={`/stock/requisition/${s.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">{s.doc_no}</span>
            <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", STATUS_STYLE[s.status as RequisitionStatus])}>
              {REQUISITION_STATUS_LABEL[s.status as RequisitionStatus]}
            </span>
            {s.status === "approved" && !s.issued_at && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">รอจ่ายของ</span>}
          </div>
          <p className="truncate text-sm font-medium text-foreground">{nameOf.get(s.requester_id) ?? "—"}</p>
          <p className="truncate text-xs text-muted-foreground">
            {formatThaiDate(`${s.requisition_date}T12:00:00+07:00`)}
            {s.job_code || s.project ? ` · ${[s.job_code, s.project].filter(Boolean).join(" ")}` : ""}
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40" />
      </Link>
    </li>
  );

  return (
    <div className="flex flex-col gap-5 pb-8">
      <PageHeader title="ใบเบิกวัสดุ" description="หัวหน้าฝ่ายอนุมัติก่อนจ่ายของ — อนุมัติแล้วตัดสต๊อคทันที" />
      <div className="flex flex-col gap-5 px-4 md:px-6">
        {toDecide.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="px-1 text-xs font-medium text-muted-foreground">ถึงคิวคุณอนุมัติ {toDecide.length}</h3>
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
              {toDecide.map((s) => <Row key={s.id} s={s} />)}
            </ul>
          </section>
        )}
        <section className="flex flex-col gap-2">
          {toDecide.length > 0 && <h3 className="px-1 text-xs font-medium text-muted-foreground">ทั้งหมด</h3>}
          {rest.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{toDecide.length > 0 ? "ไม่มีใบเบิกอื่น" : "ยังไม่มีใบเบิกวัสดุ"}</p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
              {rest.map((s) => <Row key={s.id} s={s} />)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
