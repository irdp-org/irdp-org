-- =============================================================================
-- IRDP — ตู้เซฟรหัสของพนักงาน (เมนู "ตู้เซฟ")
--   • ส่วนตัว (admin_visible = false): เข้ารหัสในเครื่องเจ้าของด้วยรหัสตู้เซฟ เซิร์ฟเวอร์เห็นแต่ข้อความเข้ารหัส
--     ลืมรหัสตู้เซฟ = กู้ไม่ได้ (ล้างแล้วเริ่มใหม่)
--   • แอดมินเห็นได้ (admin_visible = true): เซิร์ฟเวอร์เข้ารหัสด้วย VAULT_KEY ทุกครั้งที่แอดมินเปิดดูถูกบันทึก
--   • อ่าน/เขียนผ่าน server เท่านั้น (service role)
-- =============================================================================

create table if not exists vault_keys (
  employee_id uuid primary key references employees(id) on delete cascade,
  salt        text not null,
  iterations  int  not null check (iterations >= 600000),
  verifier    text not null,               -- คำตรวจสอบที่เข้ารหัสแล้ว ใช้เช็คว่ารหัสตู้เซฟถูก
  created_at  timestamptz not null default now()
);

create table if not exists vault_items (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references employees(id) on delete cascade,
  admin_visible boolean not null default false,
  data          text not null check (length(data) <= 12000),  -- iv.ciphertext (ชื่อ ผู้ใช้ รหัส หมายเหตุ)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_vault_items_owner on vault_items (employee_id, created_at);

create table if not exists vault_views (
  id        bigint generated always as identity primary key,
  item_id   uuid not null,
  owner_id  uuid not null references employees(id) on delete cascade,
  viewer_id uuid not null references employees(id) on delete cascade,
  viewed_at timestamptz not null default now()
);
create index if not exists idx_vault_views_owner on vault_views (owner_id, viewed_at desc);

alter table vault_keys  enable row level security;
alter table vault_items enable row level security;
alter table vault_views enable row level security;
revoke all on vault_keys, vault_items, vault_views from anon, authenticated;
