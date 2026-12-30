-- =============================================================================
-- IRDP — ที่เก็บ/อายุเก็บของแบบฟอร์มที่ DCC ตั้งเองจากหน้าเว็บ (แบบฟอร์มและบันทึก › ตั้งที่เก็บฟอร์ม)
--   • ไม่มีแถว = ใช้กติกาเดิมใน data/iso-records/record-rules.v1.json
--   • มีแถว = ทับกติกาเดิม (rule_key เดียวกัน) หรือเป็นกติกาของฟอร์มใหม่
--   • อ่าน/เขียนผ่าน server เท่านั้น (service role) · บันทึกที่ส่งไปแล้วไม่เปลี่ยนตาม
-- =============================================================================

create table if not exists qms_record_rules (
  rule_key      text primary key,
  doc_code      text not null,               -- แบบฟอร์มที่ประกาศใช้ซึ่งกติกานี้เป็นของ
  title         text not null,
  by_department boolean not null default false,
  drive         text not null default '',    -- ว่างเมื่อเก็บในไดรฟ์ของฝ่าย
  folder        text[] not null default '{}',
  shape         text not null check (shape in ('year','flat','current','project','product','employee','car','audit_round','review_round','dept_work')),
  confidential  boolean not null default false,
  keep          text not null check (keep in ('doc_date','forever','manual')),
  keep_months   int check (keep_months between 1 and 1200),
  keep_text     text not null,
  updated_by    uuid references employees(id),
  updated_at    timestamptz not null default now(),
  check ((keep = 'doc_date') = (keep_months is not null))
);

alter table qms_record_rules enable row level security;
revoke all on qms_record_rules from anon, authenticated;
