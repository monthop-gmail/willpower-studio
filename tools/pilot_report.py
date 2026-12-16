#!/usr/bin/env python3
"""สรุปผลรอบนำร่อง: CER ต่อตอนต่อชุดการรัน เทียบบทอ้างอิง

  python3 tools/pilot_report.py pilot/reference pilot/runs > pilot/report.md

pilot/runs/<ชุด>/ มีไฟล์ p2_NNN.txt (part2) หรือ p1_NNN.txt (part1) และ runs.jsonl จาก transcribe.py
"""
import json, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from cer import levenshtein, load, norm  # noqa: E402

ref_dir, runs_dir = map(pathlib.Path, sys.argv[1:3])
refs = {p.stem: norm(load(p)) for p in sorted(ref_dir.glob("*.txt"))}
runs = sorted(d for d in runs_dir.iterdir() if d.is_dir())
cols = sorted({f.stem for d in runs for f in d.glob("p*_*.txt") if f.stem.split("_")[1] in refs},
              key=lambda s: (s.split("_")[1], s))

print("| ชุด | " + " | ".join(cols) + " | เฉลี่ย 5 ตอนนำร่อง | เวลา/ชม.เสียง | ช่วงวนซ้ำ (แก้ได้/ไม่ได้) |")
print("|---" * (len(cols) + 4) + "|")
for d in runs:
    cells, pilot = [], []
    for c in cols:
        f = d / f"{c}.txt"
        if not f.exists():
            cells.append("—")
            continue
        r = refs[c.split("_")[1]]
        cer = levenshtein(r, norm(load(f))) / len(r)
        cells.append(f"{cer:.1%}")
        if c.startswith("p2_") and c.split("_")[1] in {"018", "022", "023", "041", "044"}:
            pilot.append(cer)
    recs = [json.loads(l) for l in (d / "runs.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()] \
        if (d / "runs.jsonl").exists() else []
    mins = sum(r["audio_min"] for r in recs) or 1
    secs = sum(r["sec"] for r in recs)
    rt = sum(r.get("retried", 0) for r in recs)
    fl = sum(r.get("failed", 0) for r in recs)
    avg = f"**{sum(pilot)/len(pilot):.1%}**" if pilot else "—"
    print(f"| {d.name} | " + " | ".join(cells) + f" | {avg} | {secs/mins*60/60:.1f} นาที | {rt-fl}/{fl} |")
