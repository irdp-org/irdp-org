-- =============================================================================
-- IRDP — คลังความรู้ (Knowledge Management)
--
-- บันทึก "อาการ/ปัญหา → วิธีแก้" ให้ทุกคนค้นหาได้ ส่วนใหญ่เป็นเรื่อง IT
-- ทุกคนอ่านได้ เขียน/แก้/ลบได้เฉพาะทีม IT (is_it_team(), 0066) และแอดมิน
-- source_task_id = เรื่องแจ้งซ่อมที่เป็นที่มาของบทความ (ปุ่ม "บันทึกเป็นความรู้")
-- รูปประกอบอยู่บน Google Drive: images = [{name, url, view_url, drive_id}]
-- =============================================================================

create table if not exists kb_articles (
  id              uuid primary key default gen_random_uuid(),
  title           text not null,
  category        text not null default 'it'
                  check (category in ('it', 'system', 'document', 'finance', 'hr', 'general')),
  tags            text[] not null default '{}',
  problem         text,          -- อาการ / ปัญหาที่พบ
  solution        text,          -- วิธีแก้ (ทีละขั้น)
  images          jsonb not null default '[]'::jsonb,
  author_id       uuid references employees(id) on delete set null,
  source_task_id  uuid references tasks(id) on delete set null,
  view_count      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_kb_category on kb_articles(category);

drop trigger if exists trg_kb_updated_at on kb_articles;
-- Only content edits bump updated_at (a column-list trigger), so the view
-- counter below doesn't make every article look "just edited".
create trigger trg_kb_updated_at before update of title, category, tags, problem, solution, images on kb_articles
  for each row execute function set_updated_at();

alter table kb_articles enable row level security;
create policy kb_select on kb_articles for select to authenticated using (true);
create policy kb_insert on kb_articles for insert to authenticated with check (is_it_team() or is_admin());
create policy kb_update on kb_articles for update to authenticated using (is_it_team() or is_admin());
create policy kb_delete on kb_articles for delete to authenticated using (is_it_team() or is_admin());

-- Readers can't UPDATE articles, so the view counter goes through a narrow
-- SECURITY DEFINER function that touches only view_count.
create or replace function kb_increment_view(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update kb_articles set view_count = view_count + 1 where id = p_id
$$;
revoke all on function kb_increment_view(uuid) from public;
grant execute on function kb_increment_view(uuid) to authenticated;
