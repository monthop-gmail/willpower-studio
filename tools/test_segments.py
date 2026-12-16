#!/usr/bin/env python3
"""ทดสอบการตัดช่วงของ transcribe.py ด้วยเสียงสังเคราะห์ (ไม่ต้องมี GPU โมเดล หรือไฟล์เสียงจริง)

  python3 tools/test_segments.py
"""
import pathlib, sys, types

sys.modules.setdefault("torch", types.ModuleType("torch"))  # การตัดช่วงไม่ใช้ torch
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import numpy as np
import transcribe as T

rng = np.random.default_rng(1)


def noise(sec, quiet_at=()):
    w = (rng.standard_normal(int(sec * T.SR)) * 0.2).astype(np.float32)
    for t in quiet_at:  # เสียงเบาลง 60 ms เหมือนรอยต่อระหว่างคำ
        w[int(t * T.SR):int((t + 0.06) * T.SR)] *= 0.01
    return w


# 1) พูดต่อเนื่อง 20 วินาที มีรอยต่อที่ 6.2 และ 12.9: ต้องตัดที่รอยต่อ ไม่ใช่ที่ 7.0 และ 14.0
w = noise(20, quiet_at=(6.2, 12.9))
segs = T.pack_segments(w, [(0.0, 20.0)], 7.0)
assert all(e - s <= 7.0 + 1e-9 for s, e in segs), segs
assert segs[0][0] == 0.0 and segs[-1][1] == 20.0
assert all(abs(a[1] - b[0]) < 1e-9 for a, b in zip(segs, segs[1:])), "ช่วงต้องต่อกันไม่มีรู"
assert 6.2 <= segs[0][1] <= 6.26 and 12.9 <= segs[1][1] <= 12.96, segs

# 2) ช่วงสั้นที่ห่างกันไม่ถึง 1 วินาที รวมกันได้ถ้าไม่เกินกำหนด ห่างเกินไม่รวม
segs = T.pack_segments(noise(30), [(0.0, 2.0), (2.5, 4.0), (4.4, 7.5), (9.0, 10.0)], 7.0)
assert segs == [[0.0, 4.0], [4.4, 7.5], [9.0, 10.0]], segs

# 3) ค่าเดิม 15 วินาทีกับช่วงที่สั้นกว่ากำหนด ได้ผลเหมือนก่อนแก้
segs = T.pack_segments(noise(30), [(0.0, 6.0), (6.3, 14.0), (14.2, 20.0)], 15.0)
assert segs == [[0.0, 14.0], [14.2, 20.0]], segs

# 4) ช่วงยาวที่อยู่ท้ายไฟล์ ไม่อ่านเกินความยาวเสียง
segs = T.pack_segments(noise(10), [(0.0, 10.0)], 7.0)
assert len(segs) == 2 and segs[-1][1] == 10.0 and 3.85 <= segs[0][1] <= 7.0, segs

print("ผ่านทั้ง 4 กรณี")
