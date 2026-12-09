-- =============================================================================
-- IRDP — ทะเบียนรหัส JOB (จับคู่ รหัส ↔ ชื่อ JOB) สำหรับสต๊อค / ใบเบิกวัสดุย่อย
--
-- เดิมต้องพิมพ์รหัส JOB และชื่อ JOB เองทุกครั้ง ตอนนี้เลือกจากรายการ (ค้นด้วยรหัส
-- หรือชื่อ) แล้วระบบใส่ทั้งรหัสและชื่อให้ ถ้าเป็น JOB ใหม่ ใส่ครั้งเดียวระบบจำไว้
--
-- ข้อมูลตั้งต้นจากไฟล์ "รายงานทะเบียนคุมวัสดุ (Stock Card) Update ม.ค.69.xlsx":
-- ชีต JOB CODE (94 รายการ 02-66-001 ถึง 02-68-014) + รหัส JOB ที่ใช้ในชีต Stock Card
-- (รวม 115 รายการ) — รายการที่ชื่อมี "(ยกเลิก)" ตั้งเป็นไม่ใช้งาน (ไม่ขึ้นในตัวเลือก)
-- =============================================================================

create table if not exists stock_jobs (
  id         uuid primary key default gen_random_uuid(),
  job_code   text not null unique,
  name       text not null,
  is_active  boolean not null default true,
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_stock_jobs_updated_at on stock_jobs;
create trigger trg_stock_jobs_updated_at before update on stock_jobs
  for each row execute function set_updated_at();

alter table stock_jobs enable row level security;
drop policy if exists stockjobs_select on stock_jobs;
drop policy if exists stockjobs_insert on stock_jobs;
drop policy if exists stockjobs_update on stock_jobs;
drop policy if exists stockjobs_delete on stock_jobs;
create policy stockjobs_select on stock_jobs for select to authenticated using (fn_can_use_stock());
create policy stockjobs_insert on stock_jobs for insert to authenticated with check (fn_can_use_stock());
create policy stockjobs_update on stock_jobs for update to authenticated using (fn_can_use_stock()) with check (fn_can_use_stock());
create policy stockjobs_delete on stock_jobs for delete to authenticated using (is_admin());

insert into stock_jobs (job_code, name, is_active) values
  ('02-66-001', 'LSP รุ่นที่ 14', true),
  ('02-66-002', 'MTP รุ่นที่ 7', true),
  ('02-66-003', 'MTP รุ่นที่ 8', true),
  ('02-66-004', 'Synergy for New Management', true),
  ('02-66-005', 'Synergy รุ่นที่ 11', true),
  ('02-66-006', 'DE4M รุ่นที่ 17', true),
  ('02-66-007', 'DE4M รุ่นที่ 18', true),
  ('02-66-008', 'LEAP รุ่นที่ 5', true),
  ('02-66-009', 'LEAP รุ่นที่ 6', true),
  ('02-66-010', 'HCM รุ่นที่ 6', true),
  ('02-66-011', 'HCM รุ่นที่ 7', true),
  ('02-66-012', 'In-house รฟม.45 คน', true),
  ('02-66-013', 'PEP รุ่นที่ 15', true),
  ('02-66-014', 'PEP รุ่นที่ 16', true),
  ('02-66-015', 'DE4M รุ่นที่ 16', true),
  ('02-66-016', 'Synergy รุ่นที่ 9', true),
  ('02-66-017', 'BEP รุ่นที่ 3', true),
  ('02-66-018', 'MTP รุ่นที่ 5', true),
  ('02-66-019', 'MTP รุ่นที่ 6', true),
  ('02-66-020', 'BEP รุ่นที่ 4', true),
  ('02-66-021', 'SPBD รุ่นที่ 1', true),
  ('02-66-022', 'SPBD รุ่นที่ 2', true),
  ('02-66-023', 'In-house ปี 2566', true),
  ('02-66-024', 'In-house รฟม.(Audit)', true),
  ('02-66-025', 'In-house ธอส.CBE', true),
  ('02-66-026', 'In-house กทท.(SE-AM)', true),
  ('02-66-027', 'RM&IC', true),
  ('02-66-028', 'SCM Transformation', true),
  ('02-66-029', 'ESG Leadership', true),
  ('02-66-030', 'SP', true),
  ('02-66-031', 'DT', true),
  ('02-66-032', 'KM&IM', true),
  ('02-66-033', 'IA,RM&IC', true),
  ('02-66-034', 'In-house กฟน.(SE-AM)', true),
  ('02-66-035', 'In-house กนอ.(KM:IM)', true),
  ('02-66-036', 'In-house กทท.2 (SE:AM)', true),
  ('02-66-037', 'Super Series รุ่นที่ 4', true),
  ('02-66-038', 'In-house กทท.งบปี66', true),
  ('02-66-039', 'In-house กกท.ฮ่องกง', true),
  ('02-66-040', 'In-house ธกส.(SE-AM TQA)', true),
  ('02-66-041', 'In-house องค์การตลาด', true),
  ('02-67-001', 'LSP รุ่นที่ 15', true),
  ('02-67-002', 'Synergy รุ่นที่ 12 (ยกเลิก)', false),
  ('02-67-003', 'DE4M รุ่นที่ 19 (ยกเลิก)', false),
  ('02-67-004', 'LEAP รุ่นที่ 7', true),
  ('02-67-005', 'LEAP รุ่นที่ 8 (ยกเลิก)', false),
  ('02-67-006', 'HCM รุ่นที่ 8', true),
  ('02-67-007', 'PEP รุ่นที่ 17', true),
  ('02-67-008', 'PEP รุ่นที่ 18', true),
  ('02-67-009', 'BEP รุ่นที่ 5', true),
  ('02-67-010', 'ESG Leadership รุ่นที่ 2', true),
  ('02-67-011', 'SP รุ่นที่ 2 (ยกเลิก)', false),
  ('02-67-012', 'IA รุ่นที่ 2 (ยกเลิก)', false),
  ('02-67-013', 'SCM Transformation รุ่นที่ 2', true),
  ('02-67-014', 'RM&IC รุ่นที่ 2 (ยกเลิก)', false),
  ('02-67-015', 'DT รุ่นที่ 2 (ยกเลิก)', false),
  ('02-67-016', 'KM&IM รุ่นที่ 2 (ยกเลิก)', false),
  ('02-67-017', 'Synergy for new management รุ่นที่ 2', true),
  ('02-67-018', 'LEAP รุ่นที่ 6', true),
  ('02-67-019', 'In-house กทพ.ปีงบประมาณ 2567', true),
  ('02-67-020', 'Enabling Masterclass 2024', true),
  ('02-67-021', 'In-house กกท.3', true),
  ('02-67-022', 'In-house กฟน.', true),
  ('02-67-023', 'BEP รุ่นที่ 6', true),
  ('02-67-024', 'In-house รฟม.', true),
  ('02-67-025', 'In-house อภ.IA', true),
  ('02-67-026', 'In-house กฟน.SM', true),
  ('02-67-027', 'In-house กฟน.RM&IC', true),
  ('02-67-028', 'Super Series รุ่นที่ 5', true),
  ('02-67-029', 'In-house IAM (บสอ.) 1', true),
  ('02-67-030', 'HCM รุ่นที่ 9', true),
  ('02-67-031', 'Synergy for new management รุ่นที่ 3', true),
  ('02-67-032', 'DTP รุ่นที่ 1', true),
  ('02-67-033', 'BSP รุ่นที่ 1', true),
  ('02-67-034', 'In-house กกท.3 (เกาหลี)', true),
  ('02-67-035', 'In-house บวท.', true),
  ('02-67-036', 'In-house รฟม.(นักบริหาร)', true),
  ('02-67-037', 'In-house กฟน.เสริมทักษะ', true),
  ('02-67-038', 'In-house IAM (บสอ.) 2', true),
  ('02-67-039', 'In-house กกท.ฮ่องกง', true),
  ('02-68-001', 'LSP รุ่นที่ 16', true),
  ('02-68-002', 'BEP รุ่นที่ 6 (ยกเลิกไปเปิดปี 67)', false),
  ('02-68-003', 'ESG รุ่นที่ 3', true),
  ('02-68-004', 'SP รุ่นที่ 3', true),
  ('02-68-005', 'IA รุ่นที่ 3', true),
  ('02-68-006', 'DT รุ่นที่ 3', true),
  ('02-68-007', 'RM&IC รุ่นที่ 3', true),
  ('02-68-008', 'HCM รุ่นที่ 9 (ยกเลิก)', false),
  ('02-68-009', 'KM&IM รุ่นที่ 3', true),
  ('02-68-010', 'Synergy for new management รุ่นที่ 3 (ยกเลิก)', false),
  ('02-68-011', 'PEP รุ่นที่ 19', true),
  ('02-68-012', 'LEAP รุ่นที่ 8', true),
  ('02-68-013', 'BEP รุ่นที่ 7', true),
  ('02-68-014', 'BSP รุ่นที่ 2', true),
  ('02-68-015', 'Enabling 2025', true),
  ('02-68-016', 'HCM รุ่นที่ 10', true),
  ('02-68-017', 'LiDE รุ่นที่ 1', true),
  ('02-68-019', 'AIM รุ่นที่ 1', true),
  ('02-68-021', 'SS Preminum', true),
  ('02-68-024', 'DCM รุ่นที่ 1', true),
  ('02-68-027', 'PEP รุ่นที่ 20', true),
  ('02-68-030', 'DTP รุ่นที่ 2', true),
  ('02-68-035', 'LEAP รุ่นที่ 9', true),
  ('02-68-036', 'ESG รุ่นที่ 4', true),
  ('02-69-001', 'LSP รุ่นที่ 17', true),
  ('02-69-004', 'Driving SE-AM', true),
  ('02-69-005', 'ASM 1', true),
  ('02-69-011', 'HR Star รุ่นที่ 1', true),
  ('02-69-013', 'In-house กกท.C8-C9', true),
  ('02-69-016', 'ESG รุ่นที่ 5', true),
  ('02-69-017', 'BSP รุ่นที่ 3', true),
  ('02-69-018', 'BEP รุ่นที่ 8', true),
  ('02-69-019', 'LEAP รุ่นที่ 10', true),
  ('02-69-020', 'PEP รุ่นที่ 21', true),
  ('02-69-026', 'LiDE (กฟผ.)', true)
on conflict (job_code) do nothing;
