-- LINE ของพนักงาน (ลิงก์จาก "คิวอาร์โค้ดของฉัน" หรือ LINE ID) สำหรับปุ่มทักในสมุดรายชื่อ
-- พนักงานแก้ของตัวเองได้ผ่านหน้าโปรไฟล์เท่านั้น (server action) — trigger 0073 ยังล็อกการยิง API ตรง
alter table employees add column if not exists line_contact text;
