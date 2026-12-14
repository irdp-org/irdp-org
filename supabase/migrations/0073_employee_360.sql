-- =============================================================================
-- Employee 360 dashboard + presence + ปิดช่องโหว่แก้สิทธิ์ตัวเอง
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) ปิดช่องโหว่: emp_update (0001) ให้พนักงานแก้แถวของตัวเองได้ทุกคอลัมน์
--    รวมถึง role/status/hire_date/contract_*_days — ยิง API ตรงตั้งตัวเองเป็น
--    admin ได้. Trigger นี้ยอมให้พนักงาน (ที่ไม่ใช่ HR/admin) แก้ได้เฉพาะ
--    คอลัมน์ที่หน้าโปรไฟล์แก้จริง (app/(app)/profile/actions.ts).
--    auth.uid() ว่าง = service role / SQL Editor / trigger ลิงก์บัญชี → ผ่าน
-- -----------------------------------------------------------------------------
create or replace function fn_employees_self_update_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array[
    'full_name', 'nickname', 'address', 'birthdate', 'phone', 'desk_phone',
    'education', 'work_history', 'training_history',
    'avatar_url', 'signature_url', 'signature_drive_id', 'updated_at'
  ];
begin
  if auth.uid() is null or can_edit() then
    return new;
  end if;
  if (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception 'ไม่มีสิทธิ์แก้ไขข้อมูลส่วนนี้ (ติดต่อ HR หรือผู้ดูแลระบบ)' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_employees_self_update_guard on employees;
create trigger trg_employees_self_update_guard
  before update on employees
  for each row execute function fn_employees_self_update_guard();

-- -----------------------------------------------------------------------------
-- 2) รหัสเครื่องพิมพ์ประจำตัว (HR/admin กรอก)
-- -----------------------------------------------------------------------------
alter table employees add column if not exists printer_code text;

-- -----------------------------------------------------------------------------
-- 3) สถานะออนไลน์ — แยกตารางจาก employees เพื่อไม่ให้ heartbeat ทุก 2 นาที
--    ไปสร้าง audit_logs และทำให้ "แก้ไขข้อมูลล่าสุด" เพี้ยน
--    ทุกคนอ่านได้ (ผู้ใช้เลือกให้ทุกคนเห็นเวลาใช้งานล่าสุด); เขียนผ่าน server
--    action ด้วย service role เท่านั้น
-- -----------------------------------------------------------------------------
create table if not exists employee_presence (
  employee_id  uuid primary key references employees(id) on delete cascade,
  last_seen_at timestamptz,
  status       text check (status in ('available', 'busy', 'meeting', 'away')),
  note         text,
  status_until timestamptz,
  updated_at   timestamptz not null default now()
);
alter table employee_presence enable row level security;
drop policy if exists presence_select on employee_presence;
create policy presence_select on employee_presence for select to authenticated using (true);

-- -----------------------------------------------------------------------------
-- 4) บันทึกว่าใครเปิดดูแดชบอร์ดของใคร (PDPA) — เห็นเฉพาะ admin
-- -----------------------------------------------------------------------------
create table if not exists employee_profile_views (
  id          bigint generated always as identity primary key,
  viewer_id   uuid not null references employees(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  viewed_at   timestamptz not null default now()
);
create index if not exists idx_profile_views_emp on employee_profile_views (employee_id, viewed_at desc);
alter table employee_profile_views enable row level security;
drop policy if exists profile_views_select on employee_profile_views;
create policy profile_views_select on employee_profile_views for select to authenticated using (is_admin());

-- -----------------------------------------------------------------------------
-- 5) ชนิดทรัพย์สิน — ทุกชิ้นเป็น 'hardware' แต่ชนิดจริงพิมพ์ไว้ต้น note
--    ("Notebook · ...", "PC · ...", "SERVER · ...") → แยกออกมาให้กรอง/นับได้
--    ชิ้นที่เดาไม่ได้คงเป็น 'hardware' ให้แก้มือ
-- -----------------------------------------------------------------------------
update assets set category = 'notebook' where category = 'hardware' and note ilike 'notebook%';
update assets set category = 'desktop'  where category = 'hardware' and note ilike 'pc%';
update assets set category = 'server'   where category = 'hardware' and note ilike 'server%';
