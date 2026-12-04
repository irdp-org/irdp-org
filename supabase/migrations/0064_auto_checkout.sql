-- =============================================================================
-- IRDP — เช็คเอ้าท์อัตโนมัติ (auto check-out)
--
-- พนักงานลืมเช็คเอ้าท์บ่อย (ข้อมูลจริง ธ.ค. 2569: เช็คอินนอกสถานที่/WFH/OT
-- ค้าง 7 จาก 25 รายการ) cron /api/cron/auto-checkout จะปิดรายการของวันที่
-- ผ่านไปแล้วให้เอง:
--   นอกสถานที่ / WFH         → 17:00 ของวันนั้น
--   OT                       → planned_end ที่ขอไว้ (ถ้าไม่มี ค้างไว้ให้หัวหน้าตรวจ)
--   เช็คอินเข้างาน (work_logs) → end_time 17:00
--   กิจกรรมปฏิทิน              → เวลาจบกิจกรรม
--
-- คอลัมน์ด้านล่างแค่ติดป้ายว่าเวลาออกนั้น "ระบบใส่ให้" ไม่ได้มาจากการกดจริง
-- เพื่อให้หัวหน้า/HR เห็นในหน้ารายการและรีพอร์ต
-- =============================================================================

alter table attendance_checkins add column if not exists is_auto boolean not null default false;
alter table work_logs           add column if not exists end_auto boolean not null default false;
alter table activity_checkins   add column if not exists auto_checked_out boolean not null default false;
