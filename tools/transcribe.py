#!/usr/bin/env python3
"""ถอดเสียงไทยเป็น SRT + ข้อความล้วน ด้วยโมเดล Whisper ที่รันบนเครื่องเอง (เซิร์ฟเวอร์ GPU ของทีม) — ไม่ส่งเสียงออกนอกเครื่อง

  python3 transcribe.py AUDIO... --model openai/whisper-large-v3 --out OUTDIR [--denoise] [--prompt-file glossary.txt]

ผลต่อไฟล์: OUTDIR/<ชื่อ>.srt, OUTDIR/<ชื่อ>.txt และบรรทัดสรุปใน OUTDIR/runs.jsonl (ความยาวเสียง เวลาที่ใช้ โมเดล)
--denoise: ผ่าน ffmpeg (highpass/lowpass, afftdn, loudnorm) ก่อนถอด เพื่อเทียบกับไฟล์ตามเดิมตามสเปกรอบนำร่องข้อ 5

วิธีตัดช่วง: Silero VAD หาช่วงที่มีเสียงพูด แล้วรวมเป็นช่วงละไม่เกิน --max-seg วินาที ถอดทีละช่วงโดยไม่ให้โมเดลทำเวลาเอง
ช่วงที่พูดต่อเนื่องยาวเกิน --max-seg ตัดที่จุดเสียงเบาที่สุด ไม่ตัดกลางคำ
(Whisper ที่ฝึกเพิ่มภาษาไทยหลายตัวไม่ได้ฝึกโทเคนเวลา และการถอดไฟล์ยาวแบบต่อเนื่องมักวนซ้ำประโยคเดิม)
ช่วงที่ผลถอดวนซ้ำ (บีบอัดได้มากผิดปกติ) จะถอดใหม่ด้วย repetition penalty ถ้ายังซ้ำ ใส่ [ฟังไม่ชัด] และนับไว้ใน runs.jsonl
"""
import argparse, json, pathlib, subprocess, time, zlib

import numpy as np
import torch

SR = 16000
DENOISE = "highpass=f=80,lowpass=f=7500,afftdn=nf=-25,loudnorm=I=-18:TP=-2"


def load_audio(path, denoise):
    af = ["-af", DENOISE] if denoise else []
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), *af, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def ts(t):
    ms = int(round(t * 1000))
    return f"{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d},{ms%1000:03d}"


def quiet_point(wav, lo, hi, frame=0.02):
    """เวลา (วินาที) ของจุดที่เสียงเบาที่สุดในช่วง lo..hi วัดพลังงานทีละ 20 ms — ใช้เป็นจุดตัดเมื่อพูดต่อเนื่องยาวเกินกำหนด
    เพื่อไม่ตัดกลางคำ (ระหว่างคำหรือพยางค์เสียงจะเบาลงชั่วขณะ แม้ VAD ไม่ถือว่าเป็นช่วงเงียบ)"""
    a, b, n = int(lo * SR), min(int(hi * SR), len(wav)), int(frame * SR)
    if b - a < 2 * n:
        return hi
    x = wav[a:a + (b - a) // n * n].astype(np.float64).reshape(-1, n)
    return lo + (int(np.argmin((x * x).mean(axis=1))) + 0.5) * frame


def pack_segments(wav, spans, max_seg):
    """รวมช่วงเสียงพูด [(เริ่ม, จบ)] ที่อยู่ติดกันให้ยาวไม่เกิน max_seg วินาที
    ช่วงที่พูดต่อเนื่องยาวเกิน max_seg ตัดที่จุดเสียงเบาที่สุดในช่วงท้าย 45% ของความยาวที่ยอมได้"""
    segs = []
    for s, e in spans:
        while e - s > max_seg:
            cut = quiet_point(wav, s + 0.55 * max_seg, s + max_seg)
            segs.append([s, cut]); s = cut
        if segs and e - segs[-1][0] <= max_seg and s - segs[-1][1] < 1.0:
            segs[-1][1] = e
        else:
            segs.append([s, e])
    return segs


def speech_segments(wav, max_seg):
    """ช่วงเสียงพูดจาก Silero VAD รวมช่วงติดกันให้ยาวไม่เกิน max_seg วินาที (ดู pack_segments)"""
    from silero_vad import get_speech_timestamps, load_silero_vad
    vad = load_silero_vad()
    spans = get_speech_timestamps(torch.from_numpy(wav), vad, sampling_rate=SR, min_silence_duration_ms=250,
                                  speech_pad_ms=150, return_seconds=True)
    return pack_segments(wav, [(sp["start"], sp["end"]) for sp in spans], max_seg)


def repetitive(text):
    """ข้อความวนซ้ำ: วัดอัตราบีบอัดบนรหัส TIS-620 (1 ไบต์ต่อตัวอักษร) — ถ้าใช้ UTF-8 อักษรไทยทุกตัวขึ้นต้นด้วยไบต์ซ้ำกัน
    ข้อความปกติจะบีบได้ ~2 เท่าจนเกณฑ์ 2.4 แบบ Whisper จับผิดราว 3% ของช่วง (ทดสอบกับบทถอดจริง: ปกติสูงสุด 1.47, วนซ้ำ 4 รอบ 2.7)"""
    b = text.encode("tis-620", errors="replace")
    return len(b) > 60 and len(b) / len(zlib.compress(b)) > 1.8


def write_outputs(chunks, stem, out):
    srt, lines = [], []
    for c in chunks:
        text = c["text"].strip()
        if not text:
            continue
        s, e = c["timestamp"]
        srt.append(f"{len(srt)+1}\n{ts(s)} --> {ts(e)}\n{text}\n")
        lines.append(text)
    (out / f"{stem}.srt").write_text("\n".join(srt), encoding="utf-8")
    (out / f"{stem}.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return len(srt)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("audio", nargs="+")
    ap.add_argument("--model", default="openai/whisper-large-v3")
    ap.add_argument("--out", required=True)
    ap.add_argument("--denoise", action="store_true")
    ap.add_argument("--prompt-file", help="รายการคำศัพท์ (บาลี ชื่อเฉพาะ) ส่งเป็น prompt นำ")
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--beams", type=int, default=1)
    ap.add_argument("--skip-existing", action="store_true", help="ข้ามไฟล์ที่มี .srt ใน --out แล้ว (รันต่อหลังหยุดกลางทาง)")
    ap.add_argument("--max-seg", type=float, default=15.0,
                    help="ความยาวสูงสุดต่อช่วง (วินาที) ค่า 7 ได้บรรทัดสั้นตามสเปก SRT เหมาะกับงานฟังตรวจ")
    a = ap.parse_args()

    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline
    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    dev = "cuda:0" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if dev != "cpu" else torch.float32
    t0 = time.time()
    model = AutoModelForSpeechSeq2Seq.from_pretrained(a.model, dtype=dtype, low_cpu_mem_usage=True).to(dev)
    proc = AutoProcessor.from_pretrained(a.model)
    asr = pipeline("automatic-speech-recognition", model=model, tokenizer=proc.tokenizer,
                   feature_extractor=proc.feature_extractor, dtype=dtype, device=dev)
    gen = {"language": "th", "task": "transcribe", "num_beams": a.beams}
    if a.prompt_file:
        prompt = pathlib.Path(a.prompt_file).read_text(encoding="utf-8").strip()
        ids = proc.get_prompt_ids(prompt, return_tensors="pt")
        if len(ids) > 200:  # Whisper รับ prompt ได้ราวครึ่งหนึ่งของ 448 token: ตัดท้ายทิ้ง (โทเคนแรกคือ <|startofprev|>)
            print(f"prompt ยาว {len(ids)} token ตัดเหลือ 200", flush=True)
            ids = ids[:200]
        gen["prompt_ids"] = ids.to(dev)
    print(f"โหลดโมเดล {a.model} บน {dev} ใช้ {time.time()-t0:.0f} วินาที", flush=True)

    for path in map(pathlib.Path, a.audio):
        if a.skip_existing and (out / f"{path.stem}.srt").exists():
            continue
        t1 = time.time()
        wav = load_audio(path, a.denoise)
        dur = len(wav) / SR
        segs = speech_segments(wav, a.max_seg)
        clip = lambda i: {"raw": wav[int(segs[i][0] * SR):int(segs[i][1] * SR)], "sampling_rate": SR}  # pipeline แก้ dict ที่ส่งเข้าไป ต้องสร้างใหม่ทุกครั้ง
        texts = [r["text"] for r in asr([clip(i) for i in range(len(segs))], batch_size=a.batch, generate_kwargs={**gen, "max_new_tokens": 220})]
        retried = failed = 0
        for i, t in enumerate(texts):
            if repetitive(t):
                retried += 1
                t = asr(clip(i), generate_kwargs={**gen, "max_new_tokens": 220, "repetition_penalty": 1.3,
                                                   "no_repeat_ngram_size": 8})["text"]
                if repetitive(t):
                    failed += 1
                    t = "[ฟังไม่ชัด]"
                texts[i] = t
        chunks = [{"text": t, "timestamp": (s, e)} for t, (s, e) in zip(texts, segs)]
        n = write_outputs(chunks, path.stem, out)
        took = time.time() - t1
        rec = {"file": path.name, "model": a.model, "denoise": a.denoise, "prompt": bool(a.prompt_file),
               "audio_min": round(dur / 60, 2), "sec": round(took, 1), "rtf": round(took / dur, 4), "segments": n, "retried": retried, "failed": failed,
               "gpu_mem_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2) if dev != "cpu" else 0}
        with open(out / "runs.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        print(json.dumps(rec, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
