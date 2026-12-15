-- =============================================================================
-- ใบเบิกวัสดุย่อย: หัวหน้าฝ่ายอนุมัติก่อนจ่ายของ — ตัดสต๊อคตอนอนุมัติ (เหมือนระบบลา)
--
-- เดิม fn_create_requisition (0070) ออกเลขที่ + ตัดสต๊อคทันทีที่บันทึกใบเบิก
-- ใหม่: บันทึกใบเบิก = "รออนุมัติ" (ยังไม่ตัดสต๊อค) → หัวหน้าฝ่ายของผู้เบิกอนุมัติ →
--        ตัดสต๊อคทุกรายการพร้อมกัน (FIFO) → ผู้จ่ายวัสดุกดยืนยันจ่ายของ
--
-- รายการของใบที่ยังไม่อนุมัติเก็บใน stock_requisition_lines (ยังไม่มี stock_transactions)
-- ใบเก่า (ก่อน 0074) ตัดสต๊อคไปแล้ว → status = 'approved' ตามค่าเริ่มต้น ไม่มี lines
-- ใช้ stock_transactions เป็นรายการเหมือนเดิม
-- =============================================================================

alter table stock_requisitions
  add column if not exists status           text not null default 'approved',
  add column if not exists approver_id      uuid references employees(id),
  add column if not exists approved_at      timestamptz,
  add column if not exists decision_note    text,
  add column if not exists auto_approved    boolean not null default false,
  add column if not exists requester_signed boolean not null default false,  -- ผู้เบิกบันทึกเอง → ลงนามให้ตอนบันทึก
  add column if not exists issued_at        timestamptz;                      -- ผู้จ่ายวัสดุกดยืนยันจ่ายของแล้ว

alter table stock_requisitions drop constraint if exists stockreq_status_chk;
alter table stock_requisitions add constraint stockreq_status_chk
  check (status in ('pending', 'approved', 'rejected', 'cancelled'));

create index if not exists idx_stockreq_status on stock_requisitions (status);

create table if not exists stock_requisition_lines (
  id             uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references stock_requisitions(id) on delete cascade,
  item_id        uuid not null references stock_items(id),
  qty            int  not null check (qty > 0),
  note           text,
  sort_order     int  not null default 0
);
create index if not exists idx_stockreqline_req on stock_requisition_lines (requisition_id);

alter table stock_requisition_lines enable row level security;
drop policy if exists stockreqline_select on stock_requisition_lines;
create policy stockreqline_select on stock_requisition_lines for select to authenticated using (fn_can_use_stock());
-- เขียนผ่าน fn_submit_requisition / service role เท่านั้น

-- ---------------------------------------------------------------------------
-- บันทึกใบเบิก (รออนุมัติ) — เลขที่เดียวกับของเดิม: ปี/เดือน/ลำดับ
-- ---------------------------------------------------------------------------
create or replace function fn_submit_requisition(
  p_date date,
  p_requester_id uuid,
  p_job_code text,
  p_project text,
  p_note text,
  p_lines jsonb   -- [{item_id, qty, note}]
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
  v_n int := 0;
begin
  if v_me is null or not fn_can_use_stock() then
    raise exception 'ไม่มีสิทธิ์';
  end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'กรุณาเลือกรายการที่จะเบิก';
  end if;

  perform pg_advisory_xact_lock(hashtext('stock_requisition'), v_year * 100 + v_month);
  select coalesce(max(r.seq), 0) + 1 into v_seq from stock_requisitions r where r.year_no = v_year and r.month_no = v_month;
  v_doc := format('%s/%s/%s', v_year, lpad(v_month::text, 2, '0'), lpad(v_seq::text, 3, '0'));

  select e.department_id into v_dept from employees e where e.id = p_requester_id;

  insert into stock_requisitions (
    doc_no, year_no, month_no, seq, requisition_date, department_id, requester_id, issuer_id,
    job_code, project, note, status, requester_signed
  ) values (
    v_doc, v_year, v_month, v_seq, p_date, v_dept, p_requester_id, v_me,
    nullif(p_job_code, ''), nullif(p_project, ''), nullif(p_note, ''), 'pending', (p_requester_id = v_me)
  )
  returning stock_requisitions.id into v_req;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_qty := (v_line->>'qty')::int;
    if v_qty is null or v_qty <= 0 then
      raise exception 'จำนวนเบิกไม่ถูกต้อง';
    end if;
    if not exists (select 1 from stock_items si where si.id = (v_line->>'item_id')::uuid) then
      raise exception 'ไม่พบรายการสต๊อค';
    end if;
    v_n := v_n + 1;
    insert into stock_requisition_lines (requisition_id, item_id, qty, note, sort_order)
    values (v_req, (v_line->>'item_id')::uuid, v_qty, nullif(v_line->>'note', ''), v_n);
  end loop;

  return query select v_req, v_doc;
end $$;

grant execute on function fn_submit_requisition(date, uuid, text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- อนุมัติ + ตัดสต๊อคทุกรายการในธุรกรรมเดียว (ของไม่พอรายการใดรายการหนึ่ง = ไม่ตัดเลย)
-- เรียกจาก server action ด้วย service role เท่านั้น — ผู้อนุมัติ (หัวหน้าฝ่าย) ไม่จำเป็น
-- ต้องมีสิทธิ์สต๊อค; สิทธิ์ว่าใครอนุมัติได้ตรวจในแอป (app/(app)/stock/requisition-actions.ts)
-- ---------------------------------------------------------------------------
create or replace function fn_approve_requisition(
  p_id uuid,
  p_approver uuid,
  p_auto boolean,
  p_note text,
  p_priced jsonb   -- [{line_id, unit_price, total_price}] มูลค่า FIFO ณ ตอนอนุมัติ
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_req stock_requisitions%rowtype;
  v_line record;
  v_price jsonb;
  v_new int;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  select * into v_req from stock_requisitions where stock_requisitions.id = p_id for update;
  if not found then
    raise exception 'ไม่พบใบเบิก';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'ใบเบิกนี้ไม่ได้อยู่ระหว่างรออนุมัติ';
  end if;

  for v_line in
    select l.* from stock_requisition_lines l where l.requisition_id = p_id order by l.sort_order, l.id
  loop
    update stock_items
      set quantity_on_hand = quantity_on_hand - v_line.qty, updated_at = now()
      where stock_items.id = v_line.item_id
      returning quantity_on_hand into v_new;   -- check (>= 0) raises if not enough
    if v_new is null then
      raise exception 'ไม่พบรายการสต๊อค';
    end if;

    select e.value into v_price
      from jsonb_array_elements(coalesce(p_priced, '[]'::jsonb)) e
      where (e.value->>'line_id')::uuid = v_line.id
      limit 1;

    insert into stock_transactions (
      item_id, employee_id, delta, remaining_after, note, kind, purchase_date, project, job_code,
      recipient_id, unit_price, total_price, requisition_id
    ) values (
      v_line.item_id, coalesce(v_req.issuer_id, p_approver), -v_line.qty, v_new, v_line.note, 'deduct', v_today,
      v_req.project, v_req.job_code, v_req.requester_id,
      nullif(v_price->>'unit_price', '')::numeric, nullif(v_price->>'total_price', '')::numeric, p_id
    );
  end loop;

  update stock_requisitions
    set status = 'approved', approver_id = p_approver, approved_at = now(),
        auto_approved = coalesce(p_auto, false), decision_note = nullif(p_note, '')
    where stock_requisitions.id = p_id;
end $$;

revoke all on function fn_approve_requisition(uuid, uuid, boolean, text, jsonb) from public, anon, authenticated;
grant execute on function fn_approve_requisition(uuid, uuid, boolean, text, jsonb) to service_role;
