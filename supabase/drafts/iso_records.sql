-- =============================================================================
-- DRAFT — คลังบันทึก ISO (ISO records archive). NOT a migration, NOT run anywhere.
-- Turn into supabase/migrations/00xx_iso_records.sql only after the user confirms
-- docs/iso-records-plan.md. Data: data/iso-records/record-rules.v1.json (226 rules).
--
-- Lifecycle the design must survive (user, 22 ธ.ค. 2569: "เผื่อทุกฉบับประกาศใช้ + แก้ไข + ยกเลิก"):
--   • PM / form not yet published  → its rule already exists; the upload button stays off
--     until the form's qms_documents row is 'active' (nothing to import later).
--   • Form revised (rev 00 → 01)   → same rule_key / form_code; new records point at the new
--     qms_documents row (form_document_id), old records keep pointing at the version they used.
--   • PM revision changes where/how long a record is kept → close the old rule (valid_to) and
--     insert a new one; records keep the rule (and retention_due) they were filed under.
--   • Form cancelled (status obsolete) → no new uploads; existing records stay until retention_due,
--     then go through "99 รอทำลาย" + บันทึกการทำลาย (FM-DCC-01-07).
--   • Form renumbered / merged      → replaced_by links the old rule to the new one.
-- =============================================================================

-- Template drive name → real Shared Drive id (set once by DCC/IT after the 12 drives exist).
create table if not exists qms_drive_roots (
  drive_name   text primary key,                -- exactly as in the template, e.g. 'IRDP 12 ตรวจติดตามและ CAR (จำกัด)'
  drive_id     text not null,                   -- Shared Drive id (works as a parent folder id)
  restricted   boolean not null default false,
  updated_at   timestamptz not null default now()
);

create table if not exists qms_record_rules (
  id                   uuid primary key default gen_random_uuid(),
  rule_key             text not null,           -- form code, or PM code + #NN for records without a form
  form_code            text,                    -- = qms_documents.doc_code of the blank form (every version)
  pm_code              text not null,
  title                text not null,
  method               text not null check (method in ('upload', 'register', 'system')),
  system_module        text,                    -- method = system: which module holds the record
  drive_name           text not null,           -- template drive, or '@requester_department' / '@owner_department'
  folder_path          text[] not null default '{}',
  group_by             text not null default 'year'
                       check (group_by in ('year', 'continuous', 'car', 'audit_round', 'review_round', 'project')),
  confidential         boolean not null default false,
  retention_text       text not null,           -- wording of the PM, kept verbatim
  retention_months     int,
  retention_from       text not null check (retention_from in ('doc_date', 'event', 'forever', 'manual')),
  retention_event      text,                    -- e.g. 'ปิด CAR', 'ปิดโครงการ'
  destruction_method   text,
  destruction_approver text,
  personal_data        text,                    -- AI first pass — DPO confirms
  numbering            jsonb not null default '{"kind":"free"}',
                       -- {kind: auto|round|project_id|system|free, pattern, counter, reset, source}
                       -- e.g. FM-QMS-09-01 {"kind":"auto","pattern":"CAR-{ปปปป}-{ลลล}","counter":"CAR","reset":"year_be"}
  valid_from           date not null default current_date,
  valid_to             date,                    -- set when the form is cancelled or the rule is replaced
  replaced_by          uuid references qms_record_rules(id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
-- One live rule per key; closed rules stay as history for the records filed under them.
create unique index if not exists uq_qms_record_rules_live on qms_record_rules (rule_key) where valid_to is null;
create index if not exists idx_qms_record_rules_form on qms_record_rules (form_code);

create table if not exists qms_records (
  id               uuid primary key default gen_random_uuid(),
  rule_id          uuid not null references qms_record_rules(id),
  form_document_id uuid references qms_documents(id),  -- exact form version (rev) the record was made on
  doc_date         date not null,                       -- date on the document, not the upload date
  subject          text not null,
  ref_no           text,                                -- CAR-2570-001, PO, project code …
  department_id    uuid references departments(id),     -- owner of the record (drives @department rules)
  submitted_by     uuid not null references employees(id),
  drive_folder_id  text not null,
  confidential     boolean not null,
  event_date       date,                                -- for retention_from = 'event' (filled when the event happens)
  retention_due    date,                                -- doc_date/event_date + months; null = forever/manual/waiting
  status           text not null default 'active'
                   check (status in ('active', 'replaced', 'pending_destruction', 'destroyed')),
  replaced_by      uuid references qms_records(id),     -- a corrected re-upload (keeps the wrong one as history)
  created_at       timestamptz not null default now()
);
create index if not exists idx_qms_records_rule on qms_records (rule_id, doc_date desc);
create index if not exists idx_qms_records_submitter on qms_records (submitted_by, created_at desc);
create index if not exists idx_qms_records_due on qms_records (retention_due) where status = 'active';

create table if not exists qms_record_files (
  id             uuid primary key default gen_random_uuid(),
  record_id      uuid not null references qms_records(id) on delete cascade,
  google_file_id text not null,
  file_name      text not null,                         -- ปปปป-ดด-วว_รหัส_เรื่อง[_เลขที่].ext (template rule A)
  mime_type      text,
  size_bytes     bigint,
  sort_order     int not null default 0
);

-- Running numbers the system issues itself (numbering.kind = auto | round), per Buddhist year.
-- Same idea as fn_next_docnum_seq for ออกเลขเอกสาร: one row per counter+year, bumped atomically,
-- so two people filing a CAR at the same moment can never get the same number.
create table if not exists qms_record_counters (
  counter  text not null,          -- 'CAR', 'AUDIT_ROUND', 'REVIEW_ROUND' …
  year_be  int  not null,
  last_seq int  not null default 0,
  primary key (counter, year_be)
);
alter table qms_record_counters enable row level security;  -- no policies: service role only

create or replace function fn_next_record_seq(p_counter text, p_year_be int) returns int
language sql security definer set search_path = public as $$
  insert into qms_record_counters (counter, year_be, last_seq) values (p_counter, p_year_be, 1)
  on conflict (counter, year_be) do update set last_seq = qms_record_counters.last_seq + 1
  returning last_seq;
$$;
revoke all on function fn_next_record_seq(text, int) from public, anon, authenticated;

-- A rule accepts uploads only while its form (or, without a form, its PM) is published.
create or replace view qms_record_rules_open as
select r.*,
       d.id      as current_form_document_id,
       d.version as current_form_version
from qms_record_rules r
left join qms_documents d
  on d.status = 'active'
 and d.doc_code = coalesce(r.form_code, r.pm_code)
where r.valid_to is null
  and r.method <> 'system'
  and d.id is not null;

-- RLS (decided: staff see their own; DCC/QMR/admin see all; dept heads = open question).
alter table qms_record_rules enable row level security;
alter table qms_records      enable row level security;
alter table qms_record_files enable row level security;
alter table qms_drive_roots  enable row level security;

create policy qms_record_rules_select on qms_record_rules for select to authenticated using (true);
create policy qms_records_select on qms_records for select to authenticated using (
  submitted_by = current_employee_id()
  or is_admin() or is_dcc() or is_qmr()
  -- decided 22 ธ.ค. 2569: a department head sees their department's records, except restricted ones
  or (not confidential and exists (
        select 1 from employees e
        where e.id = current_employee_id() and e.role = 'dept_head' and e.department_id = qms_records.department_id))
);
create policy qms_record_files_select on qms_record_files for select to authenticated using (
  exists (select 1 from qms_records r where r.id = record_id)   -- inherits qms_records visibility
);
create policy qms_drive_roots_select on qms_drive_roots for select to authenticated using (is_admin() or is_dcc());
-- No insert/update/delete policies: every write goes through server actions with the service role
-- (they name the file, pick the folder, compute retention_due) — same pattern as the booking approval.
