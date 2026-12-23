-- =============================================================================
-- IRDP — 0079 : ค่า enum ใหม่ (ต้องรันไฟล์นี้ "ก่อน" และ "แยก" จาก 0080)
--
-- Postgres ไม่ให้ใช้ค่า enum ที่เพิ่งเพิ่มในรอบ (transaction) เดียวกัน
-- SQL Editor ของ Supabase รันทั้งไฟล์เป็นรอบเดียว → จึงแยกเป็น 2 ไฟล์:
--   1) รันไฟล์นี้ให้เสร็จ   2) แล้วค่อยรัน 0080_unpaid_leave_driver_news.sql
--
--   • leave_code_t + 'unpaid'        = ลาไม่รับเงินเดือน (ตกลงกับผู้ใช้ 2026-12-23)
--   • cal_type_t   + 'announcement'  = ข่าว/ประกาศที่มีวันที่ ขึ้นปฏิทินองค์กร
-- =============================================================================

alter type leave_code_t add value if not exists 'unpaid';
alter type cal_type_t   add value if not exists 'announcement';
