import { redirect } from "next/navigation";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { ISO_DRIVE_NAMES, RECORD_RULES, recordRules, ruleForDoc, ruleSettings } from "@/lib/iso-records";
import { LOCKED_SHAPES, ruleLocationText } from "@/lib/iso-records-shared";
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
  const webSet = new Set(settings.map((s) => s.doc_code));

  const items: RuleItem[] = (docs ?? [])
    .filter((d) => (d.doc_type_code ?? (d.doc_type === "form" ? "FM" : null)) === "FM")
    .map((d) => {
      const rule = ruleOf(d.doc_code);
      const fromFile = RECORD_RULES.find((r) => r.key === rule?.key);
      return {
        docCode: d.doc_code,
        title: d.title,
        system: rule?.method === "system",
        hasEditable: editable.has(d.id),
        webSet: webSet.has(d.doc_code),
        inFile: !!fromFile,
        locked: !!rule && LOCKED_SHAPES.includes(rule.shape),
        location: rule ? ruleLocationText(rule) : null,
        current: rule
          ? {
              byDepartment: rule.byDepartment,
              drive: rule.drive,
              folder: rule.folder,
              shape: rule.shape,
              confidential: rule.confidential,
              keep: rule.retention.from === "doc_date" && rule.retention.months ? "doc_date" : rule.retention.from === "forever" ? "forever" : "manual",
              months: rule.retention.months,
              keepText: rule.retention.text,
            }
          : null,
      };
    });

  return (
    <div>
      <PageHeader
        title="ตั้งที่เก็บฟอร์ม"
        description="กำหนดโฟลเดอร์และอายุการเก็บของแบบฟอร์มที่กรอกแล้ว — มีผลกับรายการที่ส่งหลังจากนี้"
        action={
          <Link href="/records" className="shrink-0 text-sm text-primary hover:underline">
            กลับ
          </Link>
        }
      />
      <div className="px-4 pb-8 md:px-6">
        <RuleSettings items={items} drives={ISO_DRIVE_NAMES} />
      </div>
    </div>
  );
}
