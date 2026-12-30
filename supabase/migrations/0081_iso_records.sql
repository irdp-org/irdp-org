-- =============================================================================
-- IRDP — ทะเบียนบันทึก ISO (เมนู "แบบฟอร์มและบันทึก")
--
-- ตกลงกับผู้ใช้ 2569-12-22 / 2569-12-30 (docs/iso-records-plan.md):
--   • พนักงานส่งฟอร์มที่กรอกแล้วผ่านเว็บ → ระบบตั้งชื่อ วางโฟลเดอร์ในไดรฟ์ ISO ลงทะเบียน
--   • เห็นได้: ผู้ส่ง · DCC/QMR/admin เห็นทั้งหมด · หัวหน้าฝ่ายเห็นของฝ่าย (ยกเว้นบันทึกลับ)
--   • เขียนผ่าน server เท่านั้น (service role) · ส่งแล้วไม่ลบ ใช้ "ยกเลิก" แทน
--   • กติกาของแต่ละฟอร์ม (โฟลเดอร์ อายุเก็บ) อยู่ใน data/iso-records/record-rules.v1.json
--     แต่ละรายการเก็บสำเนาอายุเก็บ/โฟลเดอร์ ณ วันที่ส่งไว้ในแถวของตัวเอง
-- ไฟล์ของบันทึกใช้ตาราง file_attachments เดิม (module = 'record')
-- =============================================================================

create table if not exists qms_records (
  id               uuid primary key default gen_random_uuid(),
  rule_key         text not null,                 -- รหัสฟอร์ม หรือ PM#ลำดับ สำหรับบันทึกไม่มีฟอร์ม
  form_code        text,
  form_document_id uuid references qms_documents(id) on delete set null,  -- ฉบับฟอร์มที่ใช้
  title            text not null,
  doc_date         date not null,                 -- วันที่ในเอกสาร
  subject          text not null,
  ref_no           text,                          -- เช่น CAR-2570-001
  note             text,
  department_id    uuid references departments(id),
  submitted_by     uuid not null references employees(id),
  drive_folder_id  text not null,
  folder_path      text not null,                 -- ที่เก็บ แสดงในทะเบียน
  confidential     boolean not null default false,
  retention_text   text not null,
  retention_due    date,                          -- ว่าง = ตลอดไป หรือรอเหตุการณ์
  status           text not null default 'draft' check (status in ('draft', 'active', 'cancelled')),
  submitted_at     timestamptz,
  cancel_reason    text,
  cancelled_by     uuid references employees(id),
  cancelled_at     timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists idx_qms_records_submitter on qms_records (submitted_by, created_at desc);
create index if not exists idx_qms_records_rule on qms_records (rule_key, doc_date desc);

alter table qms_records enable row level security;
revoke all on qms_records from anon, authenticated;
grant select on qms_records to authenticated;

drop policy if exists qms_records_select on qms_records;
create policy qms_records_select on qms_records for select to authenticated using (
  submitted_by = current_employee_id()
  or is_dcc() or is_qmr()
  or (status <> 'draft' and not confidential and current_role_t() = 'dept_head' and department_id = current_dept())
);

-- เลขรันที่ระบบออกเอง (CAR-ปปปป-ลลล) แยกตามปี พ.ศ. — บวกแบบ atomic กันเลขซ้ำ
create table if not exists qms_record_counters (
  counter  text not null,
  year_be  int  not null,
  last_seq int  not null default 0,
  primary key (counter, year_be)
);
alter table qms_record_counters enable row level security;
revoke all on qms_record_counters from anon, authenticated;

create or replace function fn_next_record_seq(p_counter text, p_year_be int) returns int
language sql security definer set search_path = public as $$
  insert into qms_record_counters (counter, year_be, last_seq) values (p_counter, p_year_be, 1)
  on conflict (counter, year_be) do update set last_seq = qms_record_counters.last_seq + 1
  returning last_seq;
$$;
revoke all on function fn_next_record_seq(text, int) from public, anon, authenticated;
grant execute on function fn_next_record_seq(text, int) to service_role;

-- ไฟล์ของบันทึก: เห็นตามสิทธิ์ของบันทึก (ไม่ใช้สิทธิ์ "ผู้ดูภาพรวม" แบบเมนูอื่น)
drop policy if exists file_attachments_select on file_attachments;
create policy file_attachments_select on file_attachments for select to authenticated using (
  uploaded_by = current_employee_id()
  or (module <> 'record' and (employee_id = current_employee_id() or is_oversight()))
  or (module = 'record' and exists (select 1 from qms_records r where r.id = file_attachments.record_id))
);
