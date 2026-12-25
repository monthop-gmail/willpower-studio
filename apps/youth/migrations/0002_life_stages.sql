-- ชุดคำถามของหัวข้อ: '' = ชุดเยาวชนเดิม (วัย 0–17 / 18–30) · 'stages' = ถามว่าเหมาะกับช่วงวัยใดใน 6 ช่วง (เลือกได้หลายวัย)
ALTER TABLE topics ADD COLUMN ask TEXT NOT NULL DEFAULT '';
