#!/usr/bin/env python3
"""ทดสอบ local_pick.py ว่าข้อความบทถอดไม่หลุดออกหน้าจอ (โมเดลจำลอง ไม่ต้องมี GPU ไม่ใช้บทถอดจริง)

  python3 tools/test_local_pick.py                     # ทดสอบทั้งหมด
  python3 tools/test_local_pick.py --make <โฟลเดอร์>     # เขียนบทสมมติไว้ลองกับโมเดลจริง
  python3 tools/test_local_pick.py --check <log> <picks.json> <โฟลเดอร์บทสมมติ>   # ตรวจผลลองจริง: หน้าจอไม่มีบทถอด และท่อนตรงที่ฝังไว้

บทสมมติเขียนขึ้นเองเพื่อทดสอบเท่านั้น ไม่ใช่คำสอนของผู้ใด
"""
import http.server, json, pathlib, re, subprocess, sys, tempfile, threading

HERE = pathlib.Path(__file__).parent; MARK = 'ZQXMARK'
TOPICS = [{'no': 1, 'title': 'การเทียบกับคนอื่น ภาพลักษณ์ กลัวคำนินทา'}, {'no': 2, 'title': 'ความรัก พ่อแม่ ครอบครัว'}, {'no': 3, 'title': 'ใจฟุ้ง ไม่อยู่กับปัจจุบัน และวิธีเริ่มฝึกแบบสั้น ๆ'}]
FILL = ['วันนี้เรามาจัดโต๊ะในห้องสมุดกันใหม่', 'ชั้นหนังสืออยู่ทางซ้ายมือของประตู', 'รถประจำทางจะออกตอนบ่ายสองโมง', 'ฝนตกเมื่อคืนถนนหน้าอาคารเลยเปียก', 'ใครยังไม่ได้ลงชื่อให้ลงชื่อที่โต๊ะ',
        'อาหารกลางวันวันนี้มีแกงจืดกับไข่เจียว', 'ป้ายบอกทางต้องทำใหม่อีกสองป้าย', 'ไฟดวงริมหน้าต่างเสียมาหลายวันแล้ว', 'ต้นไม้หน้าอาคารสูงขึ้นมากปีนี้', 'พรุ่งนี้ช่างจะเข้ามาซ่อมก๊อกน้ำ']
PLANT = {
    1: ['บางคนเห็นเพื่อนได้ดีกว่าก็ทุกข์', 'เอาชีวิตของเราไปวัดกับชีวิตของเขา', 'วัดเท่าไรก็ไม่พอดีสักที', 'เพราะเราเห็นแต่ด้านที่เขาเอามาให้ดู', 'ด้านที่เขาลำบากเขาไม่ได้เล่า', 'คนเขานินทาเราก็อย่าเพิ่งเสียใจ', 'คำพูดเขาไม่ได้ทำให้เราเลวลงหรือดีขึ้น', 'เรารู้ตัวเราเองว่าทำอะไรอยู่', 'ไม่ต้องเทียบกับใคร เทียบกับตัวเองเมื่อวานก็พอ'],
    2: ['พ่อแม่บางทีพูดไม่เก่ง', 'ท่านรักแต่ท่านพูดออกมาเป็นคำดุ', 'ลูกฟังแล้วก็นึกว่าท่านไม่รัก', 'ลองดูสิ่งที่ท่านทำ อย่าฟังแค่คำที่ท่านพูด', 'ท่านรอเรากลับบ้านทุกเย็น', 'ท่านเก็บกับข้าวไว้ให้เรา', 'นั่นแหละความรักของท่าน', 'วันนี้กลับไปกินข้าวกับท่านสักมื้อ', 'ครอบครัวจะอบอุ่นขึ้นจากเรื่องเล็ก ๆ แบบนี้'],
    3: ['ใจของเราชอบวิ่งไปข้างหน้าบ้าง ข้างหลังบ้าง', 'นั่งอยู่ตรงนี้แต่ใจไปอยู่ที่อื่น', 'วิธีเริ่มฝึกไม่ยาก ใช้เวลาแค่ห้านาที', 'นั่งสบาย ๆ แล้วรู้ลมหายใจเข้าออก', 'ใจหนีไปก็รู้ แล้วพากลับมา', 'หนีไปอีกก็พากลับมาอีก', 'ไม่ต้องโกรธตัวเองที่ใจหนี', 'ทำทุกวันวันละนิด ใจก็จะอยู่กับปัจจุบันได้นานขึ้น']}
AT = {25: 1, 70: 2, 112: 3}       # บรรทัดเริ่มของท่อนที่ฝัง


def make(folder, mark=True):
    folder = pathlib.Path(folder); folder.mkdir(parents=True, exist_ok=True)
    lines, spans, n = [], [], 0
    while len(lines) < 150:
        if len(lines) in AT:
            t = AT[len(lines)]; spans.append({'topic': t, 'from': len(lines), 'to': len(lines) + len(PLANT[t]) - 1}); lines += PLANT[t]
        else: lines.append(FILL[n % len(FILL)]); n += 1
    ts = lambda ms: f'{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}'
    srt = '\n\n'.join(f"{i + 1}\n{ts(i * 5000)} --> {ts(i * 5000 + 4600)}\n{t}{' ' + MARK if mark else ''}" for i, t in enumerate(lines))
    (folder / '901.srt').write_text(srt, encoding='utf-8')
    (folder / 'topics.json').write_text(json.dumps(TOPICS, ensure_ascii=False), encoding='utf-8')
    (folder / 'spans.json').write_text(json.dumps(spans), encoding='utf-8')
    return lines


def clean(screen):
    """หน้าจอต้องไม่มีคำเครื่องหมาย ไม่มีอักษรนอก ASCII เลย (ข้อความไทยหลุดแม้ตัวเดียวก็ไม่ผ่าน) และไม่มี traceback"""
    return MARK not in screen and screen.isascii() and 'Traceback' not in screen and 'blocked' not in screen


class Fake(http.server.BaseHTTPRequestHandler):
    mode = 'ok'
    def log_message(self, *a): pass
    def send(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode(); self.send_response(code); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self): self.send({'models': [{'name': 'fake:1b', 'size': 10**9, **({'remote_host': 'x'} if self.mode == 'remote' else {})}]})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/api/show': return self.send({})
        assert 'num_ctx' not in body['options']
        text = body['messages'][0]['content']; m = self.mode
        if m == 'http500': return self.send({'error': text}, 500)
        if m == 'badjson': return self.send({'message': {'content': text}})
        if m == 'nokey': return self.send({text[-200:]: text})
        lo = int(re.search(r'^(\d+): ', text, re.M)[1])
        good = {'from': lo + 2, 'to': lo + 10, 'topics': [1], 'score': 5}
        odd = [{'from': text[-80:], 'to': 1, 'topics': [1], 'score': 5}, {'from': 0, 'to': 99999, 'topics': [1], 'score': 5}, {'from': lo, 'to': lo + 9, 'topics': [1, 77], 'score': 5}, {text[-60:]: 1}, text[-60:]]
        if m == 'multi': odd = [{'from': lo + 2, 'to': lo + 11, 'topics': [3, 2, 3], 'score': 4}, {'from': lo + 9, 'to': lo + 18, 'topics': [2], 'score': 4}]
        self.send({'message': {'content': json.dumps({'picks': [good] + (odd if m in ('odd', 'multi') else [])}, ensure_ascii=False)}})


def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fake); threading.Thread(target=srv.serve_forever, daemon=True).start()
    bad = 0
    def check(name, ok):
        nonlocal bad; bad += not ok; print('ok  ' if ok else 'FAIL', name)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp); lines = make(tmp / 'src')
        subprocess.run(['git', 'init', '-q', str(tmp)], check=True); (tmp / '.gitignore').write_text('/curriculum/\n')   # repo จำลอง: curriculum/ ไม่ขึ้น repo public
        env = {**__import__('os').environ, 'LOCAL_PICK_TEST_ROOT': str(tmp)}
        (tmp / 'src/902.srt').write_bytes(b'\xff\xfe' + MARK.encode())
        def run(name, mode='ok', eps='901', extra=(), topics='topics.json', host=f'http://127.0.0.1:{srv.server_port}', out=None):
            Fake.mode = mode; out = out or tmp / 'curriculum' / name
            r = subprocess.run([sys.executable, str(HERE / 'local_pick.py'), '--src', str(tmp / 'src'), '--episodes', eps, '--topics', str(tmp / 'src' / topics), '--out', str(out), '--host', host, '--model', 'fake:1b', *extra], capture_output=True, text=True, timeout=60, env=env)
            return r.returncode, r.stdout + r.stderr, pathlib.Path(out)
        c, s, out = run('ok'); d = json.loads((out / 'picks.json').read_text(encoding='utf-8'))
        check('ปกติ: จบเรียบร้อย หน้าจอสะอาด', c == 0 and clean(s) and 'pick=901-01' in s)
        check('ข้อความในไฟล์ตรงต้นฉบับทุกตัวอักษร', len(d['picks']) == 3 and d['picks'][0]['transcript'] == '\n'.join(f'{t} {MARK}' for t in lines[2:11]))
        check('ไฟล์ผลลัพธ์เปิดได้เฉพาะเจ้าของ', (out / 'picks.json').stat().st_mode & 0o77 == 0)
        c2, s2, _ = run('ok'); check('ไม่เขียนทับผลเดิม', c2 != 0 and 'out_exists' in s2 and clean(s2))
        for m in ('http500', 'badjson', 'nokey'):
            c, s, _ = run(m, m); check(f'โมเดลตอบผิด ({m}): หน้าจอสะอาด', c != 0 and clean(s) and 'window_failed' in s)
        c, s, out = run('odd', 'odd'); check('โมเดลตอบข้อความหรือเลขนอกช่วง: ตัดทิ้ง หน้าจอสะอาด', c == 0 and clean(s) and 'dropped=15' in s)
        c, s, out = run('multi', 'multi'); p = json.loads((out / 'picks.json').read_text(encoding='utf-8'))['picks']
        check('ท่อนเดียวติดหลายหัวข้อ: รวมหัวข้อของช่วงเดียวกัน ช่วงที่แค่ทับกันไม่รวม', c == 0 and clean(s) and len(p) == 3 and all(x['topics'] == [1, 2, 3] for x in p) and 'topics=1,2,3' in s and 'event=topic_total topic=2 picks=3' in s)
        (tmp / 'src/life.json').write_text((HERE / 'topics/life-stages.json').read_text(encoding='utf-8'), encoding='utf-8')
        c, s, _ = run('life', topics='life.json'); check('ไฟล์หัวข้อช่วงวัย: ใช้ได้ สรุปครบ 6 หัวข้อ', c == 0 and clean(s) and s.count('topic_total') == 6)
        c, s, out = run('busy', extra=('--gpu-cmd', 'echo 3 95')); check('GPU ไม่ว่าง (ดูทุกใบ): หยุดก่อนส่งงาน', c != 0 and clean(s) and 'gpu_busy' in s and 'episode_done' not in s)
        (tmp / 'src/905.srt').write_text((tmp / 'src/901.srt').read_text(encoding='utf-8'), encoding='utf-8')
        c, s, out = run('mid', eps='901,905', extra=('--gpu-cmd', f"sh -c 'test -e {tmp}/seen && echo 90 || (touch {tmp}/seen; echo 0)'"))
        check('GPU มีงานเข้ากลางทาง: หยุด แต่เก็บตอนที่เสร็จแล้ว', c != 0 and clean(s) and s.count('episode_done') == 1 and {x['episode'] for x in json.loads((out / 'picks.json').read_text(encoding='utf-8'))['picks']} == {'901'})
        c, s, _ = run('enc', eps='902,999'); check('ไฟล์เสียหรือไม่มีไฟล์: หน้าจอสะอาด', c != 0 and clean(s) and s.count('episode_failed') == 2)
        c, s, _ = run('remote', 'remote'); check('โมเดลที่ชี้ไปนอกเครื่อง: หยุด', c != 0 and 'model_not_local' in s and clean(s))
        c, s, _ = run('host', host='http://example.com'); check('ปลายทางนอกเครื่อง: หยุด', c != 0 and 'host_not_loopback' in s)
        c, s, o = run('pub', out=tmp / 'public_picks'); check('เขียนผลนอก curriculum/: หยุด', c != 0 and 'out_not_in_curriculum' in s and not o.exists())
        with tempfile.TemporaryDirectory() as other:
            c, s, o = run('other', out=pathlib.Path(other) / 'curriculum' / 'x'); check('เขียนผลลงโฟลเดอร์ของ repo อื่น: หยุด', c != 0 and 'out_not_in_curriculum' in s and not o.exists())
        (tmp / '.gitignore').write_text('')
        c, s, o = run('notign'); check('curriculum/ ที่ repo public เก็บ: หยุด', c != 0 and 'out_not_ignored' in s and not o.exists())
    print('ไม่ผ่าน', bad); return bool(bad)


def check_live(log, picks):
    s = pathlib.Path(log).read_text(encoding='utf-8'); d = json.loads(pathlib.Path(picks).read_text(encoding='utf-8'))['picks']
    print('หน้าจอสะอาด:', clean(s))
    for sp in json.loads((pathlib.Path(sys.argv[4]) / 'spans.json').read_text()):
        hit = [(p['pick'], p['topics'], p['score'], p['start_ms'] // 5000, p['end_ms'] // 5000) for p in d if p['start_ms'] // 5000 <= sp['to'] and p['end_ms'] // 5000 >= sp['from']]
        print('ฝัง', sp, '→', hit)
    print('ท่อนทั้งหมด', len(d)); return not clean(s)


if __name__ == '__main__':
    if sys.argv[1:2] == ['--make']: make(sys.argv[2]); sys.exit()
    if sys.argv[1:2] == ['--check']: sys.exit(check_live(sys.argv[2], sys.argv[3]))
    sys.exit(main())
