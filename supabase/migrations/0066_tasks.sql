-- =============================================================================
-- IRDP — ระบบงาน (มอบหมาย/ติดตามงาน) + แจ้งซ่อม IT
--
-- tasks.kind:
--   'task'        งานที่มอบหมาย/งานของตัวเอง — ใครก็มอบหมายให้ใครก็ได้
--   'it_request'  แจ้งซ่อม/ขอความช่วยเหลือ IT — ทีม IT (it_team) รับเรื่อง
--
-- มองเห็น: ผู้สร้าง, ผู้รับงาน, hr/admin/exec, หัวหน้าฝ่ายของงาน (task),
--          ทีม IT (it_request)
-- ไฟล์แนบอยู่บน Google Drive (task_files เก็บแค่ลิงก์) ไทม์ไลน์อยู่ใน task_updates
-- =============================================================================

-- ── ทีม IT (แอดมินจัดการ แบบเดียวกับ qms_confidential_readers 0063) ──────────
create table if not exists it_team (
  employee_id uuid primary key references employees(id) on delete cascade,
  added_at    timestamptz not null default now()
);
alter table it_team enable row level security;
-- รายชื่อทีม IT ไม่ใช่ข้อมูลลับ ทุกคนเห็นได้ (หน้าแจ้งซ่อมแสดงว่าใครดูแล)
create policy it_team_select on it_team for select to authenticated using (true);
create policy it_team_write on it_team for all to authenticated using (is_admin()) with check (is_admin());

create or replace function is_it_team() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from it_team where employee_id = current_employee_id())
$$;

insert into it_team (employee_id)
select id from employees where email = 'arnon@irdp.org'
on conflict do nothing;

-- ── งาน ───────────────────────────────────────────────────────────────────────
create table if not exists tasks (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null default 'task' check (kind in ('task', 'it_request')),
  title         text not null,
  detail        text,
  plan_name     text,                                   -- แผนงาน / โครงการ (ใช้จัดกลุ่ม + โฟลเดอร์ Drive)
  department_id uuid references departments(id),        -- ฝ่ายของผู้รับงาน (it_request: ฝ่ายผู้แจ้ง)
  created_by    uuid not null references employees(id),
  assignee_id   uuid references employees(id),
  due_date      date,
  priority      text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status        text not null default 'todo' check (status in ('todo', 'in_progress', 'waiting', 'done', 'cancelled')),
  it_category   text,                                   -- เฉพาะ it_request
  location      text,                                   -- เฉพาะ it_request (จุดที่เสีย)
  result_note   text,                                   -- รายงานผล / วิธีแก้
  completed_at  timestamptz,
  drive_folder_id text,                                 -- โฟลเดอร์ Drive ที่เก็บไฟล์แนบของงานนี้ (ใช้ร่วมกับงานอื่นในแผนงาน/คนเดียวกัน)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_tasks_assignee on tasks(assignee_id, status);
create index if not exists idx_tasks_creator on tasks(created_by);
create index if not exists idx_tasks_kind_status on tasks(kind, status);
create index if not exists idx_tasks_dept on tasks(department_id);

drop trigger if exists trg_tasks_updated_at on tasks;
create trigger trg_tasks_updated_at before update on tasks
  for each row execute function set_updated_at();

create table if not exists task_files (
  id             uuid primary key default gen_random_uuid(),
  task_id        uuid not null references tasks(id) on delete cascade,
  drive_file_id  text not null,
  name           text not null,
  mime_type      text,
  web_view_link  text not null,
  uploaded_by    uuid references employees(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists idx_task_files_task on task_files(task_id);

create table if not exists task_updates (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references tasks(id) on delete cascade,
  actor_id     uuid references employees(id) on delete set null,
  body         text,
  from_status  text,
  to_status    text,
  created_at   timestamptz not null default now()
);
create index if not exists idx_task_updates_task on task_updates(task_id, created_at);

-- ── RLS ───────────────────────────────────────────────────────────────────────
alter table tasks enable row level security;
alter table task_files enable row level security;
alter table task_updates enable row level security;

create policy tasks_select on tasks for select to authenticated using (
  created_by = current_employee_id()
  or assignee_id = current_employee_id()
  or is_oversight()
  or (kind = 'task' and is_head_of(department_id))
  or (kind = 'it_request' and is_it_team())
);
create policy tasks_insert on tasks for insert to authenticated
  with check (created_by = current_employee_id());
create policy tasks_update on tasks for update to authenticated using (
  created_by = current_employee_id()
  or assignee_id = current_employee_id()
  or is_admin()
  or (kind = 'task' and is_head_of(department_id))
  or (kind = 'it_request' and is_it_team())
);
create policy tasks_delete on tasks for delete to authenticated
  using (created_by = current_employee_id() or is_admin());

-- Files / timeline follow the parent task's visibility (the subquery is itself
-- filtered by tasks_select).
create policy task_files_select on task_files for select to authenticated
  using (exists (select 1 from tasks t where t.id = task_files.task_id));
create policy task_files_insert on task_files for insert to authenticated
  with check (uploaded_by = current_employee_id() and exists (select 1 from tasks t where t.id = task_files.task_id));
create policy task_files_delete on task_files for delete to authenticated
  using (uploaded_by = current_employee_id() or is_admin());

create policy task_updates_select on task_updates for select to authenticated
  using (exists (select 1 from tasks t where t.id = task_updates.task_id));
create policy task_updates_insert on task_updates for insert to authenticated
  with check (actor_id = current_employee_id() and exists (select 1 from tasks t where t.id = task_updates.task_id));
