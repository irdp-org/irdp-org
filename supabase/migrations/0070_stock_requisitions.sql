-- =============================================================================
-- IRDP — ใบเบิกวัสดุย่อย (stock requisition slip)
--
-- ตามแบบฟอร์มเดิม "ใบเบิกวัสดุย่อย": เลขที่ ปี/เดือน/ลำดับ, วันที่, ชื่อฝ่ายงาน,
-- ผู้เบิก (ตำแหน่ง/เบอร์โทร), เพื่อใช้ในงาน (JOB), รายการ/จำนวนเบิก/หน่วยนับ/หมายเหตุ,
-- ลงชื่อ ผู้เบิกวัสดุ / ผู้จ่ายวัสดุ / หัวหน้าฝ่าย
--
-- ใบเดียวเบิกได้หลายรายการ ทุกบรรทัดตัดสต๊อคเป็น stock_transactions (kind
-- 'deduct') ที่ผูก requisition_id ไว้ ทำใน fn_create_requisition ครั้งเดียว
-- (ถ้ารายการใดของไม่พอ จะยกเลิกทั้งใบ ไม่ตัดครึ่งๆ กลางๆ)
--
-- มูลค่าแต่ละบรรทัด (unit_price/total_price) คำนวณแบบ FIFO ฝั่งแอป แล้วส่งมา
-- (ราคาแต่ละล็อตไม่เท่ากัน เช่น สั่งน้อยราคาต่อชิ้นแพงกว่า)
-- =============================================================================

create table if not exists stock_requisitions (
  id               uuid primary key default gen_random_uuid(),
  doc_no           text not null unique,          -- เช่น 2026/12/001
  year_no          int not null,
  month_no         int not null,
  seq              int not null,
  requisition_date date not null,
  department_id    uuid references departments(id),
  requester_id     uuid not null references employees(id),  -- ผู้เบิกวัสดุ
  issuer_id        uuid references employees(id),           -- ผู้จ่ายวัสดุ (คนบันทึก)
  job_code         text,
  project          text,                                    -- เพื่อใช้ในงาน / ชื่อ JOB
  note             text,
  created_at       timestamptz not null default now(),
  unique (year_no, month_no, seq)
);

alter table stock_transactions add column if not exists requisition_id uuid references stock_requisitions(id) on delete set null;
create index if not exists idx_stocktx_requisition on stock_transactions(requisition_id);

alter table stock_requisitions enable row level security;
drop policy if exists stockreq_select on stock_requisitions;
drop policy if exists stockreq_delete on stock_requisitions;
create policy stockreq_select on stock_requisitions for select to authenticated using (fn_can_use_stock());
create policy stockreq_delete on stock_requisitions for delete to authenticated using (is_admin());
-- Inserts only through fn_create_requisition (security definer) below.

create or replace function fn_create_requisition(
  p_date date,
  p_requester_id uuid,
  p_job_code text,
  p_project text,
  p_note text,
  p_lines jsonb   -- [{item_id, qty, unit_price, total_price, note}]
)
returns table (id uuid, doc_no text)
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_employee_id();
  v_year int := extract(year from p_date)::int;
  v_month int := extract(month from p_date)::int;
  v_seq int;
  v_doc text;
  v_req uuid;
  v_dept uuid;
  v_line jsonb;
  v_qty int;
  v_new int;
begin
  if v_me is null or not fn_can_use_stock() then
    raise exception 'ไม่มีสิทธิ์';
  end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'กรุณาเลือกรายการที่จะเบิก';
  end if;

  -- One numbering sequence per month; the lock keeps two people saving at
  -- the same moment from getting the same number.
  perform pg_advisory_xact_lock(hashtext('stock_requisition'), v_year * 100 + v_month);
  select coalesce(max(r.seq), 0) + 1 into v_seq from stock_requisitions r where r.year_no = v_year and r.month_no = v_month;
  v_doc := format('%s/%s/%s', v_year, lpad(v_month::text, 2, '0'), lpad(v_seq::text, 3, '0'));

  select e.department_id into v_dept from employees e where e.id = p_requester_id;

  insert into stock_requisitions (doc_no, year_no, month_no, seq, requisition_date, department_id, requester_id, issuer_id, job_code, project, note)
  values (v_doc, v_year, v_month, v_seq, p_date, v_dept, p_requester_id, v_me, nullif(p_job_code, ''), nullif(p_project, ''), nullif(p_note, ''))
  returning stock_requisitions.id into v_req;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_qty := (v_line->>'qty')::int;
    if v_qty is null or v_qty <= 0 then
      raise exception 'จำนวนเบิกไม่ถูกต้อง';
    end if;
    update stock_items
      set quantity_on_hand = quantity_on_hand - v_qty, updated_at = now()
      where stock_items.id = (v_line->>'item_id')::uuid
      returning quantity_on_hand into v_new;   -- check (>= 0) raises if not enough
    if v_new is null then
      raise exception 'ไม่พบรายการสต๊อค';
    end if;
    insert into stock_transactions (
      item_id, employee_id, delta, remaining_after, note, kind, purchase_date, project, job_code,
      recipient_id, unit_price, total_price, requisition_id
    ) values (
      (v_line->>'item_id')::uuid, v_me, -v_qty, v_new, nullif(v_line->>'note', ''), 'deduct', p_date,
      nullif(p_project, ''), nullif(p_job_code, ''), p_requester_id,
      (v_line->>'unit_price')::numeric, (v_line->>'total_price')::numeric, v_req
    );
  end loop;

  return query select v_req, v_doc;
end $$;

grant execute on function fn_create_requisition(date, uuid, text, text, text, jsonb) to authenticated;
