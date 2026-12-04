import { createClient } from "@/lib/supabase/server";
import { MailingClient } from "@/components/training/MailingClient";
import type { MailingContact } from "@/lib/tms-contacts";

export const dynamic = "force-dynamic";

export default async function MailingPage() {
  const supabase = await createClient(); // RLS: can_use_tms()
  const { data } = await supabase
    .from("tms_mailing_contacts")
    .select("id, category, recipient, organization, division, address, province, postal_code, phone, email, note")
    .order("organization");

  return <MailingClient contacts={(data ?? []) as MailingContact[]} />;
}
