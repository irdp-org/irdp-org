-- =============================================================================
-- IRDP — ออกเลขเอกสาร: ให้ HR ลบรายการที่ออกผิดเล่ม/ผิดหมวดได้ + บันทึกประวัติการแก้/ลบ
--
-- เดิม: ลบได้เฉพาะ admin (docnum_delete using is_admin()).
-- ใหม่: admin และ hr ลบได้ — ใส่ผิดเล่ม ผิดหมวด ออกเลขซ้ำ จะได้แก้ได้โดยไม่ต้องรบกวน IT.
-- และเลขเอกสารเป็นหลักฐานทางทะเบียน จึงให้ audit trigger เก็บ before/after ของทุกการเพิ่ม/แก้/ลบ
-- (audit_logs) — ย้อนดูได้ว่าใครลบเลขอะไร เมื่อไหร่ ชื่อเรื่องอะไร.
--
-- หมายเหตุ: เลขรันของหมวดนับจาก max(seq)+1 — ลบรายการท้ายสุดของหมวด เลขนั้นจะถูกออกซ้ำให้คนถัดไป
-- ส่วนลบรายการกลางๆ จะเหลือเลขว่างไว้ (ไม่รันซ้อน).
-- =============================================================================

drop policy if exists docnum_delete on document_numbers;
create policy docnum_delete on document_numbers for delete to authenticated
  using (is_admin() or is_hr());

drop trigger if exists trg_audit_document_numbers on document_numbers;
create trigger trg_audit_document_numbers
  after insert or update or delete on document_numbers
  for each row execute function audit_trigger();
