-- =============================================================================
-- IRDP — DCC ซ่อน/เพิ่มรายการบันทึกที่ไม่มีแบบฟอร์ม และเลือกกลุ่มระเบียบ (PM) ได้
-- ต่อจาก 0082 (qms_record_rules)
-- =============================================================================

alter table qms_record_rules add column if not exists pm_code text;                     -- ว่าง = กลุ่มเดิม
alter table qms_record_rules add column if not exists hidden boolean not null default false;
alter table qms_record_rules alter column doc_code drop not null;                       -- บันทึกที่ไม่มีแบบฟอร์ม

-- แผนปฏิบัติงานประจำปีเป็นของ PM-SALE-01 แต่รหัสขึ้นต้น PLAN จึงถูกจัดแยกกลุ่ม
update qms_record_rules set pm_code = 'PM-SALE-01' where doc_code = 'FM-PLAN-01-01';
update qms_documents set process_code = 'SALE' where doc_code = 'FM-PLAN-01-01' and status = 'active';
