-- =============================================================================
-- IRDP — สต๊อค: ให้ตรงกับแบบฟอร์ม "รายงานทะเบียนคุมวัสดุ (Stock Card)" เดิม
--
-- รายการ (stock_items): + ประเภทวัสดุ, ขนาด/ลักษณะ, แหล่งที่มา
-- การเคลื่อนไหว (stock_transactions):
--   unit_price      ราคาต่อหน่วย (รวม VAT) — "ราคารวม VAT" ในฟอร์มคือราคาต่อชิ้น
--                   total_price = unit_price × จำนวน (คำนวณให้ในฟังก์ชัน)
--   ref_doc_no      เลขที่เอกสารอ้างอิง (ใบกำกับภาษี/ใบส่งสินค้า/ใบแจ้งหนี้)
--   accounting_ref  บันทึกบัญชี เช่น AP,PV6908-00014 ลว.10/8/69
--   job_code        รหัส JOB (ชื่อ JOB ใช้คอลัมน์ project เดิม)
--   recipient_id    รับ/จ่ายให้ — คนที่รับของไป (ตอนเบิก)
--   attachment_*    ไฟล์แนบ (ใบกำกับภาษี/ใบส่งของ) เก็บใน Google Drive
--
-- ราคาเดิมทุกแถวยังว่าง (ตรวจแล้ว ธ.ค. 2569) จึงไม่ต้องแปลงข้อมูลเก่า
-- =============================================================================

alter table stock_items add column if not exists category text;
alter table stock_items add column if not exists spec text;
alter table stock_items add column if not exists supplier text;

alter table stock_transactions add column if not exists unit_price numeric;
alter table stock_transactions add column if not exists ref_doc_no text;
alter table stock_transactions add column if not exists accounting_ref text;
alter table stock_transactions add column if not exists job_code text;
alter table stock_transactions add column if not exists recipient_id uuid references employees(id) on delete set null;
alter table stock_transactions add column if not exists attachment_url text;
alter table stock_transactions add column if not exists attachment_drive_id text;
alter table stock_transactions add column if not exists attachment_name text;

-- No UPDATE policy on purpose: an update policy would also let delta /
-- remaining_after be edited directly and break the running balance. Adding
-- an attachment or accounting ref afterwards goes through a server action
-- that writes only those columns (app/(app)/stock/actions.ts).

-- Grow fn_adjust_stock — drop the old signature first, otherwise "create or
-- replace" with extra params adds a second overload (see 0039).
drop function if exists fn_adjust_stock(uuid, int, uuid, text, text, numeric, text, date, text);

create or replace function fn_adjust_stock(
  p_item_id uuid,
  p_delta int,
  p_employee_id uuid,
  p_note text,
  p_kind text default 'adjust',
  p_total_price numeric default null,
  p_vendor text default null,
  p_purchase_date date default null,
  p_project text default null,
  p_unit_price numeric default null,
  p_ref_doc_no text default null,
  p_accounting_ref text default null,
  p_job_code text default null,
  p_recipient_id uuid default null,
  p_attachment_url text default null,
  p_attachment_drive_id text default null,
  p_attachment_name text default null
)
returns int
language plpgsql security definer set search_path = public as $$
declare v_new int; v_total numeric;
begin
  if not fn_can_use_stock() or p_employee_id <> current_employee_id() then
    raise exception 'ไม่มีสิทธิ์';
  end if;
  if p_kind not in ('purchase', 'deduct', 'return', 'adjust') then
    raise exception 'ประเภทรายการไม่ถูกต้อง';
  end if;

  update stock_items
    set quantity_on_hand = quantity_on_hand + p_delta, updated_at = now()
    where id = p_item_id
    returning quantity_on_hand into v_new;

  if v_new is null then
    raise exception 'ไม่พบรายการสต๊อค';
  end if;

  v_total := coalesce(p_total_price, case when p_unit_price is not null then round(p_unit_price * abs(p_delta), 2) end);

  insert into stock_transactions (
    item_id, employee_id, delta, remaining_after, note, kind, total_price, vendor, purchase_date, project,
    unit_price, ref_doc_no, accounting_ref, job_code, recipient_id, attachment_url, attachment_drive_id, attachment_name
  ) values (
    p_item_id, p_employee_id, p_delta, v_new, p_note, p_kind, v_total, p_vendor, p_purchase_date, p_project,
    p_unit_price, p_ref_doc_no, p_accounting_ref, p_job_code, p_recipient_id, p_attachment_url, p_attachment_drive_id, p_attachment_name
  );

  return v_new;
end $$;
