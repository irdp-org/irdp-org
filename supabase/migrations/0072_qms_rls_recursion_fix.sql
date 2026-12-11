-- =============================================================================
-- แก้บั๊กหน้า DAR ว่างเปล่า ("ไม่พบคำขอ") ของ QMR / DCC ที่ไม่ใช่แอดมิน
--
-- สาเหตุ: is_qmr() / is_dcc() ไป SELECT ตาราง qms_qmr / qms_document_controllers
-- แต่นโยบาย RLS ของสองตารางนี้ (qms_qmr_select, qmsctrl_select) เรียก is_qmr() /
-- is_dcc() ตัวเดิมกลับมาอีก → วนไม่รู้จบ (stack depth limit exceeded) เมื่อ
-- ผู้ใช้เป็นสมาชิกของตารางนั้นเอง (แถวตรงกับ employee_id ของเขาจึงถูกประเมินนโยบาย)
-- คนอื่นไม่เจอเพราะแถวถูกกรองทิ้งก่อนถึงนโยบาย; แอดมินไม่เจอเพราะ is_admin() ตัดวงจร
--
-- ผลที่เห็น: คุณคณิตา (QMR) เปิด /qms/dar แล้วรายการว่าง ทั้ง "รอฉัน" และ "ทั้งหมด",
-- หน้ารายละเอียดเป็น 404, กดอนุมัติไม่ได้
--
-- แก้: ทำให้ฟังก์ชันทั้งสองเป็น SECURITY DEFINER (อ่านตารางสมาชิกโดยไม่ผ่าน RLS)
-- รูปแบบเดียวกับ current_employee_id() / is_it_team() ที่ใช้อยู่แล้ว
-- ไม่เปลี่ยนความหมายของสิทธิ์: ยังคืนค่า true สำหรับ admin หรือสมาชิกในตารางเท่านั้น
-- =============================================================================

create or replace function is_dcc() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (
    select 1 from qms_document_controllers where employee_id = current_employee_id()
  )
$$;

create or replace function is_qmr() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from qms_qmr where employee_id = current_employee_id())
$$;
