-- =============================================================================
-- IRDP — 0080 : ลาไม่รับเงินเดือน · คนขับรถลา → ปฏิทิน/งดจองรถ · ข่าวสารขึ้นปฏิทิน
-- รันหลัง 0079 (ต้องรัน 0079 ให้เสร็จก่อน — ใช้ค่า enum ที่ 0079 เพิ่ม)
-- ตกลงกับผู้ใช้ (อานนท์) 2026-12-23
-- =============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) ลาไม่รับเงินเดือน (unpaid)
--    • อนุมัติตามขั้นตอนเดียวกับการลาอื่น
--    • ไม่มีสิทธิ์รายปี และ "ไม่หัก" วันลาคงเหลือ:
--      fn_recompute_leave_balance (0059) นับเฉพาะ sick / personal / vacation อยู่แล้ว
--      จึงไม่ต้องแก้ฟังก์ชัน และไม่มีแถว leave_balances ของ unpaid
--    • ยังอยู่ใน leave_requests ตามปกติ → รายงาน/ส่งออกใช้คำนวณเงินเดือนได้
-- ─────────────────────────────────────────────────────────────────────────────
insert into leave_types (code, name_th, default_annual_days, accrues_by_tenure, carry_over)
values ('unpaid', 'ลาไม่รับเงินเดือน', null, false, false)
on conflict (code) do update set name_th = excluded.name_th;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) คนขับรถตู้ = น้าสมจิตร (สมจิตร อินทอง)
--    เมื่อคนขับยื่นลา (รออนุมัติ/อนุมัติแล้ว) แอปจะ (lib/driver-leave.ts):
--      • ขึ้นปฏิทินองค์กร + Google Calendar รถตู้ "คนขับรถลา — งดใช้รถตู้"
--      • ไม่ให้จองรถตู้ในช่วงนั้น
--    และคนขับจะได้แจ้งเตือนทุกครั้งที่มีการจองรถตู้ใหม่ (createVanBooking เดิม)
--    ตั้งเฉพาะเมื่อพบพนักงานชื่อนี้ที่ยังทำงานอยู่ "คนเดียว" และรถยังไม่มีคนขับ
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare v_driver uuid; n int;
begin
  select count(*), min(id::text)::uuid into n, v_driver
    from employees where full_name = 'สมจิตร อินทอง' and status = 'active';
  if n = 1 then
    update vehicles set driver_id = v_driver
     where name = 'รถตู้ส่วนกลาง' and active and driver_id is null;
  else
    raise notice 'ไม่ได้ตั้งคนขับรถ: พบพนักงานชื่อ สมจิตร อินทอง % คน', n;
  end if;
end $$;

-- แถวปฏิทินที่ระบบดูแลเอง (คนขับลา / ข่าวที่มีวันที่) มีได้แถวเดียวต่อรายการต้นทาง
create unique index if not exists uq_calendar_synced_source
  on calendar_events (source_module, source_id)
  where source_module in ('driver_leave', 'announcement');

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) ข่าวสาร/ประกาศ: วันที่ขึ้นปฏิทิน (ไม่บังคับ)
--    เผยแพร่แล้ว + มี event_start_at → แอปสร้างแถว calendar_events (scope org,
--    source_module 'announcement') + Google Calendar "วันหยุด/กิจกรรมองค์กร"
--    รูป/ไฟล์แนบของข่าวใช้ระบบไฟล์แนบกลาง (file_attachments, module 'announcement')
-- ─────────────────────────────────────────────────────────────────────────────
alter table announcements add column if not exists event_start_at timestamptz;
alter table announcements add column if not exists event_end_at   timestamptz;
alter table announcements add column if not exists event_all_day  boolean not null default true;
alter table announcements drop constraint if exists announcements_event_range;
alter table announcements add constraint announcements_event_range
  check (event_end_at is null or event_start_at is null or event_end_at >= event_start_at);

-- ตรวจผล:
--   select code, name_th from leave_types order by code;            -- มี unpaid
--   select v.name, e.full_name from vehicles v left join employees e on e.id = v.driver_id;
