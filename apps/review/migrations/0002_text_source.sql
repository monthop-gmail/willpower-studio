-- ที่มาของข้อความที่ใช้ตรวจ: 'asr' = ถอดด้วยเครื่อง, 'old' = บทถอดเดิมของจิตอาสาปี 2563 (ใส่เวลาจากเครื่อง)
ALTER TABLE episodes ADD COLUMN text_source TEXT NOT NULL DEFAULT 'asr';
-- 27 ตอนที่นำเข้าด้วยบทถอดเดิม (16 ธ.ค. 2569)
UPDATE episodes SET text_source = 'old'
 WHERE no IN (1,2,3,4,11,12,13,14,17,18,19,20,22,23,24,25,26,27,30,31,32,35,36,39,41,44,46);
