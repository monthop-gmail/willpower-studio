#!/usr/bin/env python3
"""วัด character error rate (CER) ของผลถอดเสียงเทียบบทถอดอ้างอิง (ตามสเปก รอบนำร่อง ข้อ 3)

  python3 tools/cer.py REF HYP [--examples 10]
  python3 tools/cer.py --dir pilot/reference pilot/<tool>      # เทียบทั้งโฟลเดอร์ (NNN.txt หรือ NNN.srt ตามชื่อตอน)

ก่อนเทียบ: ตัดเวลาและเลขลำดับของ SRT, ตัดช่องว่าง เครื่องหมาย และ [ฟังไม่ชัด], เลขไทยเป็นเลขอารบิก
ภาษาไทยไม่เว้นวรรคคำ จึงใช้ CER ไม่ใช้ WER
บทถอดเก่าบางฉบับเรียบเรียงภาษาแล้ว ค่านี้จึงใช้เปรียบเทียบระหว่างเครื่องมือ ไม่ใช่ความถูกต้องสัมบูรณ์
"""
import argparse, difflib, pathlib, re, sys

THAI_DIGITS = str.maketrans("๐๑๒๓๔๕๖๗๘๙", "0123456789")
SRT_TIME = re.compile(r"^\d+\s*$|^\d\d:\d\d:\d\d[,.]\d+\s*-->.*$", re.M)


def load(path):
    t = pathlib.Path(path).read_text(encoding="utf-8-sig")
    if str(path).endswith((".srt", ".vtt")):
        t = SRT_TIME.sub("", t.replace("WEBVTT", ""))
    return t


def norm(t):
    t = t.replace("[ฟังไม่ชัด]", "").translate(THAI_DIGITS)
    t = t.replace("ํา", "ำ")  # นิคหิต+สระอา → สระอำ
    return "".join(ch for ch in t if ch.isalnum() or "\u0e00" <= ch <= "\u0e7f" and ch not in "ฯๆ๏๚๛")


def levenshtein(a, b):
    """ระยะ Levenshtein แบบ bit-parallel (Myers/Hyyrö) ใช้ int ของ Python เป็นเวกเตอร์บิต — เร็วพอสำหรับข้อความหลายหมื่นตัวอักษร"""
    try:
        from rapidfuzz.distance import Levenshtein
        return Levenshtein.distance(a, b)
    except ImportError:
        pass
    if not a:
        return len(b)
    m = len(a)
    peq = {}
    for i, ch in enumerate(a):
        peq[ch] = peq.get(ch, 0) | (1 << i)
    mask = (1 << m) - 1
    high = 1 << (m - 1)
    pv, mv, score = mask, 0, m
    for ch in b:
        eq = peq.get(ch, 0)
        xv = eq | mv
        xh = ((((eq & pv) + pv) & mask) ^ pv) | eq
        ph = mv | (~(xh | pv) & mask)
        mh = pv & xh
        if ph & high:
            score += 1
        elif mh & high:
            score -= 1
        ph = ((ph << 1) | 1) & mask
        mh = (mh << 1) & mask
        pv = mh | (~(xv | ph) & mask)
        mv = ph & xv
    return score


def examples(r, h, n, ctx=12):
    """ตัวอย่างจุดต่าง (ประมาณจาก difflib) เรียงจากช่วงที่ต่างยาวที่สุด"""
    sm = difflib.SequenceMatcher(None, r, h, autojunk=False)
    ops = [o for o in sm.get_opcodes() if o[0] != "equal"]
    ops.sort(key=lambda o: -max(o[2] - o[1], o[4] - o[3]))
    out = []
    for tag, i1, i2, j1, j2 in sorted(ops[:n], key=lambda o: o[1]):
        out.append(f"  [{tag}] …{r[max(0,i1-ctx):i1]}《{r[i1:i2]}》{r[i2:i2+ctx]}…  →  《{h[j1:j2]}》")
    return out


def compare(ref, hyp, n_ex):
    r, h = norm(load(ref)), norm(load(hyp))
    d = levenshtein(r, h)
    cer = d / max(len(r), 1)
    print(f"{pathlib.Path(hyp).name}: CER {cer:.1%}  (ระยะ {d} / อ้างอิง {len(r)} ตัวอักษร, ผลถอด {len(h)})")
    if n_ex:
        print("\n".join(examples(r, h, n_ex)))
    return cer


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ref")
    ap.add_argument("hyp")
    ap.add_argument("--dir", action="store_true", help="ref และ hyp เป็นโฟลเดอร์ จับคู่ตามเลขตอน")
    ap.add_argument("--examples", type=int, default=0, help="แสดงตัวอย่างจุดต่าง N จุด")
    a = ap.parse_args()
    if not a.dir:
        compare(a.ref, a.hyp, a.examples)
        return
    res = []
    for rf in sorted(pathlib.Path(a.ref).glob("*.txt")):
        hy = [p for ext in (".txt", ".srt") for p in [pathlib.Path(a.hyp) / (rf.stem + ext)] if p.exists()]
        if not hy:
            print(f"{rf.stem}: ไม่มีผลถอด", file=sys.stderr)
            continue
        res.append(compare(rf, hy[0], a.examples))
    if res:
        print(f"เฉลี่ย {len(res)} ตอน: CER {sum(res)/len(res):.1%}")


if __name__ == "__main__":
    main()
