import Link from "next/link";
import { ChevronRight, KeyRound, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { getSignedAvatarUrl } from "@/lib/storage";
import { roleLabelTh } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { SignatureSection } from "@/components/profile/SignatureSection";
import { LineContactRow } from "@/components/profile/LineContactRow";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ line?: string }> }) {
  const { line } = await searchParams;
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
        <ProfileForm
          employee={employee}
          avatarUrl={avatarUrl}
          departmentName={department?.name ?? "—"}
          roleLabel={roleLabelTh[employee.role]}
        />
        <div className="mt-4">
          <SignatureSection signatureUrl={employee.signature_url} />
        </div>
        <div id="line" className="mb-6 mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          <LineContactRow value={contact?.line_contact ?? null} defaultOpen={line === "1"} />
          <Link href="/profile/access" className="flex items-center gap-2 px-4 py-3 text-sm text-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="flex-1">สิทธิ์ของฉัน</span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
          <Link href="/vault" className="flex items-center gap-2 px-4 py-3 text-sm text-foreground">
            <KeyRound className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="flex-1">ตู้เซฟ</span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
        </div>
      </div>
    </div>
  );
}
