import { redirect } from "next/navigation";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { ISO_DRIVE_NAMES, RECORD_RULES, recordRules, ruleForDoc, ruleSettings } from "@/lib/iso-records";
import { LOCKED_SHAPES, pmFromCode, ruleLocationText, type RecordRule } from "@/lib/iso-records-shared";
import { isAdmin } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { RuleSettings, type RuleItem } from "@/components/records/RuleSettings";

export const dynamic = "force-dynamic";

export default async function RecordRulesPage() {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");
  const admin = createAdminClient();
  if (!isAdmin(me.role)) {
    const { data } = await admin.from("qms_document_controllers").select("employee_id").eq("employee_id", me.id).maybeSingle();
    if (!data) redirect("/records");
  }

  const [rules, settings, { data: docs }, { data: files }] = await Promise.all([
    recordRules(),
    ruleSettings(),
    admin.from("qms_documents").select("id, doc_code, title, doc_type, doc_type_code").eq("status", "active").order("doc_code"),
    admin.from("qms_document_files").select("document_id"),
  ]);
  const ruleOf = ruleForDoc(rules);
  const editable = new Set((files ?? []).map((f) => f.document_id));
  const webKeys = new Set(settings.map((r) => r.rule_key));
  const fileKeys = new Set(RECORD_RULES.map((r) => r.key));
  const pms = (docs ?? []).filter((d) => d.doc_type_code === "PM").map((d) => ({ code: d.doc_code, title: d.title }));
  const published = new Set(pms.map((p) => p.code));

  const about = (rule: RecordRule | undefined) => ({
    ruleKey: rule?.key ?? null,
    webSet: !!rule && webKeys.has(rule.key),
    inFile: !!rule && fileKeys.has(rule.key),
    locked: !!rule && LOCKED_SHAPES.includes(rule.shape),
    hidden: !!rule?.hidden,
    location: rule ? ruleLocationText(rule) : null,
    current: rule
      ? {
          byDepartment: rule.byDepartment,
          drive: rule.drive,
          folder: rule.folder,
          shape: rule.shape,
          confidential: rule.confidential,
          keep: (rule.retention.from === "doc_date" && rule.retention.months ? "doc_date" : rule.retention.from === "forever" ? "forever" : "manual") as "doc_date" | "forever" | "manual",
          months: rule.retention.months,
          keepText: rule.retention.text,
        }
      : null,
  });

  const forms: RuleItem[] = (docs ?? [])
    .filter((d) => (d.doc_type_code ?? (d.doc_type === "form" ? "FM" : null)) === "FM")
    .map((d) => {
      const rule = ruleOf(d.doc_code);
      // A variant borrowing the base form's rule has no setting of its own yet.
      const own = rule?.docCode === d.doc_code;
      return {
        ...about(rule),
        kind: "form" as const,
        ...(own ? {} : { webSet: false }),
        docCode: d.doc_code,
        pmCode: rule?.pmCode ?? pmFromCode(d.doc_code),
        title: d.title,
        system: rule?.method === "system",
        hasEditable: editable.has(d.id),
      };
    });

  // What a PM asks to keep that has no form (reports, minutes, contracts …).
  const records: RuleItem[] = rules
    .filter((r) => !r.formCode && r.method !== "system" && published.has(r.pmCode))
    .sort((a, b) => a.pmCode.localeCompare(b.pmCode) || a.title.localeCompare(b.title, "th"))
    .map((r) => ({ ...about(r), kind: "record" as const, docCode: null, pmCode: r.pmCode, title: r.title, system: false, hasEditable: true }));

  return (
    <div>
      <PageHeader
        title="ตั้งที่เก็บฟอร์ม"
        description="กำหนดโฟลเดอร์ อายุการเก็บ และกลุ่มระเบียบของแบบฟอร์มกับบันทึก — มีผลกับรายการที่ส่งหลังจากนี้"
        action={
          <Link href="/records" className="shrink-0 text-sm text-primary hover:underline">
            กลับ
          </Link>
        }
      />
      <div className="px-4 pb-8 md:px-6">
        <RuleSettings items={[...forms, ...records]} drives={ISO_DRIVE_NAMES} pms={pms} />
      </div>
    </div>
  );
}
