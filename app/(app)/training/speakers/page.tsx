import { createClient } from "@/lib/supabase/server";
import { SpeakersClient } from "@/components/training/SpeakersClient";
import type { Speaker } from "@/lib/tms-contacts";

export const dynamic = "force-dynamic";

// Access: training/layout.tsx already limits TMS to admin + ฝึกอบรม/วิจัยฯ,
// and RLS (can_use_tms) enforces the same on the rows themselves.
export default async function SpeakersPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("tms_speakers")
    .select("id, prefix, first_name, last_name, title, organization, topics, phone, email, line_id, secretary_name, secretary_phone, secretary_email, note")
    .order("first_name");

  return <SpeakersClient speakers={(data ?? []) as Speaker[]} />;
}
