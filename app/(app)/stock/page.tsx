import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/shell/EmptyState";
import { Package } from "lucide-react";
import { StockClient, type StockItemRow, type StockTxRow, type RequisitionRow } from "@/components/stock/StockClient";

export const dynamic = "force-dynamic";

export default async function StockPage() {
  const employee = await getCurrentEmployee();
  if (!employee) return null;

  const supabase = await createClient();

  const STOCK_DEPT_NAMES = ["ฝึกอบรม", "วิจัยและพัฒนา", "ธุรการ"];
  let hasAccess = employee.role === "admin" || employee.role === "hr";
  if (!hasAccess && employee.department_id) {
    const { data: dept } = await supabase.from("departments").select("name").eq("id", employee.department_id).single();
    hasAccess = !!dept?.name && STOCK_DEPT_NAMES.includes(dept.name);
  }

  if (!hasAccess) {
    return (
      <div>
        <PageHeader title="จัดการสต๊อค" description="สำหรับฝ่ายฝึกอบรม วิจัยและพัฒนา และบัญชี (ธุรการ)" />
        <div className="px-4 md:px-6">
          <EmptyState icon={Package} title="ไม่มีสิทธิ์เข้าถึง" description="หน้านี้ใช้ได้เฉพาะฝ่ายฝึกอบรม วิจัยและพัฒนา บัญชี หรือแอดมิน/HR" />
        </div>
      </div>
    );
  }

  // RLS (fn_can_use_stock) scopes these the same way — the check above is
  // just so the empty state reads correctly rather than looking like "no
  // items yet" for someone who simply isn't allowed on this page.
  const [{ data: items }, { data: txRows }, { data: reqRows }, { data: jobRows }, { data: lineRows }] = await Promise.all([
    supabase.from("stock_items").select("id, name, unit, quantity_on_hand, category, spec, supplier, created_at").order("name"),
    supabase
      .from("stock_transactions")
      .select("id, item_id, employee_id, delta, remaining_after, note, kind, total_price, vendor, purchase_date, project, unit_price, ref_doc_no, accounting_ref, job_code, recipient_id, attachment_url, attachment_name, requisition_id, created_at")
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase
      .from("stock_requisitions")
      .select("id, doc_no, requisition_date, requester_id, job_code, project, status, issued_at, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("stock_jobs").select("id, job_code, name, is_active").order("job_code", { ascending: false }),
    supabase.from("stock_requisition_lines").select("requisition_id"),
  ]);

  // Everyone (active or not) for names in the history; active ones for the
  // "รับ/จ่ายให้" picker when withdrawing.
  const { data: people } = await supabase.from("employee_directory").select("id, full_name, status").order("full_name");
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const employeeOptions = (people ?? []).filter((p) => p.status === "active").map((p) => ({ id: p.id, full_name: p.full_name }));

  const docNoById = new Map((reqRows ?? []).map((r) => [r.id, r.doc_no]));
  // Slips from 0074 on keep their lines in stock_requisition_lines (also while
  // pending); older slips only have the deduct transactions they made.
  const lineCount = new Map<string, number>();
  for (const l of lineRows ?? []) lineCount.set(l.requisition_id, (lineCount.get(l.requisition_id) ?? 0) + 1);
  const txCount = new Map<string, number>();
  for (const t of txRows ?? []) if (t.requisition_id) txCount.set(t.requisition_id, (txCount.get(t.requisition_id) ?? 0) + 1);
  const requisitions: RequisitionRow[] = (reqRows ?? []).map((r) => ({
    id: r.id,
    doc_no: r.doc_no,
    requisition_date: r.requisition_date,
    requester_name: nameById.get(r.requester_id) ?? "—",
    job: [r.job_code, r.project].filter(Boolean).join(" · "),
    lines: lineCount.get(r.id) ?? txCount.get(r.id) ?? 0,
    status: r.status,
    issued: !!r.issued_at,
  }));

  const txByItem = new Map<string, StockTxRow[]>();
  for (const t of txRows ?? []) {
    const list = txByItem.get(t.item_id) ?? [];
    list.push({
      ...t,
      employee_name: nameById.get(t.employee_id) ?? "—",
      recipient_name: t.recipient_id ? nameById.get(t.recipient_id) ?? null : null,
      requisition_doc_no: t.requisition_id ? docNoById.get(t.requisition_id) ?? null : null,
    });
    txByItem.set(t.item_id, list);
  }

  const itemRows: StockItemRow[] = (items ?? []).map((i) => ({
    ...i,
    transactions: txByItem.get(i.id) ?? [],
  }));

  return (
    <div>
      <PageHeader title="จัดการสต๊อค" description="สำหรับฝ่ายฝึกอบรม วิจัยและพัฒนา และบัญชี (ธุรการ)" />
      <div className="px-4 md:px-6">
        <StockClient
          items={itemRows}
          currentEmployeeId={employee.id}
          currentEmployeeName={employee.full_name}
          employees={employeeOptions}
          requisitions={requisitions}
          jobs={jobRows ?? []}
          canDelete={employee.role === "admin"}
        />
      </div>
    </div>
  );
}
