-- =============================================================================
-- IRDP — TMS: รายชื่อวิทยากร + ฐานข้อมูลที่อยู่ส่งไปรษณีย์
--
-- ทั้งสองตารางเป็นข้อมูลติดต่อบุคคล/หน่วยงานภายนอก จึงไม่เปิดให้ทุกคน:
-- อ่าน/เขียนได้เฉพาะผู้ที่เข้า TMS ได้ — แอดมิน หรือพนักงานฝ่าย "ฝึกอบรม"
-- และ "วิจัยและพัฒนา" (ต้องตรงกับ TRAINING_DEPT_NAMES ใน lib/training.ts)
-- =============================================================================

create or replace function can_use_tms() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (
    select 1
    from employees e
    join departments d on d.id = e.department_id
    where e.id = current_employee_id()
      and d.name in ('ฝึกอบรม', 'วิจัยและพัฒนา')
  )
$$;

-- ── วิทยากร ──────────────────────────────────────────────────────────────────
create table if not exists tms_speakers (
  id               uuid primary key default gen_random_uuid(),
  prefix           text,
  first_name       text not null,
  last_name        text,
  title            text,                       -- ตำแหน่ง / ตำแหน่งทางวิชาการ
  organization     text,
  topics           text[] not null default '{}', -- หัวข้อที่เชี่ยวชาญ/เคยบรรยาย
  phone            text,
  email            text,
  line_id          text,
  secretary_name   text,                       -- ผู้ประสานงาน / เลขา
  secretary_phone  text,
  secretary_email  text,
  note             text,
  created_by       uuid references employees(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ── ที่อยู่ส่งไปรษณีย์ ─────────────────────────────────────────────────────────
create table if not exists tms_mailing_contacts (
  id            uuid primary key default gen_random_uuid(),
  category      text not null default 'other'
                check (category in ('government','state_enterprise','private','academic','international','other')),
  recipient     text,          -- ส่งถึง (ชื่อ / ตำแหน่ง)
  organization  text not null, -- หน่วยงาน
  division      text,          -- ส่วนงาน / กอง / ฝ่าย
  address       text,
  province      text,
  postal_code   text,
  phone         text,
  email         text,
  note          text,
  created_by    uuid references employees(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_tms_mailing_category on tms_mailing_contacts(category);

drop trigger if exists trg_tms_speakers_updated_at on tms_speakers;
create trigger trg_tms_speakers_updated_at before update on tms_speakers
  for each row execute function set_updated_at();
drop trigger if exists trg_tms_mailing_updated_at on tms_mailing_contacts;
create trigger trg_tms_mailing_updated_at before update on tms_mailing_contacts
  for each row execute function set_updated_at();

alter table tms_speakers enable row level security;
alter table tms_mailing_contacts enable row level security;

create policy tms_speakers_all on tms_speakers for all to authenticated
  using (can_use_tms()) with check (can_use_tms());
create policy tms_mailing_all on tms_mailing_contacts for all to authenticated
  using (can_use_tms()) with check (can_use_tms());
