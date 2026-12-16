#!/usr/bin/env python3
"""ใส่เวลาให้บทถอดเก่าที่คนทำไว้ โดยจับคู่ตัวอักษรกับผลถอดจากเครื่อง (ซึ่งมีเวลากำกับ) — งานข้อความล้วน ไม่ใช้เสียง ไม่ใช้ GPU

  python3 tools/align_old.py --asr transcripts/018.srt --old pilot/reference/018.txt --out OUT/018.srt [--max-sec 7]
  python3 tools/align_old.py --asr-dir transcripts --old-dir pilot/reference --out-dir OUT [--max-sec 7]

ผลลัพธ์: NNN.srt ใช้ "เวลา" จากเครื่อง และ "ข้อความ" จากบทถอดเก่า คำต่อคำตามที่คนพิมพ์ไว้ ไม่มีการแต่งหรือแก้คำ
ช่วงที่บทเก่ากับเครื่องต่างกันมาก (บทเก่าข้าม/เรียบเรียงใหม่ หรือเครื่องถอดเพี้ยนหนัก) จะคงข้อความจากเครื่องไว้
และจดไว้ใน NNN.align.tsv ให้คนฟังตรวจช่วงนั้นก่อน
--max-sec: แบ่งช่วงที่ยาวเกินกำหนดเป็นบรรทัดสั้นที่ช่องว่างของบทเก่า เวลาภายในช่วงประมาณตามสัดส่วนตัวอักษร (คลาดได้ราว 1 วินาที)
"""
import argparse, difflib, pathlib, re

KEEP = re.compile(r"[0-9A-Za-z฀-๿]")


def parse_srt(text):
    segs = []
    for block in re.split(r"\n{2,}", text.replace("﻿", "").replace("\r", "")):
        lines = [l for l in block.split("\n") if l.strip()]
        i = next((k for k, l in enumerate(lines) if "-->" in l), -1)
        if i < 0:
            continue
        a, b = (to_ms(t) for t in lines[i].split("-->"))
        body = " ".join(lines[i + 1:]).strip()
        if body:
            segs.append([a, b, body])
    return segs


def to_ms(t):
    h, m, rest = t.strip().split(":")
    s, ms = re.split(r"[,.]", rest)
    return int(h) * 3600000 + int(m) * 60000 + int(s) * 1000 + int(ms.ljust(3, "0")[:3])


def ts(ms):
    return f"{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d},{ms%1000:03d}"


def norm_map(text):
    """ตัวอักษรที่ใช้จับคู่ (ตัดช่องว่างและเครื่องหมาย) พร้อมตำแหน่งในข้อความเดิม"""
    idx = [i for i, c in enumerate(text) if KEEP.match(c)]
    return "".join(text[i] for i in idx), idx


def matching_blocks(a, b):
    try:  # เร็วกว่ามากถ้ามี rapidfuzz (ไม่บังคับ)
        from rapidfuzz.distance import Levenshtein
        return [(m.a, m.b, m.size) for m in Levenshtein.opcodes(a, b).as_matching_blocks() if m.size]
    except ImportError:
        return [(m.a, m.b, m.size) for m in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks() if m.size]


def solid_blocks(blocks, solid=4):
    """ตัดตัวอักษรเดี่ยว ๆ ที่บังเอิญตรงกันตรงหัวและท้ายออก (เช่น ในหัวกระดาษของบทเก่า) ไม่นับเป็นจุดยึด"""
    blocks = list(blocks)
    while blocks and blocks[0][2] < solid:
        blocks.pop(0)
    while blocks and blocks[-1][2] < solid:
        blocks.pop()
    return blocks


def mapper(blocks, len_b):
    """ฟังก์ชันแปลงตำแหน่งในข้อความเครื่อง → ตำแหน่งในบทเก่า (ในบล็อกที่ตรงกัน = ตรงตัว นอกบล็อก = เทียบสัดส่วน)"""
    def f(p):
        if not blocks:
            return 0
        fa, fb, _ = blocks[0]
        if p <= fa:  # ก่อนจุดแรกที่ตรงกัน: ไม่ดึงหัวกระดาษของบทเก่าเข้ามา
            return max(0, fb - (fa - p))
        la, lb, ls = blocks[-1]
        if p >= la + ls:
            return min(len_b, lb + ls + (p - la - ls))
        lo, hi = 0, len(blocks) - 1
        while lo < hi:  # บล็อกสุดท้ายที่เริ่มไม่เกิน p
            mid = (lo + hi + 1) // 2
            if blocks[mid][0] <= p:
                lo = mid
            else:
                hi = mid - 1
        a, b, s = blocks[lo]
        if p <= a + s:
            return b + (p - a)
        na, nb, _ = blocks[lo + 1]
        return round(b + s + (p - a - s) * (nb - b - s) / (na - a - s))
    return f


def snap(old, pos, lo, hi, reach=8):
    """ขยับจุดตัดไปที่ช่องว่างที่ใกล้ที่สุดในบทเก่า (ไม่เกิน reach ตัวอักษร) เพื่อไม่ตัดกลางคำ"""
    best = None
    for d in range(reach + 1):
        for q in (pos - d, pos + d):
            if lo <= q <= hi and (q == 0 or q == len(old) or old[q - 1].isspace() or old[q].isspace()):
                best = q
                break
        if best is not None:
            break
    return pos if best is None else best


def ratio(a, b):
    a, b = norm_map(a)[0], norm_map(b)[0]
    if not a and not b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def split_short(start, end, text, max_sec, max_chars):
    """แบ่งข้อความที่ช่องว่าง ให้แต่ละบรรทัดยาวไม่เกิน max_sec วินาทีโดยประมาณ (เวลาตามสัดส่วนตัวอักษร)"""
    n = len(norm_map(text)[0])
    dur = end - start
    if not max_sec or n == 0 or (dur <= max_sec * 1000 and n <= max_chars):
        return [[start, end, text]]
    parts = text.split()
    pieces = max(-(-dur // int(max_sec * 1000)), -(-n // max_chars))
    if len(parts) < 2 or pieces < 2:
        return [[start, end, text]]
    target, out, cur, cur_n, done = n / pieces, [], [], 0, 0
    for w in parts:
        wn = len(norm_map(w)[0])
        if cur and cur_n + wn / 2 > target and len(out) < pieces - 1:
            out.append((" ".join(cur), done, done + cur_n))
            done += cur_n
            cur, cur_n = [], 0
        cur.append(w)
        cur_n += wn
    out.append((" ".join(cur), done, n))
    return [[start + round(dur * a / n), start + round(dur * b / n), t] for t, a, b in out]


def align(asr_segs, old, min_ratio=0.5, max_sec=0, max_chars=60):
    """คืน (รายการ [เริ่ม, จบ, ข้อความ], รายงานต่อช่วงเดิม [(ลำดับ, เริ่ม, ความเหมือน, ที่มา)])"""
    old = re.sub(r"[ \t ]+", " ", old.replace("\r", ""))
    asr_norm, bounds = "", [0]
    for _, _, t in asr_segs:
        asr_norm += norm_map(t)[0]
        bounds.append(len(asr_norm))
    old_norm, old_idx = norm_map(old)
    blocks = solid_blocks(matching_blocks(asr_norm, old_norm))
    f = mapper(blocks, len(old_norm))
    # ขอบเขตเนื้อหาในบทเก่า: จากต้นคำของจุดแรกที่ตรงกัน ถึงท้ายคำของจุดสุดท้ายที่ตรงกัน
    # (ตัดหัวกระดาษ ชื่อตอน และเส้นคั่นท้ายเรื่องออก โดยไม่ตัดกลางคำ)
    first = last = 0
    if blocks:
        first = old_idx[blocks[0][1]]
        while first > 0 and not old[first - 1].isspace():
            first -= 1
        last = old_idx[blocks[-1][1] + blocks[-1][2] - 1] + 1
        while last < len(old) and not old[last].isspace():
            last += 1
    cuts, prev = [], 0
    for k, p in enumerate(bounds):
        q = max(prev, min(len(old_norm), f(p)))
        pos = old_idx[q] if q < len(old_idx) else len(old)  # ตำแหน่งในข้อความเดิม (ก่อนตัวอักษรที่ q)
        if k == 0:
            pos = first
        elif k == len(bounds) - 1:
            pos = last
        else:
            pos = snap(old, min(max(pos, first), last), cuts[-1], last)
        pos = max(pos, cuts[-1]) if cuts else pos
        cuts.append(pos)
        prev = max(prev, q)
    out, report = [], []
    for i, (s, e, t) in enumerate(asr_segs):
        cand = re.sub(r"\s+", " ", old[cuts[i]:cuts[i + 1]]).strip()
        r = ratio(t, cand)
        use_old = bool(cand) and r >= min_ratio
        report.append((i + 1, s, round(r, 3), "old" if use_old else "asr"))
        out += split_short(s, e, cand if use_old else t, max_sec if use_old else 0, max_chars)
    return out, report


def write(out_path, segs, report):
    out_path = pathlib.Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(f"{i+1}\n{ts(s)} --> {ts(e)}\n{t}\n" for i, (s, e, t) in enumerate(segs)), encoding="utf-8")
    out_path.with_suffix(".align.tsv").write_text(
        "idx\tstart\tsimilarity\tsource\n" + "".join(f"{i}\t{ts(s)}\t{r}\t{src}\n" for i, s, r, src in report), encoding="utf-8")


def summary(name, report, n_out):
    asr = [r for r in report if r[3] == "asr"]
    avg = sum(r[2] for r in report) / max(1, len(report))
    return f"{name}: ช่วงเดิม {len(report)} → บรรทัด {n_out} | ใช้บทเก่า {len(report)-len(asr)} คงข้อความเครื่อง {len(asr)} | ความเหมือนเฉลี่ย {avg:.2f}"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--asr"); ap.add_argument("--old"); ap.add_argument("--out")
    ap.add_argument("--asr-dir"); ap.add_argument("--old-dir"); ap.add_argument("--out-dir")
    ap.add_argument("--min-ratio", type=float, default=0.5, help="ความเหมือนขั้นต่ำที่จะใช้ข้อความบทเก่าแทนข้อความเครื่อง")
    ap.add_argument("--max-sec", type=float, default=0, help="แบ่งเป็นบรรทัดสั้นไม่เกินกี่วินาที (0 = ไม่แบ่ง)")
    ap.add_argument("--max-chars", type=int, default=60, help="ตัวอักษรสูงสุดต่อบรรทัดเมื่อแบ่ง")
    a = ap.parse_args()
    jobs = []
    if a.asr_dir:
        for old in sorted(pathlib.Path(a.old_dir).glob("[0-9][0-9][0-9].txt")):
            asr = pathlib.Path(a.asr_dir) / f"{old.stem}.srt"
            if asr.exists():
                jobs.append((asr, old, pathlib.Path(a.out_dir) / f"{old.stem}.srt"))
    else:
        jobs.append((pathlib.Path(a.asr), pathlib.Path(a.old), pathlib.Path(a.out)))
    for asr, old, out in jobs:
        segs, report = align(parse_srt(asr.read_text(encoding="utf-8")), old.read_text(encoding="utf-8"),
                             a.min_ratio, a.max_sec, a.max_chars)
        write(out, segs, report)
        print(summary(out.stem, report, len(segs)))


if __name__ == "__main__":
    main()
