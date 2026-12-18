#!/usr/bin/env python3
"""ทดสอบ validate_format.py: ไฟล์ตัวอย่างต้องผ่าน และข้อผิดพลาดที่พบบ่อยต้องถูกจับ

  python3 tools/test_validate_format.py
"""
import copy, json, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from validate_format import validate

ROOT = pathlib.Path(__file__).parent.parent / "formats"
course = json.loads((ROOT / "course.example.json").read_text(encoding="utf-8"))
activity = json.loads((ROOT / "activity.example.json").read_text(encoding="utf-8"))
klass = json.loads((ROOT / "class.example.json").read_text(encoding="utf-8"))

assert validate(course) == [], validate(course)
assert validate(activity) == [], validate(activity)
assert validate(klass) == [], validate(klass)


def broken(base, change, expect):
    doc = copy.deepcopy(base)
    change(doc)
    errors = validate(doc)
    assert any(expect in e for e in errors), (expect, errors)


# หลักสูตร
broken(course, lambda d: d.update(format="samathi-course/9"), "format")
broken(course, lambda d: d.update(id="Vituntasa"), "id:")
broken(course, lambda d: d.update(status="live"), "status")
broken(course, lambda d: d.update(order="random"), "order")
broken(course, lambda d: d.update(lessons=[]), "lessons: ต้องมี")
broken(course, lambda d: d["lessons"][1].update(id="01"), "ซ้ำ")
broken(course, lambda d: d["lessons"][0].pop("youtube"), "youtube หรือ text")
broken(course, lambda d: d["lessons"][0].update(youtube="https://youtu.be/XXXXXXXXXXX"), "ไม่ใช่ลิงก์")
broken(course, lambda d: d["lessons"][1]["practice"][0].update(profile="run"), "profile")
broken(course, lambda d: d["lessons"][1]["practice"][0].update(minutes=0), "minutes")
broken(course, lambda d: d["lessons"][1]["practice"][1].update(guide="no"), "guide")
broken(course, lambda d: d["lessons"][0].update(meditation_sec=300), "ไม่รู้จักช่อง")
broken(course, lambda d: d.pop("default_practice"), "ไม่มี practice")
broken(course, lambda d: d["lessons"][1].update(practice=[{"profile": "sit", "minutes": 5}] * 5), "1 ถึง 4 รอบ")

# กิจกรรม
broken(activity, lambda d: d.update(start="2027-13-01"), "start")
broken(activity, lambda d: d.update(end="2026-12-31"), "ต้องไม่ก่อน start")
broken(activity, lambda d: d["items"][0].update(date="2027-02-01"), "นอกช่วงกิจกรรม")
broken(activity, lambda d: d["items"].append(dict(d["items"][0])), "ซ้ำ")
broken(activity, lambda d: d.update(goal_minutes=0), "goal_minutes")
broken(activity, lambda d: (d.pop("items"), d.pop("default_practice")), "ต้องมี default_practice")

# กิจกรรมสะสมนาทีอย่างเดียว (ไม่มี items) ต้องผ่าน
only_minutes = copy.deepcopy(activity)
only_minutes.pop("items")
assert validate(only_minutes) == [], validate(only_minutes)

# ห้องเรียนตามวัน
day = lambda d: d["days"][0]
broken(klass, lambda d: d.pop("window"), "window: ต้องมี")
broken(klass, lambda d: d["window"].update(open="6pm"), "HH:MM")
broken(klass, lambda d: d["record_link"].update(url="http://forms.example/x"), "https://")
broken(klass, lambda d: day(d).update(kind="holiday"), "kind")
broken(klass, lambda d: day(d).update(topic="2.1.1"), "รหัสหัวข้อ")
broken(klass, lambda d: day(d).pop("topic"), "ต้องมี topic")
broken(klass, lambda d: day(d).update(term=3), "term")
broken(klass, lambda d: day(d).pop("steps"), "อย่างน้อย 1 ขั้น")
broken(klass, lambda d: d["days"][1].update(date="2027-01-05"), "ซ้ำ")
broken(klass, lambda d: d["days"][1].update(steps=[{"use": "opening"}]), "วันหยุดไม่มี steps")
broken(klass, lambda d: day(d)["steps"].append({"use": "warmup"}), "shared_steps")
broken(klass, lambda d: d["shared_steps"]["opening"].append({"use": "closing"}), "ซ้อนไม่ได้")
broken(klass, lambda d: day(d)["steps"].append({"type": "quiz"}), "type")
broken(klass, lambda d: day(d)["steps"].append({"type": "card"}), "text หรือ image")
broken(klass, lambda d: day(d)["steps"].append({"type": "video", "youtube": "short"}), "ไม่ใช่ลิงก์")
broken(klass, lambda d: day(d)["steps"].append({"type": "audio", "srt": "a.srt"}), "src")
broken(klass, lambda d: day(d)["steps"].append({"type": "practice", "profile": "sit", "minutes": 0}), "minutes")
broken(klass, lambda d: day(d)["steps"].append({"type": "link", "label": "x", "url": "forms.example"}), "https://")
broken(klass, lambda d: day(d)["steps"][1].update(advance="wait"), "advance")
broken(klass, lambda d: day(d)["steps"][1].update(intro_voice="salee"), "ใส่ได้เมื่อมี intro")
broken(klass, lambda d: day(d)["steps"][2].update(intro_voice=""), "intro_voice")
broken(klass, lambda d: day(d)["steps"][1].update(youtube="XXXXXXXXXXX"), "ไม่รู้จักช่อง")
broken(klass, lambda d: d.update(default_practice=[{"profile": "sit", "minutes": 5}]), "ไม่รู้จักช่อง")
broken(klass, lambda d: d.update(home_links={"label": "x"}), "ต้องเป็นรายการ")
broken(klass, lambda d: d.update(home_links=[{"youtube": "AAAAAAAAAAA"}]), "label")
broken(klass, lambda d: d.update(home_links=[{"label": "x"}]), "อย่างใดอย่างหนึ่ง")
broken(klass, lambda d: d.update(home_links=[{"label": "x", "youtube": "https://youtu.be/AAAAAAAAAAA"}]), "ไม่ใช่ลิงก์")
broken(klass, lambda d: d.update(home_links=[{"label": "x", "url": "http://a"}]), "https://")

# ไฟล์ที่ไม่ใช่ object
assert validate([]) != []

print("ok: ตัวอย่างผ่าน 3 ไฟล์ และจับข้อผิดพลาดครบ 48 แบบ")
