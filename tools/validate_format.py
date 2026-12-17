#!/usr/bin/env python3
"""ตรวจไฟล์หลักสูตร/กิจกรรมตามรูปแบบใน formats/README.md (samathi-course/1, samathi-activity/1)

  python3 tools/validate_format.py course.json [activity.json ...]

ออก 0 เมื่อทุกไฟล์ผ่าน, 1 เมื่อมีข้อผิดพลาด ใช้ Python มาตรฐานอย่างเดียว
"""
import datetime, json, re, sys

PROFILES = {"vitisa", "walk", "sit", "timer"}   # id ใน js/profiles.js ของ samathi101-clock
ID_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
YT_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
COMMON = {"format", "id", "title", "subtitle", "repo", "status", "default_practice"}
COURSE_KEYS = COMMON | {"order", "lessons"}
ACTIVITY_KEYS = COMMON | {"start", "end", "goal_minutes", "items"}
UNIT_KEYS = {"title", "youtube", "text", "bridge_quote", "practice", "note"}


def is_str(v):
    return isinstance(v, str) and v.strip() != ""


def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def parse_date(v):
    if not isinstance(v, str) or not re.match(r"^\d{4}-\d{2}-\d{2}$", v):
        return None
    try:
        return datetime.date.fromisoformat(v)
    except ValueError:
        return None


def check_practice(p, where, err):
    if not isinstance(p, list) or not 1 <= len(p) <= 4:
        err(f"{where}: ต้องเป็นรายการ 1 ถึง 4 รอบ")
        return
    for i, r in enumerate(p):
        w = f"{where}[{i}]"
        if not isinstance(r, dict):
            err(f"{w}: ต้องเป็น object")
            continue
        for k in r.keys() - {"profile", "minutes", "guide"}:
            err(f"{w}: ไม่รู้จักช่อง {k!r}")
        if r.get("profile") not in PROFILES:
            err(f"{w}.profile: ต้องเป็นหนึ่งใน {sorted(PROFILES)}")
        m = r.get("minutes")
        if not is_int(m) or not 1 <= m <= 180:
            err(f"{w}.minutes: ต้องเป็นจำนวนเต็ม 1 ถึง 180")
        if "guide" in r and not isinstance(r["guide"], bool):
            err(f"{w}.guide: ต้องเป็น true หรือ false")


def check_unit(u, where, extra, has_default, err):
    """ตรวจหนึ่งบท (หลักสูตร) หรือหนึ่งรายการรายวัน (กิจกรรม)"""
    for k in u.keys() - UNIT_KEYS - extra:
        err(f"{where}: ไม่รู้จักช่อง {k!r}")
    if not is_str(u.get("title")):
        err(f"{where}.title: ต้องมี")
    yt, text = u.get("youtube"), u.get("text")
    if yt is None and text is None:
        err(f"{where}: ต้องมี youtube หรือ text อย่างน้อยหนึ่งอย่าง")
    if yt is not None and not (isinstance(yt, str) and YT_RE.match(yt)):
        err(f"{where}.youtube: ต้องเป็นรหัสคลิป 11 ตัวอักษร ไม่ใช่ลิงก์")
    if text is not None and not (isinstance(text, list) and text and all(is_str(t) for t in text)):
        err(f"{where}.text: ต้องเป็นรายการบรรทัดที่ไม่ว่าง")
    for k in ("bridge_quote", "note"):
        if k in u and not is_str(u[k]):
            err(f"{where}.{k}: ต้องเป็นข้อความที่ไม่ว่าง")
    if "practice" in u:
        check_practice(u["practice"], f"{where}.practice", err)
    elif not has_default:
        err(f"{where}: ไม่มี practice และไฟล์ไม่มี default_practice")


def validate(doc):
    errors = []
    err = errors.append
    if not isinstance(doc, dict):
        return ["ไฟล์ต้องเป็น object"]
    fmt = doc.get("format")
    if fmt not in ("samathi-course/1", "samathi-activity/1"):
        return ['format: ต้องเป็น "samathi-course/1" หรือ "samathi-activity/1"']
    course = fmt == "samathi-course/1"
    for k in doc.keys() - (COURSE_KEYS if course else ACTIVITY_KEYS):
        err(f"ไม่รู้จักช่อง {k!r}")
    if not (isinstance(doc.get("id"), str) and ID_RE.match(doc["id"])):
        err("id: ใช้ตัวเล็ก a-z ตัวเลข และขีดกลางเท่านั้น")
    if not is_str(doc.get("title")):
        err("title: ต้องมี")
    if "subtitle" in doc and not is_str(doc["subtitle"]):
        err("subtitle: ต้องเป็นข้อความที่ไม่ว่าง")
    if not (isinstance(doc.get("repo"), str) and REPO_RE.match(doc["repo"])):
        err("repo: ต้องเป็นรูป owner/name")
    if doc.get("status") not in ("draft", "published"):
        err('status: ต้องเป็น "draft" หรือ "published"')
    has_default = "default_practice" in doc
    if has_default:
        check_practice(doc["default_practice"], "default_practice", err)

    if course:
        if doc.get("order", "free") not in ("free", "sequential"):
            err('order: ต้องเป็น "free" หรือ "sequential"')
        lessons = doc.get("lessons")
        if not isinstance(lessons, list) or not lessons:
            err("lessons: ต้องมีอย่างน้อย 1 บท")
            return errors
        seen = set()
        for i, u in enumerate(lessons):
            w = f"lessons[{i}]"
            if not isinstance(u, dict):
                err(f"{w}: ต้องเป็น object")
                continue
            if not is_str(u.get("id")):
                err(f"{w}.id: ต้องมี")
            elif u["id"] in seen:
                err(f"{w}.id: ซ้ำ ({u['id']})")
            else:
                seen.add(u["id"])
            check_unit(u, w, {"id"}, has_default, err)
        return errors

    start, end = parse_date(doc.get("start")), parse_date(doc.get("end"))
    if not start:
        err("start: ต้องเป็นวันที่ YYYY-MM-DD")
    if not end:
        err("end: ต้องเป็นวันที่ YYYY-MM-DD")
    if start and end and end < start:
        err("end: ต้องไม่ก่อน start")
    if "goal_minutes" in doc and not (is_int(doc["goal_minutes"]) and doc["goal_minutes"] >= 1):
        err("goal_minutes: ต้องเป็นจำนวนเต็มตั้งแต่ 1")
    items = doc.get("items")
    if items is None:
        if not has_default:
            err("กิจกรรมที่ไม่มี items ต้องมี default_practice")
        return errors
    if not isinstance(items, list):
        err("items: ต้องเป็นรายการ")
        return errors
    seen = set()
    for i, u in enumerate(items):
        w = f"items[{i}]"
        if not isinstance(u, dict):
            err(f"{w}: ต้องเป็น object")
            continue
        d = parse_date(u.get("date"))
        if not d:
            err(f"{w}.date: ต้องเป็นวันที่ YYYY-MM-DD")
        else:
            if u["date"] in seen:
                err(f"{w}.date: ซ้ำ ({u['date']})")
            seen.add(u["date"])
            if start and end and not start <= d <= end:
                err(f"{w}.date: อยู่นอกช่วงกิจกรรม")
        check_unit(u, w, {"date"}, has_default, err)
    return errors


def main(paths):
    if not paths:
        print(__doc__)
        return 1
    bad = 0
    for p in paths:
        try:
            with open(p, encoding="utf-8") as f:
                errors = validate(json.load(f))
        except (OSError, json.JSONDecodeError) as e:
            errors = [f"อ่านไฟล์ไม่ได้: {e}"]
        if errors:
            bad += 1
            print(f"✗ {p}")
            for e in errors:
                print(f"   - {e}")
        else:
            print(f"✓ {p}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
