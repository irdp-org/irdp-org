-- =============================================================================
-- IRDP — ไฟล์แนบกลาง (file_attachments) : แนบได้หลายไฟล์ ทุกประเภท ทุกเมนู
--
-- ตกลงกับผู้ใช้ 2026-12-23 (docs/file-storage-design.md):
--   • ทุกไฟล์ที่แนบจากเว็บลงทะเบียนในตารางเดียว → แสดง/ค้นหา/ลบ แบบเดียวกันทุกเมนู
--   • ไฟล์จริงอยู่ใน Google Drive ของระบบ (IRDP ระบบเว็บ) — พนักงานไม่ต้องเข้า Drive
--   • เปิดดูไฟล์ผ่านเว็บ (/api/files/<id>) ซึ่งตรวจสิทธิ์จาก "รายการต้นทาง" (บันทึกเวลาทำงาน, งาน …)
--     ด้วย RLS ของตารางนั้น — ตารางนี้จึงให้อ่านได้แค่ผู้อัป / เจ้าของ / ผู้ดูภาพรวม
--   • เขียนผ่าน server เท่านั้น (service role) — ผู้ใช้ insert/update/delete ตรงไม่ได้
--
-- หมายเหตุ: ชื่อ "attachments" มีตารางเก่าอยู่แล้ว (0002 ยุค Supabase Storage) จึงใช้ชื่อ file_attachments
--
-- สถานะ: uploading (กำลังส่งเป็นชิ้น) → ready → trashed (ย้ายลงถังขยะ Drive แล้ว กู้ได้ 30 วัน)
-- record_id ว่าง = อัปโหลดแล้วแต่ยังไม่ได้กดบันทึกรายการ (รอผูก)
-- =============================================================================

create table file_attachments (
  id              uuid primary key default gen_random_uuid(),
  module          text not null,                 -- worklog | task | it_request | … (lib/attachments-shared.ts)
  record_id       uuid,                          -- id ของรายการต้นทาง (ว่าง = รอผูก)
  employee_id     uuid references employees(id) on delete set null,  -- ไฟล์ของใคร (โฟลเดอร์พนักงาน)
  uploaded_by     uuid not null references employees(id),
  name            text not null,                 -- ชื่อไฟล์เดิมจากเครื่องผู้ใช้
  mime_type       text,
  size_bytes      bigint,
  drive_file_id   text unique,
  drive_folder_id text,
  upload_session  text,                          -- URL ส่งไฟล์เป็นชิ้นของ Google (ล้างเมื่อเสร็จ)
  restricted      boolean not null default false,
  status          text not null default 'uploading' check (status in ('uploading', 'ready', 'trashed')),
  created_at      timestamptz not null default now(),
  trashed_at      timestamptz
);

create index idx_file_attachments_record   on file_attachments (module, record_id) where status = 'ready';
create index idx_file_attachments_employee on file_attachments (employee_id, created_at desc) where status = 'ready';
create index idx_file_attachments_staged   on file_attachments (uploaded_by, created_at) where record_id is null;

alter table file_attachments enable row level security;

create policy file_attachments_select on file_attachments for select to authenticated
  using (uploaded_by = current_employee_id() or employee_id = current_employee_id() or is_oversight());
-- ไม่มี policy insert/update/delete: เขียนได้เฉพาะ service role (server actions)

-- Supabase ให้สิทธิ์ทั้งตารางกับ anon/authenticated โดยอัตโนมัติ → ถอนออก แล้วให้อ่านได้เฉพาะคอลัมน์ที่จำเป็น
-- (upload_session / drive_folder_id ใช้แค่ใน server)
revoke all on file_attachments from anon, authenticated;
grant select (id, module, record_id, employee_id, uploaded_by, name, mime_type, size_bytes,
              drive_file_id, restricted, status, created_at, trashed_at)
  on file_attachments to authenticated;
