-- =============================================================================
-- IRDP — พนักงานสัญญาจ้างได้ลาพักร้อน 5 วัน (เดิม 3 วัน ใน 0058)
--
-- สมจิตร อินทอง (พนักงานขับรถ), นภัส คูณยินดี, สุพัฒน์ ผาเลิศ (แม่บ้าน) มีวันลา
-- คงที่ต่อปี (contract_*_days, 0058). พักร้อนที่ตั้งไว้ 3 วันไม่ตรงกับที่ HR
-- กำหนดคือ 5 วัน จึงเห็นวันลาพักร้อนไม่ครบและบางคนติดลบ
--
-- ข้อมูลนี้ถูกแก้บนฐานข้อมูลจริงแล้ว (ธ.ค. 2569) ไฟล์นี้เก็บไว้เป็นบันทึก/รันซ้ำได้
-- =============================================================================

update employees set contract_vacation_days = 5
where email in ('somchit@irdp.org', 'napat@irdp.org', 'supat@irdp.org');

-- คำนวณยอดคงเหลือใหม่ทุกปีที่มีแถวยอดอยู่แล้ว (trigger คำนวณให้เฉพาะตอนใบลาเปลี่ยน)
do $$
declare r record;
begin
  for r in
    select distinct b.employee_id, b.year
    from leave_balances b
    join employees e on e.id = b.employee_id
    where e.email in ('somchit@irdp.org', 'napat@irdp.org', 'supat@irdp.org')
  loop
    perform fn_recompute_leave_balance(r.employee_id, r.year);
  end loop;
end $$;
