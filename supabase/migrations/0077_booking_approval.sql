-- =============================================================================
-- IRDP — ขั้นอนุมัติของหัวหน้าฝ่ายสำหรับการจองรถตู้ / ห้องประชุม
--
-- กติกา (ตกลงกับผู้ใช้ 2026-12-21):
--   • จองแล้ว "ช่วงเวลาถูกจองไว้ทันที" (status = 'booked') กันคนอื่นจองซ้ำ
--   • หัวหน้าฝ่ายของผู้จองได้แจ้งเตือน → กดอนุมัติ / ไม่อนุมัติ (ต้องใส่เหตุผล)
--   • ไม่อนุมัติ = ยกเลิกการจอง (คืนช่วงเวลา) และแจ้งผู้จอง
--   • ผู้จองเป็นหัวหน้าฝ่าย/ผู้บริหาร หรือฝ่ายไม่มีหัวหน้า → อนุมัติอัตโนมัติ
--     (กติกาเดียวกับใบลา/ใบเบิกวัสดุ — resolveApprovers ใน lib/stock-requisition.ts)
--   • admin อนุมัติได้ทุกใบ
--
-- approval_status เป็น NULL = จองไว้ก่อนมีขั้นอนุมัติ (ไม่ต้องอนุมัติ, ใบจองพิมพ์ช่องหัวหน้าว่างไว้)
-- =============================================================================

do $$ begin
  create type booking_approval_t as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

alter table van_bookings
  add column if not exists approval_status booking_approval_t,
  add column if not exists approver_id     uuid references employees(id),
  add column if not exists decided_at      timestamptz,
  add column if not exists decision_note   text;

alter table room_bookings
  add column if not exists approval_status booking_approval_t,
  add column if not exists approver_id     uuid references employees(id),
  add column if not exists decided_at      timestamptz,
  add column if not exists decision_note   text;

create index if not exists idx_van_bookings_pending  on van_bookings  (start_at) where approval_status = 'pending';
create index if not exists idx_room_bookings_pending on room_bookings (start_at) where approval_status = 'pending';

-- -----------------------------------------------------------------------------
-- กันอนุมัติตัวเองผ่าน API ตรง: คนที่ล็อกอิน (แม้เป็น HR/admin) แก้คอลัมน์อนุมัติเองไม่ได้
--   • INSERT โดยผู้ใช้ → บังคับเป็น 'pending' (server action ตัดสินว่าต้องรอหรืออนุมัติอัตโนมัติ
--     แล้วอัปเดตด้วย service role)
--   • UPDATE ที่เปลี่ยนคอลัมน์อนุมัติ → ปฏิเสธ
--   auth.uid() ว่าง = service role / SQL Editor → ผ่าน (server action ใช้ทางนี้)
-- -----------------------------------------------------------------------------
create or replace function fn_booking_approval_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.approval_status := 'pending';
    new.approver_id := null;
    new.decided_at := null;
    new.decision_note := null;
  elsif (new.approval_status, new.approver_id, new.decided_at, new.decision_note)
        is distinct from (old.approval_status, old.approver_id, old.decided_at, old.decision_note) then
    raise exception 'ไม่มีสิทธิ์แก้ไขสถานะการอนุมัติของการจอง' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_van_booking_approval_guard on van_bookings;
create trigger trg_van_booking_approval_guard
  before insert or update on van_bookings
  for each row execute function fn_booking_approval_guard();

drop trigger if exists trg_room_booking_approval_guard on room_bookings;
create trigger trg_room_booking_approval_guard
  before insert or update on room_bookings
  for each row execute function fn_booking_approval_guard();
