import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { listAttachments } from "@/lib/attachments";
import { isRuleOpen, publishedDocs, recordRules, ruleForDoc } from "@/lib/iso-records";
import { isAdmin } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { RecordsClient, type FormItem, type RecordRow } from "@/components/records/RecordsClient";

export const dynamic = "force-dynamic";

const pmFromCode = (code: string) => `PM-${code.split("-").slice(1, 3).join("-")}`;

export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");
  const { tab } = await searchParams;

  const supabase = await createClient();
  const admin = createAdminClient();

  const [published, { data: docs }, { data: files }, { data: records }, { data: people }, { data: depts }, { data: dcc }] = await Promise.all([
    publishedDocs(),
    // The caller's session: restricted documents only show to people allowed to read them.
    supabase.from("qms_documents").select("id, doc_code, title, doc_type, doc_type_code").eq("status", "active").order("doc_code"),
    supabase.from("qms_document_files").select("id, document_id, label, file_name, sort_order").order("sort_order"),
    supabase.from("qms_records").select("*").order("created_at", { ascending: false }).limit(1000),
    admin.from("employees").select("id, full_name"),
    admin.from("departments").select("id, name"),
    supabase.from("qms_document_controllers").select("employee_id").eq("employee_id", me.id).maybeSingle(),
  ]);

  const rules = await recordRules();
  const ruleOf = ruleForDoc(rules);
  const pmTitle = new Map((docs ?? []).filter((d) => d.doc_type_code === "PM").map((d) => [d.doc_code, d.title]));

  const forms: FormItem[] = [];
  for (const d of docs ?? []) {
    const rule = ruleOf(d.doc_code);
    const isForm = (d.doc_type_code ?? (d.doc_type === "form" ? "FM" : null)) === "FM";
    if (!isForm && !rule) continue;
    const editable = (files ?? []).filter((f) => f.document_id === d.id);
    const downloads = editable.length
      ? editable.map((f) => ({ href: `/api/qms/files/${f.id}`, label: `${/\.xlsx?$/i.test(f.file_name) ? "Excel" : "Word"}${f.label ? ` · ${f.label}` : ""}` }))
      : [{ href: `/api/qms/docs/${d.id}/file?download=1`, label: "PDF" }];
    forms.push({
      id: d.id,
      code: d.doc_code,
      title: d.title,
      pm: rule?.pmCode ?? pmFromCode(d.doc_code),
      ruleKey: rule && isRuleOpen(rule, published) ? rule.key : null,
      systemHref: rule?.method === "system" ? rule.systemHref : null,
      unset: !rule,
      downloads,
    });
  }
  // Records a PM asks for that have no form (reports, minutes, contracts …).
  for (const r of rules) {
    if (r.formCode || !isRuleOpen(r, published)) continue;
    forms.push({ id: r.key, code: null, title: r.title, pm: r.pmCode, ruleKey: r.key, systemHref: null, unset: false, downloads: [] });
  }
  // Coded forms first, then the records that have no form.
  forms.sort((a, b) => a.pm.localeCompare(b.pm) || Number(!a.code) - Number(!b.code) || (a.code ?? "").localeCompare(b.code ?? "") || a.title.localeCompare(b.title, "th"));

  const attachments = await listAttachments(["record"], (records ?? []).map((r) => r.id));
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const deptById = new Map((depts ?? []).map((d) => [d.id, d.name]));
  const isDcc = isAdmin(me.role) || !!dcc;
  // What the DCC still has to do: forms with nowhere to file, or without the Word/Excel of this revision.
  const withFile = new Set((files ?? []).map((f) => f.document_id));
  const pending = (docs ?? []).filter((d) => {
    if ((d.doc_type_code ?? (d.doc_type === "form" ? "FM" : null)) !== "FM") return false;
    const rule = ruleOf(d.doc_code);
    return rule?.method !== "system" && (!rule || !withFile.has(d.id));
  }).length;

  const rows: RecordRow[] = (records ?? []).map((r) => ({
    id: r.id,
    code: r.form_code,
    title: r.title,
    subject: r.subject,
    refNo: r.ref_no,
    note: r.note,
    docDate: r.doc_date,
    submitter: nameById.get(r.submitted_by) ?? "—",
    department: r.department_id ? (deptById.get(r.department_id) ?? "—") : "—",
    folderPath: r.folder_path,
    confidential: r.confidential,
    retentionText: r.retention_text,
    retentionDue: r.retention_due,
    status: r.status,
    cancelReason: r.cancel_reason,
    createdAt: r.created_at,
    mine: r.submitted_by === me.id,
    canCancel: r.status === "active" && (r.submitted_by === me.id || isDcc),
    files: attachments.get(r.id) ?? [],
  }));

  return (
    <div>
      <PageHeader title="แบบฟอร์มและบันทึก" description="ดาวน์โหลดแบบฟอร์ม ส่งฟอร์มที่กรอกแล้ว และดูทะเบียนบันทึก ISO" />
      <div className="px-4 pb-8 md:px-6">
        {isDcc && (
          <Link
            href="/records/rules"
            className={`mb-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm sm:max-w-md ${pending ? "border-warning/40 bg-warning/10" : "border-border bg-card"}`}
          >
            <span>{pending ? `มีแบบฟอร์มรอ DCC จัดการ ${pending} ใบ` : "ตั้งที่เก็บฟอร์ม"}</span>
            <span className="text-primary">เปิด →</span>
          </Link>
        )}
        <RecordsClient forms={forms} pmTitles={Object.fromEntries(pmTitle)} records={rows} initialTab={tab === "register" ? "register" : "forms"} />
      </div>
    </div>
  );
}
