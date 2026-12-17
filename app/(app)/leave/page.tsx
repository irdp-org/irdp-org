import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { getSignedUrl } from "@/lib/storage";
import { PageHeader } from "@/components/shell/PageHeader";
import { LeaveRequestsClient, type OwnLeaveRequest } from "@/components/leave/LeaveRequestsClient";
import { ApprovalList, type ApprovalQueueRow } from "@/components/leave/ApprovalList";
import { RequestTabs } from "@/components/shared/RequestTabs";
import { loadMyActions, loadApprovalTrail, chunk } from "@/lib/my-approval-actions";
import { bkkDateKey } from "@/lib/format-th";

const CAN_SEE_APPROVALS = ["dept_head", "hr", "admin", "exec"];

export default async function LeavePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const employee = await getCurrentEmployee();
  if (!employee) return null; // (app)/layout.tsx already redirects to /pending

  const supabase = await createClient();
  const { data: requests } = await supabase
    .from("leave_requests")
    .select("id, leave_code, start_at, end_at, hours, status, reason, cert_url")
    .eq("employee_id", employee.id)
    .order("start_at", { ascending: false });

  const returnedIds = (requests ?? []).filter((r) => r.status === "returned").map((r) => r.id);
  const { data: returnNotes } = returnedIds.length
    ? await supabase
        .from("approvals")
        .select("entity_id, note, created_at")
        .eq("entity", "leave_requests")
        .eq("action", "return")
        .in("entity_id", returnedIds)
        .order("created_at", { ascending: false })
    : { data: [] };
  // Latest note per request — results are already ordered desc, so the
  // first one seen per entity_id wins.
  const latestReturnNoteById = new Map<string, string | null>();
  for (const n of returnNotes ?? []) {
    if (!latestReturnNoteById.has(n.entity_id)) latestReturnNoteById.set(n.entity_id, n.note);
  }

  const certSignedUrls = await Promise.all(
    (requests ?? []).map((r) => getSignedUrl("leave-certs", r.cert_url))
  );

  const ownRequests: OwnLeaveRequest[] = (requests ?? []).map((r, i) => ({
    ...r,
    cert_url: certSignedUrls[i],
    returnNote: latestReturnNoteById.get(r.id) ?? null,
  }));

  const currentYear = new Date().getFullYear();
  const { data: balances } = await supabase
    .from("leave_balance_view")
    .select("leave_code, entitled_hours, carried_hours, used_hours, available_hours")
    .eq("employee_id", employee.id)
    .eq("year", currentYear);

  const showApprovals = CAN_SEE_APPROVALS.includes(employee.role);
  let approvalRows: ApprovalQueueRow[] = [];
  let departments: { id: string; name: string }[] = [];

  if (showApprovals) {
    const { data: depts } = await supabase.from("departments").select("id, name").order("name");
    departments = depts ?? [];

    // RLS scopes: dept_head -> own department, hr/admin/exec -> everyone.
    // Limit 500 to avoid missing records in orgs with many requests.
    const QUEUE_COLS = "id, employee_id, leave_code, start_at, end_at, hours, status, reason, exported_at, created_at, cert_url";
    const { data: queue } = await supabase
      .from("leave_requests")
      .select(QUEUE_COLS)
      .order("created_at", { ascending: false })
      .limit(500);

    // What this person already approved/rejected/returned, so the list can
    // show "you approved on <date>". Older requests that fell outside the
    // 500 most recent are pulled in too, otherwise their history would vanish.
    const myActions = await loadMyActions(supabase, "leave_requests", employee.id);
    const requestRows = queue ?? [];
    const haveIds = new Set(requestRows.map((r) => r.id));
    const missingIds = [...myActions.keys()].filter((id) => !haveIds.has(id)).slice(0, 300);
    for (const ids of chunk(missingIds, 100)) {
      const { data: extra } = await supabase.from("leave_requests").select(QUEUE_COLS).in("id", ids);
      requestRows.push(...(extra ?? []));
    }
    const approvedIds = requestRows.filter((r) => r.status === "approved").map((r) => r.id);

    const { data: acks } = approvedIds.length
      ? await supabase
          .from("approvals")
          .select("entity_id, actor_id, created_at")
          .eq("entity", "leave_requests")
          .eq("action", "acknowledge")
          .in("entity_id", approvedIds)
      : { data: [] };

    // Full who-did-what trail + signed attachment URLs for the detail dialog.
    const [trailById, certUrls] = await Promise.all([
      loadApprovalTrail(supabase, "leave_requests", requestRows.map((r) => r.id)),
      Promise.all(requestRows.map((r) => getSignedUrl("leave-certs", r.cert_url))),
    ]);
    const certUrlById = new Map(requestRows.map((r, i) => [r.id, certUrls[i]]));

    // Balance each *pending* request would draw from (before it is deducted — only
    // approved leave counts as used), so the approver sees "คงเหลือ x วัน" on the card.
    // RLS lets a department head read their own people's balances.
    const pendingRows = requestRows.filter((r) => r.status === "submitted");
    const balanceKey = (empId: string, year: string, code: string) => `${empId}:${year}:${code}`;
    const { data: pendingBalances } = pendingRows.length
      ? await supabase
          .from("leave_balance_view")
          .select("employee_id, year, leave_code, available_hours")
          .in("employee_id", [...new Set(pendingRows.map((r) => r.employee_id))])
          .in("year", [...new Set(pendingRows.map((r) => Number(bkkDateKey(r.start_at).slice(0, 4))))])
      : { data: [] };
    const availableByKey = new Map(
      (pendingBalances ?? []).map((b) => [balanceKey(b.employee_id, String(b.year), b.leave_code), b.available_hours])
    );

    const employeeIds = Array.from(
      new Set([
        ...requestRows.map((r) => r.employee_id),
        ...(acks ?? []).map((a) => a.actor_id),
        ...[...trailById.values()].flat().map((t) => t.actor_id),
      ])
    );
    const { data: people } = employeeIds.length
      ? await supabase
          .from("employee_directory")
          .select("id, full_name, department_id")
          .in("id", employeeIds)
      : { data: [] };
    const peopleById = new Map((people ?? []).map((p) => [p.id, p]));

    approvalRows = requestRows.map((r) => ({
      id: r.id,
      leave_code: r.leave_code,
      start_at: r.start_at,
      end_at: r.end_at,
      hours: r.hours,
      status: r.status,
      reason: r.reason,
      exported_at: r.exported_at,
      created_at: r.created_at,
      cert_url: certUrlById.get(r.id) ?? null,
      balanceHours:
        r.status === "submitted"
          ? (availableByKey.get(balanceKey(r.employee_id, bkkDateKey(r.start_at).slice(0, 4), r.leave_code)) ?? null)
          : null,
      trail: (trailById.get(r.id) ?? []).map((t) => ({
        actor_name: peopleById.get(t.actor_id)?.full_name ?? "—",
        action: t.action,
        note: t.note,
        created_at: t.created_at,
      })),
      myAction: myActions.get(r.id) ?? null,
      employee: {
        id: r.employee_id,
        full_name: peopleById.get(r.employee_id)?.full_name ?? "—",
        department_id: peopleById.get(r.employee_id)?.department_id ?? null,
      },
      acknowledgements: (acks ?? [])
        .filter((a) => a.entity_id === r.id)
        .map((a) => ({
          actor_id: a.actor_id,
          actor_name: peopleById.get(a.actor_id)?.full_name ?? "—",
          created_at: a.created_at,
        })),
    }));
  }

  const { tab } = await searchParams;
  const defaultTab = tab === "approvals" && showApprovals ? "approvals" : "mine";

  return (
    <div>
      <PageHeader title="ลา" description="ลาป่วย ลากิจ ลาพักร้อน" />
      <div className="px-4 md:px-6">
        <RequestTabs
          defaultTab={defaultTab}
          mine={<LeaveRequestsClient requests={ownRequests} balances={balances ?? []} year={currentYear} />}
          approvals={
            showApprovals ? (
              <ApprovalList rows={approvalRows} role={employee.role} currentEmployeeId={employee.id} departments={departments} />
            ) : null
          }
        />
      </div>
    </div>
  );
}
