#!/usr/bin/env python3
"""คัดท่อนจากบทถอดเทปด้วยโมเดลภาษาบนเครื่องของทีม (ai-local) ตาม AI-RULES ข้อ 0.1

  tools/local_pick.sh --src transcripts/seg7 --episodes 001,002 --topics <หัวข้อ.json> --out curriculum/youth/picks/<รอบ>

ผู้ช่วย AI ภายนอกสั่งรันได้ แต่ต้องไม่เห็นข้อความบทถอด:
- โมเดลตอบได้แค่เลขบรรทัด หัวข้อ และคะแนน สคริปต์คัดข้อความเดิมจาก srt เอง โมเดลแต่งคำเพิ่มไม่ได้
- หน้าจอพิมพ์ผ่าน say() เท่านั้น: ชื่อช่องต้องอยู่ใน SAFE และค่าต้องเป็นตัวเลขหรือรหัส ASCII สั้น ๆ
- ข้อผิดพลาดพิมพ์แค่ชนิดและเลขตอน ไม่มี traceback ไม่มีคำตอบดิบของโมเดล
- ผลลัพธ์มีข้อความบทถอด (picks.json, picks.md) ผู้ช่วย AI ห้ามเปิด ให้คนในทีมเปิดเอง
- ห้ามส่ง num_ctx: ค่าที่ต่างจากของเครื่องทำให้โมเดลที่ทีมอื่นเปิดค้างไว้ต้องโหลดใหม่
"""
import argparse, json, os, re, subprocess, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAFE = {'event', 'episode', 'window', 'windows', 'pick', 'picks', 'topic', 'score', 'start', 'end', 'sec', 'dropped', 'failed', 'error', 'model', 'cues', 'episodes'}
WINDOW, OVERLAP = 60, 12          # บรรทัดต่อครั้ง และส่วนซ้อน กันท่อนที่คร่อมรอยต่อ
MIN_SEC, MAX_SEC, MIN_SCORE = 20, 120, 3


class Stop(Exception):
    """ข้อผิดพลาดที่ตั้งชื่อไว้เอง ชื่อเป็นรหัส ASCII พิมพ์ได้"""


def say(**kv):
    out = []
    for k, v in kv.items():
        if k not in SAFE or isinstance(v, bool) or not (isinstance(v, (int, float)) or (isinstance(v, str) and re.fullmatch(r'[A-Za-z0-9_.:/-]{1,60}', v))):
            out.append('blocked=1'); continue
        out.append(f'{k}={v}')
    print(' '.join(out), flush=True)


def quiet_hook(t, e, tb):
    code = str(e) if issubclass(t, Stop) else t.__name__
    say(event='stopped', error=code)


def clock(ms): return f'{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}'


def read_srt(path):
    out = []
    for blk in re.split(r'\n\s*\n', open(path, encoding='utf-8-sig').read().replace('\r', '').strip()):
        m = re.search(r'(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)[^\n]*\n([\s\S]*)', blk)
        if not m: continue
        g = [int(x) for x in m.groups()[:8]]
        ms = lambda a: ((g[a] * 60 + g[a + 1]) * 60 + g[a + 2]) * 1000 + g[a + 3]
        text = ' '.join(m[9].split())
        if text: out.append((ms(0), ms(4), text))
    return out


def call(host, path, body=None, timeout=300):
    req = urllib.request.Request(host + path, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=timeout) as r:   # ไม่ผ่าน proxy
        return json.load(r)


def check_local(host, model):
    if urllib.parse.urlparse(host).hostname not in ('127.0.0.1', 'localhost', '::1'): raise Stop('host_not_loopback')
    hit = [m for m in call(host, '/api/tags', timeout=20)['models'] if m['name'] == model]
    if not hit: raise Stop('model_not_installed')
    info = call(host, '/api/show', {'model': model}, 20)
    if 'cloud' in model.lower() or any(x.get('remote_host') or x.get('remote_model') for x in (hit[0], info)) or hit[0].get('size', 0) < 1e8:
        raise Stop('model_not_local')


def check_out(out, root=None):
    """ผลลัพธ์มีข้อความบทถอด: ต้องอยู่ใต้ curriculum/ ของ repo นี้ (repo public ไม่เก็บ repo เนื้อหาส่วนตัวเก็บ) ที่อื่นไม่รับ
    เดิมรับทุกที่นอก repo นี้ จึงเขียนลง repo public ตัวอื่นที่อยู่ข้างกันได้ · LOCAL_PICK_TEST_ROOT ใช้ในชุดทดสอบเท่านั้น"""
    root = os.path.realpath(root or os.environ.get('LOCAL_PICK_TEST_ROOT') or ROOT); out = os.path.realpath(out)
    if not out.startswith(os.path.join(root, 'curriculum') + os.sep): raise Stop('out_not_in_curriculum')
    if subprocess.run(['git', '-C', root, 'check-ignore', '-q', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode != 0: raise Stop('out_not_ignored')
    if os.path.exists(os.path.join(out, 'picks.json')): raise Stop('out_exists')
    os.makedirs(out, mode=0o700, exist_ok=True)
    return out


PROMPT = '''คุณช่วยทีมงานคัดช่วงคำสอนจากบทถอดเสียงธรรมบรรยาย เพื่อให้คนอายุไม่เกิน 30 ปีฟัง

หัวข้อ
{topics}

บทถอดเสียง (แต่ละบรรทัดขึ้นต้นด้วยเลขบรรทัด)
{lines}

เลือกช่วงบรรทัดที่ต่อเนื่องกันซึ่งพูดตรงหัวข้อข้างบนอย่างชัดเจน และฟังเข้าใจได้เองโดยไม่ต้องฟังส่วนอื่น
- from คือเลขบรรทัดแรก to คือเลขบรรทัดสุดท้าย ช่วงหนึ่งยาวราว 5 ถึง 20 บรรทัด เริ่มและจบให้ครบความ
- topic คือเลขหัวข้อ score คือ 1 ถึง 5 (5 = ตรงหัวข้อมากและครบความในตัว 3 = พอใช้ 1 = แค่เฉียด)
- การประกาศ ทักทาย เล่าเรื่องทั่วไป หรืออธิบายวิธีการที่ไม่ตรงหัวข้อ ไม่ต้องเลือก
- ถ้าไม่มีช่วงที่ตรง ให้ตอบ picks เป็นรายการว่าง ไม่ต้องฝืนเลือก'''


def ask(host, model, topics, cues, base):
    i = {'type': 'integer'}
    schema = {'type': 'object', 'required': ['picks'], 'properties': {'picks': {'type': 'array', 'maxItems': 6, 'items': {
        'type': 'object', 'required': ['from', 'to', 'topic', 'score'], 'properties': {'from': i, 'to': i, 'topic': i, 'score': i}}}}}
    text = PROMPT.format(topics='\n'.join(f"{t['no']}. {t['title']}" for t in topics), lines='\n'.join(f'{base + k}: {c[2]}' for k, c in enumerate(cues)))
    r = call(host, '/api/chat', {'model': model, 'stream': False, 'think': False, 'format': schema, 'options': {'temperature': 0, 'num_predict': 600},
                                 'messages': [{'role': 'user', 'content': text}]})
    return json.loads(r['message']['content'])['picks']


def valid(p, lo, hi, nos, cues):
    try: a, b, t, s = (int(p[k]) for k in ('from', 'to', 'topic', 'score'))
    except (KeyError, TypeError, ValueError): return None
    if not (lo <= a <= b < hi and t in nos and MIN_SCORE <= s <= 5): return None
    if not MIN_SEC * 1000 <= cues[b][1] - cues[a][0] <= MAX_SEC * 1000: return None
    return {'from': a, 'to': b, 'topic': t, 'score': s}


def pick_episode(host, model, topics, ep, cues):
    nos = {t['no'] for t in topics}; found = []; dropped = failed = 0
    starts = list(range(0, max(1, len(cues) - OVERLAP), WINDOW - OVERLAP))
    for w, lo in enumerate(starts, 1):
        part = cues[lo:lo + WINDOW]
        try: raw = ask(host, model, topics, part, lo)
        except Exception as e:                       # ชนิดของข้อผิดพลาดเท่านั้น ข้อความใน e อาจมีคำตอบดิบ
            failed += 1; say(event='window_failed', episode=ep, window=w, error=type(e).__name__); continue
        for p in raw if isinstance(raw, list) else []:
            v = valid(p, lo, lo + len(part), nos, cues)
            if v: found.append(v)
            else: dropped += 1
    keep = []
    for p in sorted(found, key=lambda p: (-p['score'], p['from'])):       # ช่วงที่ทับกันเก็บคะแนนสูงสุด
        if all(p['to'] < q['from'] or p['from'] > q['to'] for q in keep): keep.append(p)
    return sorted(keep, key=lambda p: p['from']), len(starts), dropped, failed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True); ap.add_argument('--episodes', required=True); ap.add_argument('--topics', required=True)
    ap.add_argument('--out', required=True); ap.add_argument('--host', default='http://127.0.0.1:11434'); ap.add_argument('--model', default='qwen3.5:9b')
    o = ap.parse_args(); eps = o.episodes.split(',')
    if not all(re.fullmatch(r'[0-9A-Za-z_-]{1,20}', e) for e in eps): raise Stop('bad_episode_code')
    t = json.load(open(o.topics, encoding='utf-8')); t = t['topics'] if isinstance(t, dict) else t
    topics = [{'no': int(x['no']), 'title': x['title']} for x in t]
    check_local(o.host, o.model); out = check_out(o.out)
    if os.environ.get('LOCAL_PICK_TEST_ROOT'): say(event='test_root')
    say(event='start', model=o.model, episodes=len(eps))
    titles = {x['no']: x['title'] for x in topics}; res = []; bad = 0
    for ep in eps:
        t0 = time.time()
        try: cues = read_srt(os.path.join(o.src, ep + '.srt'))
        except (OSError, UnicodeError) as e: bad += 1; say(event='episode_failed', episode=ep, error=type(e).__name__); continue
        keep, wins, dropped, failed = pick_episode(o.host, o.model, topics, ep, cues); bad += failed
        for n, p in enumerate(keep, 1):
            seg = cues[p['from']:p['to'] + 1]; code = f'{ep}-{n:02}'
            res.append({'pick': code, 'episode': ep, 'topic': p['topic'], 'topic_title': titles[p['topic']], 'score': p['score'],
                        'start_ms': seg[0][0], 'end_ms': seg[-1][1], 'transcript': '\n'.join(c[2] for c in seg)})
            say(pick=code, topic=p['topic'], score=p['score'], start=clock(seg[0][0]), end=clock(seg[-1][1]), sec=round((seg[-1][1] - seg[0][0]) / 1000))
        say(event='episode_done', episode=ep, cues=len(cues), windows=wins, picks=len(keep), dropped=dropped, failed=failed, sec=round(time.time() - t0))
    label = 'คัดโดย AI บนเครื่องของทีม ยังไม่มีคนตรวจ ข้อความเป็นบทถอดเสียงอัตโนมัติ ให้ยึดเสียงเป็นหลัก'
    os.umask(0o077)
    with open(f'{out}/picks.json', 'w', encoding='utf-8') as f: json.dump({'label': label, 'model': o.model, 'picks': res}, f, ensure_ascii=False, indent=2)
    with open(f'{out}/picks.md', 'w', encoding='utf-8') as f:
        f.write(f'# ท่อนที่คัด\n\n{label}\n\n**ห้ามเปิดหรือวางไฟล์นี้ใน AI ภายนอก (AI-RULES ข้อ 0.1)**\n')
        for r in res:
            f.write(f"\n## {r['pick']} · {clock(r['start_ms'])}–{clock(r['end_ms'])} · คะแนน {r['score']}\n\nหัวข้อ {r['topic']}: {r['topic_title']}\n\n{r['transcript']}\n\nตรงหัวข้อไหม: [ ] ตรง [ ] ไม่ตรง · ขอบเขต: [ ] ครบความ [ ] ขาดหรือเกิน\n")
    say(event='done', picks=len(res), failed=bad)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.excepthook = quiet_hook
    sys.exit(main())
