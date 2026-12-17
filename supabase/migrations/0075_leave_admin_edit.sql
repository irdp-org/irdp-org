-- =============================================================================
-- แอดมิน/HR แก้ไขใบลาที่อนุมัติแล้วได้ (ปุ่มปากกาในรีพอร์ตและหน้ารออนุมัติ)
--
-- ปัญหา: 0019 ล็อกทุกคำขอที่ approved ให้แก้ได้เฉพาะ role admin — ทำให้ HR
--   (1) แก้วัน/เวลา/ประเภทลาของใบที่อนุมัติแล้วไม่ได้
--   (2) ยกเลิกใบที่อนุมัติแล้วไม่ได้ (0005 เคยอนุญาต แต่ 0019 เขียนทับ)
--   (3) ทำเครื่องหมาย "ส่งออกให้การเงินแล้ว" (exported_at) ไม่ได้
--
-- แก้โดยเพิ่มข้อยกเว้นให้ HR เฉพาะตาราง leave_requests (field_requests และ
-- ตารางอื่นที่ใช้ trigger นี้ยังล็อกเหมือนเดิม):
--   • ยกเลิกใบที่ approved → เปลี่ยน status เป็น cancelled ได้อย่างเดียว
--   • แก้ไขรายละเอียด → เฉพาะ leave_code, start_at, end_at, hours, reason,
--     cert_url, generated_doc_url, exported_at (status/คนลา/ผู้อนุมัติแก้ไม่ได้)
-- admin แก้ได้ทุกอย่างเหมือนเดิม; พนักงาน/หัวหน้าฝ่าย/ผู้บริหารยังแก้ไม่ได้
--
-- เพิ่มค่า 'edit' ใน approval_action_t เพื่อให้ไทม์ไลน์ของใบลาขึ้นว่าใครแก้
-- อะไร เมื่อไหร่ (ตัว before/after เต็มๆ อยู่ใน audit_logs อยู่แล้ว)
--
-- รันใน Supabase SQL Editor ก่อน push โค้ด
-- =============================================================================

alter type approval_action_t add value if not exists 'edit';

create or replace function enforce_request_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare r role_t := current_role_t();
        hr_keys text[] := array['leave_code','start_at','end_at','hours','reason',
                                'cert_url','generated_doc_url','exported_at','updated_at'];
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status
     and new.status in ('approved','rejected','returned') then
     if r = 'hr' then raise exception 'HR ไม่มีสิทธิ์อนุมัติ/ตีกลับ (แก้เวลาได้เท่านั้น)'; end if;
     if r not in ('dept_head','admin','exec') then
       raise exception 'เฉพาะหัวหน้าฝ่าย/แอดมิน/ผู้บริหารเท่านั้นที่เปลี่ยนสถานะอนุมัติได้';
     end if;
     new.approver_id := coalesce(new.approver_id, current_employee_id());
     new.decided_at  := now();
  end if;

  -- ล็อกหลังอนุมัติ: แก้ไขได้เฉพาะแอดมิน — ยกเว้น HR กับใบลา (ดูหัวไฟล์)
  if tg_op = 'UPDATE' and old.status = 'approved' and r <> 'admin' then
    if r = 'hr' and tg_table_name = 'leave_requests' then
      if new.status is distinct from old.status then
        if new.status <> 'cancelled' then
          raise exception 'HR เปลี่ยนสถานะใบลาที่อนุมัติแล้วได้เฉพาะยกเลิก';
        end if;
        if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
          raise exception 'การยกเลิกใบลาต้องไม่แก้ข้อมูลอื่นพร้อมกัน';
        end if;
      elsif (to_jsonb(new) - hr_keys) is distinct from (to_jsonb(old) - hr_keys) then
        raise exception 'HR แก้ใบลาที่อนุมัติแล้วได้เฉพาะวัน เวลา ประเภทลา เหตุผล และไฟล์แนบ';
      end if;
    else
      raise exception 'คำขอถูกอนุมัติแล้ว แก้ไขได้เฉพาะแอดมิน';
    end if;
  end if;
  return new;
end $$;
