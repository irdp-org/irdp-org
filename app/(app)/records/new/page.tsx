import Link from "next/link";
import { redirect } from "next/navigation";
import { FileUp } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { findRule, isRuleOpen, publishedDocs } from "@/lib/iso-records";
import { DEPARTMENT_DRIVES } from "@/lib/iso-records-shared";
import { bkkDateKey } from "@/lib/format-th";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/shell/EmptyState";
import { SubmitRecordForm } from "@/components/records/SubmitRecordForm";

export const dynamic = "force-dynamic";

export default async function NewRecordPage({ searchParams }: { searchParams: Promise<{ rule?: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");
  const { rule: key } = await searchParams;
  const rule = key ? await findRule(key) : null;
  const published = await publishedDocs();

  if (!rule || !isRuleOpen(rule, published)) {
    return (
      <div className="px-4 py-5 md:px-6">
        <EmptyState icon={FileUp} title="ฟอร์มนี้ส่งเข้าทะเบียนไม่ได้" description="ยังไม่ประกาศใช้ หรือเป็นรายการที่เมนูอื่นในระบบทำอยู่แล้ว" />
        <p className="mt-3 text-center">
          <Link href="/records" className="text-sm text-primary hover:underline">
            กลับไปหน้าแบบฟอร์ม
          </Link>
        </p>
      </div>
    );
  }

  const admin = createAdminClient();
  const supabase = await createClient();
  const form = rule.docCode ? published.get(rule.docCode) : undefined;
  const [{ data: departments }, { data: employees }, { data: files }] = await Promise.all([
    admin.from("departments").select("id, name").order("name"),
    rule.shape === "employee"
      ? admin.from("employees").select("id, full_name, employee_code").eq("status", "active").order("full_name")
      : Promise.resolve({ data: [] }),
    form ? supabase.from("qms_document_files").select("id, file_name").eq("document_id", form.id).order("sort_order") : Promise.resolve({ data: [] }),
  ]);

  return (
    <div>
      <PageHeader title="ส่งฟอร์มที่กรอกแล้ว" description={`${rule.formCode ? `${rule.formCode} ` : ""}${rule.title}`} />
      <div className="px-4 pb-8 md:px-6">
        <SubmitRecordForm
          rule={rule}
          today={bkkDateKey(new Date())}
          myId={me.id}
          myDepartmentId={me.department_id}
          departments={(departments ?? []).filter((d) => DEPARTMENT_DRIVES[d.name])}
          employees={employees ?? []}
          blankForms={(files ?? []).map((f) => ({ href: `/api/qms/files/${f.id}`, name: f.file_name }))}
        />
      </div>
    </div>
  );
}
