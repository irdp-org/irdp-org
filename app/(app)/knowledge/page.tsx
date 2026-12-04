import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdmin } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { KnowledgeClient } from "@/components/knowledge/KnowledgeClient";
import type { KbArticle, KbPrefill } from "@/lib/knowledge";
import type { KbImage } from "@/lib/database.types";

export const dynamic = "force-dynamic";

export default async function KnowledgePage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; fromTask?: string }>;
}) {
  const me = await getCurrentEmployee();
  if (!me) return null;
  const { new: openNew, fromTask } = await searchParams;

  const supabase = await createClient();
  const [{ data: articles }, { data: team }] = await Promise.all([
    supabase
      .from("kb_articles")
      .select("id, title, category, tags, problem, solution, images, author_id, source_task_id, view_count, updated_at")
      .order("updated_at", { ascending: false }),
    supabase.from("it_team").select("employee_id"),
  ]);
  const canWrite = isAdmin(me.role) || (team ?? []).some((m) => m.employee_id === me.id);

  const authorIds = [...new Set((articles ?? []).map((a) => a.author_id).filter((x): x is string => !!x))];
  const { data: authors } = authorIds.length
    ? await supabase.from("employee_directory").select("id, full_name").in("id", authorIds)
    : { data: [] };
  const authorName = new Map((authors ?? []).map((a) => [a.id, a.full_name]));

  const rows: KbArticle[] = (articles ?? []).map((a) => ({
    id: a.id,
    title: a.title,
    category: a.category,
    tags: a.tags ?? [],
    problem: a.problem,
    solution: a.solution,
    images: (a.images ?? []) as KbImage[],
    author_name: a.author_id ? authorName.get(a.author_id) ?? null : null,
    source_task_id: a.source_task_id,
    view_count: a.view_count,
    updated_at: a.updated_at,
  }));

  // "บันทึกเป็นความรู้" from a finished IT request: prefill the editor.
  let prefill: KbPrefill | null = null;
  if (canWrite && openNew && fromTask) {
    const { data: t } = await supabase
      .from("tasks")
      .select("id, title, detail, it_category, location, result_note")
      .eq("id", fromTask)
      .eq("kind", "it_request")
      .maybeSingle();
    if (t) {
      prefill = {
        title: t.title,
        category: "it",
        problem: [t.detail, t.location ? `สถานที่/เครื่อง: ${t.location}` : ""].filter(Boolean).join("\n"),
        solution: t.result_note ?? "",
        tags: t.it_category ? [t.it_category] : [],
        source_task_id: t.id,
      };
    }
  }

  return (
    <div>
      <PageHeader title="คลังความรู้" description="ปัญหาที่เคยเจอและวิธีแก้ — ค้นหาก่อนแจ้งซ่อมได้" />
      <div className="px-4 md:px-6">
        <KnowledgeClient articles={rows} canWrite={canWrite} prefill={prefill} openNew={!!openNew && canWrite} />
      </div>
    </div>
  );
}
