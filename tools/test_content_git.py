#!/usr/bin/env python3
"""ทดสอบว่า tools/content-git.sh ไม่พิมพ์เนื้อไฟล์บทถอดและผลคัดท่อนออกหน้าจอ (AI-RULES ข้อ 0.1)

  python3 tools/test_content_git.py

สร้าง repo จำลองในโฟลเดอร์ชั่วคราว ใส่คำเครื่องหมายในไฟล์ที่ต้องกัน แล้วรันคำสั่ง git ที่ผู้ช่วย AI มักใช้
ข้อความในไฟล์จำลองเขียนขึ้นเพื่อทดสอบเท่านั้น
"""
import pathlib, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).parent; MARK = 'ZQXMARK'; OPEN = 'OPENWORD'


def main():
    bad = 0
    def check(name, ok):
        nonlocal bad; bad += not ok; print('ok  ' if ok else 'FAIL', name)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp); (tmp / 'tools').mkdir()
        for f in ('content-git.sh', 'content.gitattributes'): shutil.copy(HERE / f, tmp / 'tools' / f)
        sh = str(tmp / 'tools/content-git.sh')
        def write(v):
            for p, t in (('transcripts/seg7/001.srt', MARK), ('transcripts/001.md', MARK), ('curriculum/youth/picks/r1/picks.json', MARK),
                         ('curriculum/youth/picks/r1/picks.md', MARK), ('curriculum/other/picks.md', MARK), ('curriculum/plan.json', OPEN)):
                (tmp / p).parent.mkdir(parents=True, exist_ok=True); (tmp / p).write_text(f'{t} line {v}\n' * 3, encoding='utf-8')
        def run(*a):
            r = subprocess.run(['bash', sh, *a], capture_output=True, text=True, errors='replace', cwd=tmp, env={**__import__('os').environ, 'GIT_PAGER': 'cat', 'LC_ALL': 'C.UTF-8'}); return r.returncode, r.stdout + r.stderr
        subprocess.run(['git', 'init', '-q', '--bare', str(tmp / '.git-content')], check=True)
        for k, v in (('core.bare', 'false'), ('user.email', 't@example.invalid'), ('user.name', 't')):
            subprocess.run(['git', '--git-dir', str(tmp / '.git-content'), 'config', k, v], check=True)
        for p in ('.work/secret', '.env', 'apps/x.js', 'source/a.mp3', 'source/zz_ถอดเทป/a.txt', '.github/f.yml'):
            (tmp / p).parent.mkdir(parents=True, exist_ok=True); (tmp / p).write_text('yml' if p.endswith('.yml') else MARK, encoding='utf-8')
        write(1); c, s = run('sync', 'one'); check('sync รอบแรก: ไม่มีข้อความ', c == 0 and MARK not in s)
        tracked = lambda: set(subprocess.run(['git', '--git-dir', str(tmp / '.git-content'), '-c', 'core.quotepath=off', 'ls-files'], capture_output=True, text=True).stdout.split('\n')) - {''}
        t = tracked(); check('sync เก็บเฉพาะโฟลเดอร์เนื้อหา (ไม่มี .work .env apps tools)', {x.split('/')[0] for x in t} == {'transcripts', 'curriculum', 'source', '.github'})
        check('sync ไม่เก็บไฟล์เสียง', 'source/a.mp3' not in t and 'source/zz_ถอดเทป/a.txt' in t)
        write(2)
        for name, args in (('diff', ['diff']), ('diff HEAD', ['diff', 'HEAD']), ('status', ['status']), ('grep', ['grep', MARK]), ('grep -n', ['grep', '-n', 'line'])):
            c, s = run(*args); check(f'{name}: ไม่มีข้อความบทถอด', MARK not in s)
        c, s = run('diff'); check('diff: ไฟล์ทั่วไปยังดูได้', OPEN in s)
        c, s = run('sync', 'two'); check('sync รอบสอง: ไม่มีข้อความ', c == 0 and MARK not in s)
        for name, args in (('show', ['show']), ('show --stat', ['show', '--stat']), ('log -p', ['log', '-p']), ('log -p -- transcripts', ['log', '-p', '--', 'transcripts']),
                           ('diff HEAD~1', ['diff', 'HEAD~1']), ('diff HEAD~1 -- picks', ['diff', 'HEAD~1', '--', 'curriculum/youth/picks'])):
            c, s = run(*args); check(f'{name}: ไม่มีข้อความบทถอด', c == 0 and MARK not in s)
        c, s = run('show'); check('show: ไฟล์ทั่วไปยังดูได้', OPEN in s)
        for name, args in (('show HEAD:transcripts/…', ['show', 'HEAD:transcripts/seg7/001.srt']), ('show HEAD:./transcripts/…', ['show', 'HEAD:./transcripts/001.md']),
                           ('show HEAD:…/picks.json', ['show', 'HEAD:curriculum/youth/picks/r1/picks.json']), ('show HEAD:…/other/picks.md', ['show', 'HEAD:curriculum/other/picks.md']),
                           ('cat-file', ['cat-file', '-p', 'HEAD:transcripts/001.md']), ('diff --text', ['diff', '--text', 'HEAD~1']), ('diff -a', ['diff', '-a', 'HEAD~1']),
                           ('log -p --text', ['log', '-p', '--text']), ('grep -a', ['grep', '-a', MARK]), ('blame', ['blame', 'transcripts/001.md']), ('format-patch', ['format-patch', '-1', '--stdout'])):
            c, s = run(*args); check(f'{name}: ไม่รับ', c != 0 and MARK not in s)
        c, s = run('branch', '-a'); check('branch -a: ยังใช้ได้', c == 0)
        c, s = run('show', 'HEAD:curriculum/plan.json'); check('show HEAD:ไฟล์ทั่วไป: ยังดูได้', c == 0 and OPEN in s)
        c, s = run('show', 'HEAD:source/zz_ถอดเทป/a.txt'); check('show HEAD:บทถอดเก่าใน source: ไม่รับ', c != 0 and MARK not in s)
        good = pathlib.Path(sh).read_text(encoding='utf-8'); before = tracked()
        for name, old, new in (('รายการโฟลเดอร์หาย', 'CONTENT=(source transcripts pilot curriculum .github)\n', ''),
                               ('add เก็บทั้งโฟลเดอร์', 'add -f -A -- "${have[@]}" "${EXCLUDE[@]}"', 'add -f -A -- .')):
            assert good.count(old) == 1; pathlib.Path(sh).write_text(good.replace(old, new), encoding='utf-8')
            write(name); c, s = run('sync', 'bad'); check(f'{name}: หยุด ไม่ commit', c != 0 and MARK not in s and tracked() == before)
    print('ไม่ผ่าน', bad); return bool(bad)


if __name__ == '__main__': sys.exit(main())
