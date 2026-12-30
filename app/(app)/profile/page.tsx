import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { getSignedAvatarUrl } from "@/lib/storage";
import { roleLabelTh } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { SignatureSection } from "@/components/profile/SignatureSection";
import { LineContactCard } from "@/components/profile/LineContactCard";

export default async function ProfilePage() {
  const employee = await getCurrentEmployee();
  if (!employee) return null; // (app)/layout.tsx already redirects to /pending

  const supabase = await createClient();
  const [{ data: department }, avatarUrl, { data: contact }] = await Promise.all([
    employee.department_id
      ? supabase.from("departments").select("name").eq("id", employee.department_id).single()
      : Promise.resolve({ data: null }),
    getSignedAvatarUrl(employee.avatar_url),
    supabase.from("employees").select("line_contact").eq("id", employee.id).maybeSingle(),
  ]);

  return (
    <div>
      <PageHeader title="โปรไฟล์ของฉัน" />
      <div className="px-4 md:px-6">
        <div className="mb-4 grid grid-cols-2 gap-2">
          <Link href="/profile/access" className="rounded-xl border border-border bg-card px-3 py-3 text-center text-sm font-medium text-primary">
            สิทธิ์ของฉัน
          </Link>
          <Link href="/vault" className="rounded-xl border border-border bg-card px-3 py-3 text-center text-sm font-medium text-primary">
            ตู้เซฟ
          </Link>
        </div>
        <LineContactCard value={contact?.line_contact ?? null} />
        <ProfileForm
          employee={employee}
          avatarUrl={avatarUrl}
          departmentName={department?.name ?? "—"}
          roleLabel={roleLabelTh[employee.role]}
        />
        <div className="mt-4">
          <SignatureSection signatureUrl={employee.signature_url} />
        </div>
      </div>
    </div>
  );
}
