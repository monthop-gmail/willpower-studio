#!/usr/bin/env python3
"""ตรวจไฟล์ตามรูปแบบใน formats/README.md (samathi-course/1, samathi-activity/1, samathi-class/1)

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
CLASS_KEYS = (COMMON - {"default_practice"}) | {"timezone", "window", "record_link", "home_links", "shared_steps", "days"}
HOME_LINK_KEYS = {"label", "youtube", "url", "minutes", "note"}
DAY_KEYS = {"date", "term", "kind", "topic", "title", "window", "steps", "note"}
DAY_KINDS = {"lesson", "extra", "activity", "exam", "off"}
TOPIC_RE = re.compile(r"^[1-9]\.[1-9]\.\d{2}$")      # รหัสหัวข้อแบบ samathi-kru เช่น 2.1.01
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
STEP_COMMON = {"type", "title", "intro", "intro_audio", "intro_voice", "advance"}
STEP_TYPES = {
    "card": {"text", "image", "seconds"},
    "video": {"youtube", "minutes", "start"},
    "audio": {"src", "srt", "minutes"},
    "practice": {"profile", "minutes", "guide"},
    "link": {"label", "url"},
}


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


def check_window(w, where, err):
    if not isinstance(w, dict):
        err(f"{where}: ต้องเป็น object")
        return
    for k in w.keys() - {"open", "close", "close_next_day"}:
        err(f"{where}: ไม่รู้จักช่อง {k!r}")
    for k in ("open", "close"):
        if not (isinstance(w.get(k), str) and TIME_RE.match(w[k])):
            err(f"{where}.{k}: ต้องเป็นเวลา HH:MM")
    if "close_next_day" in w and not isinstance(w["close_next_day"], bool):
        err(f"{where}.close_next_day: ต้องเป็น true หรือ false")


def check_link(v, where, err):
    if not is_str(v.get("label")):
        err(f"{where}.label: ต้องมี")
    if not (isinstance(v.get("url"), str) and v["url"].startswith("https://")):
        err(f"{where}.url: ต้องขึ้นต้นด้วย https://")


def check_steps(steps, where, shared, err):
    """ตรวจคิวของขั้น; shared = ชื่อชุดขั้นที่อ้างด้วย use ได้ (None = อยู่ในชุดขั้นร่วม ห้ามอ้างซ้อน)"""
    if not isinstance(steps, list) or not steps:
        err(f"{where}: ต้องมีอย่างน้อย 1 ขั้น")
        return
    for i, st in enumerate(steps):
        w = f"{where}[{i}]"
        if not isinstance(st, dict):
            err(f"{w}: ต้องเป็น object")
            continue
        if "use" in st:
            if shared is None:
                err(f"{w}: ชุดขั้นร่วมอ้าง use ซ้อนไม่ได้")
            elif st.keys() != {"use"} or st["use"] not in shared:
                err(f"{w}.use: ต้องเป็นชื่อใน shared_steps และไม่มีช่องอื่น")
            continue
        t = st.get("type")
        if t not in STEP_TYPES:
            err(f"{w}.type: ต้องเป็นหนึ่งใน {sorted(STEP_TYPES)}")
            continue
        for k in st.keys() - STEP_COMMON - STEP_TYPES[t]:
            err(f"{w}: ไม่รู้จักช่อง {k!r} สำหรับขั้นชนิด {t}")
        for k in ("title", "intro", "intro_audio", "intro_voice"):
            if k in st and not is_str(st[k]):
                err(f"{w}.{k}: ต้องเป็นข้อความที่ไม่ว่าง")
        if "intro_voice" in st and "intro" not in st:
            err(f"{w}.intro_voice: ใส่ได้เมื่อมี intro")
        if st.get("advance", "auto") not in ("auto", "tap"):
            err(f'{w}.advance: ต้องเป็น "auto" หรือ "tap"')
        if "minutes" in st and t != "practice" and not (isinstance(st["minutes"], (int, float)) and not isinstance(st["minutes"], bool) and st["minutes"] > 0):
            err(f"{w}.minutes: ต้องเป็นจำนวนมากกว่า 0")
        if t == "card":
            text, image = st.get("text"), st.get("image")
            if text is None and image is None:
                err(f"{w}: ขั้น card ต้องมี text หรือ image")
            if text is not None and not (isinstance(text, list) and text and all(is_str(x) for x in text)):
                err(f"{w}.text: ต้องเป็นรายการบรรทัดที่ไม่ว่าง")
            if image is not None and not is_str(image):
                err(f"{w}.image: ต้องเป็นชื่อไฟล์")
            if "seconds" in st and not (is_int(st["seconds"]) and 1 <= st["seconds"] <= 600):
                err(f"{w}.seconds: ต้องเป็นจำนวนเต็ม 1 ถึง 600")
        elif t == "video":
            if not (isinstance(st.get("youtube"), str) and YT_RE.match(st["youtube"])):
                err(f"{w}.youtube: ต้องเป็นรหัสคลิป 11 ตัวอักษร ไม่ใช่ลิงก์")
            if "start" in st:  # วินาทีที่เริ่มเล่น ข้ามช่วงนำของคลิป
                sv = st["start"]
                if not (isinstance(sv, int) and not isinstance(sv, bool) and sv > 0):
                    err(f"{w}.start: ต้องเป็นจำนวนเต็มวินาที มากกว่า 0")
                elif isinstance(st.get("minutes"), (int, float)) and not isinstance(st.get("minutes"), bool) and sv >= st["minutes"] * 60:
                    err(f"{w}.start: ต้องน้อยกว่าความยาวคลิป ({st['minutes']} นาที)")
        elif t == "audio":
            if not is_str(st.get("src")):
                err(f"{w}.src: ต้องมี")
            if "srt" in st and not is_str(st["srt"]):
                err(f"{w}.srt: ต้องเป็นชื่อไฟล์")
        elif t == "practice":
            check_practice([{k: v for k, v in st.items() if k in STEP_TYPES["practice"]}], w, err)
        elif t == "link":
            check_link(st, w, err)


def validate_class(doc, err):
    if "timezone" in doc and not is_str(doc["timezone"]):
        err("timezone: ต้องเป็นชื่อเขตเวลา เช่น Asia/Bangkok")
    if "window" not in doc:
        err("window: ต้องมี (เวลาเปิดและปิดของแต่ละวัน)")
    else:
        check_window(doc["window"], "window", err)
    if "record_link" in doc:
        if isinstance(doc["record_link"], dict):
            check_link(doc["record_link"], "record_link", err)
        else:
            err("record_link: ต้องเป็น object")
    if "home_links" in doc:
        hl = doc["home_links"]
        if not isinstance(hl, list):
            err("home_links: ต้องเป็นรายการ")
            hl = []
        for i, v in enumerate(hl):
            w = f"home_links[{i}]"
            if not isinstance(v, dict):
                err(f"{w}: ต้องเป็น object")
                continue
            for k in v.keys() - HOME_LINK_KEYS:
                err(f"{w}: ไม่รู้จักช่อง {k!r}")
            if not is_str(v.get("label")):
                err(f"{w}.label: ต้องมี")
            if ("youtube" in v) == ("url" in v):
                err(f"{w}: ต้องมี youtube หรือ url อย่างใดอย่างหนึ่ง")
            if "youtube" in v and not (isinstance(v["youtube"], str) and YT_RE.match(v["youtube"])):
                err(f"{w}.youtube: ต้องเป็นรหัสคลิป 11 ตัวอักษร ไม่ใช่ลิงก์")
            if "url" in v and not (isinstance(v["url"], str) and v["url"].startswith("https://")):
                err(f"{w}.url: ต้องขึ้นต้นด้วย https://")
    shared = doc.get("shared_steps", {})
    if not isinstance(shared, dict):
        err("shared_steps: ต้องเป็น object")
        shared = {}
    for name, steps in shared.items():
        check_steps(steps, f"shared_steps.{name}", None, err)
    days = doc.get("days")
    if not isinstance(days, list) or not days:
        err("days: ต้องมีอย่างน้อย 1 วัน")
        return
    seen = set()
    for i, d in enumerate(days):
        w = f"days[{i}]"
        if not isinstance(d, dict):
            err(f"{w}: ต้องเป็น object")
            continue
        for k in d.keys() - DAY_KEYS:
            err(f"{w}: ไม่รู้จักช่อง {k!r}")
        if not parse_date(d.get("date")):
            err(f"{w}.date: ต้องเป็นวันที่ YYYY-MM-DD")
        elif d["date"] in seen:
            err(f"{w}.date: ซ้ำ ({d['date']})")
        else:
            seen.add(d["date"])
        kind = d.get("kind")
        if kind not in DAY_KINDS:
            err(f"{w}.kind: ต้องเป็นหนึ่งใน {sorted(DAY_KINDS)}")
        if "term" in d and d["term"] not in (1, 2):
            err(f"{w}.term: ต้องเป็น 1 หรือ 2")
        if "topic" in d and not (isinstance(d["topic"], str) and TOPIC_RE.match(d["topic"])):
            err(f"{w}.topic: ต้องเป็นรหัสหัวข้อ เช่น 2.1.01")
        if kind in ("lesson", "extra") and "topic" not in d:
            err(f"{w}: วันชนิด {kind} ต้องมี topic")
        for k in ("title", "note"):
            if k in d and not is_str(d[k]):
                err(f"{w}.{k}: ต้องเป็นข้อความที่ไม่ว่าง")
        if "window" in d:
            check_window(d["window"], f"{w}.window", err)
        if kind == "off":
            if "steps" in d:
                err(f"{w}: วันหยุดไม่มี steps")
        else:
            check_steps(d.get("steps"), f"{w}.steps", set(shared), err)


def validate(doc):
    errors = []
    err = errors.append
    if not isinstance(doc, dict):
        return ["ไฟล์ต้องเป็น object"]
    fmt = doc.get("format")
    if fmt not in ("samathi-course/1", "samathi-activity/1", "samathi-class/1"):
        return ['format: ต้องเป็น "samathi-course/1", "samathi-activity/1" หรือ "samathi-class/1"']
    course = fmt == "samathi-course/1"
    for k in doc.keys() - (COURSE_KEYS if course else CLASS_KEYS if fmt == "samathi-class/1" else ACTIVITY_KEYS):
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
    if fmt == "samathi-class/1":
        validate_class(doc, err)
        return errors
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
