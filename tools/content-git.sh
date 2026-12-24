#!/usr/bin/env bash
# git สำหรับเนื้อหา (repo private) ใช้ .git-content คู่กับ .git ของระบบ (repo public) ในโฟลเดอร์เดียวกัน
#
#   tools/content-git.sh                 # sync: add เนื้อหาทั้งหมด → commit → push (ถ้ามี remote)
#   tools/content-git.sh sync "ข้อความ"  # sync พร้อมข้อความ commit
#   tools/content-git.sh status|log|...  # คำสั่ง git อื่น ๆ กับ repo เนื้อหา
#   tools/content-git.sh clone URL       # เครื่องใหม่: ดึงเนื้อหาลงโฟลเดอร์นี้
#
# .gitignore ของระบบเป็นแบบ allowlist ที่กันเนื้อหาไว้ จึง add ด้วย -f และกำหนดไฟล์ด้วย pathspec ข้างล่างแทน
set -euo pipefail
cd "$(dirname "$0")/.."
# ไฟล์บทถอดและผลคัดท่อนถูกทำเป็น "ไม่แสดงเนื้อหา" ในทุกคำสั่ง (tools/content.gitattributes) กันข้อความขึ้นจอของผู้ช่วย AI
G=(git --git-dir=.git-content --work-tree=. -c "core.attributesFile=$PWD/tools/content.gitattributes")
# โฟลเดอร์ที่ sync เก็บขึ้น repo เนื้อหา ห้ามลบสองบรรทัดนี้: ถ้ารายการว่าง git จะเก็บทั้งโฟลเดอร์ รวม .work ที่มีรหัสผ่าน (เคยหลุดไปกับ PR #30)
CONTENT=(source transcripts pilot curriculum .github)
EXCLUDE=(':(exclude,glob)**/*.mp4' ':(exclude,glob)**/*.wav' ':(exclude,glob)**/*.mp3' ':(exclude,glob)**/*.m4a' ':(exclude,glob)**/*.flac')
# คำสั่งที่พิมพ์เนื้อไฟล์ตรง ๆ โดยไม่ผ่านการกันข้างบน: ไม่รับ (AI-RULES ข้อ 0.1) คนในทีมที่ต้องดูให้เปิดไฟล์เอง
guard() {
  local a
  for a in "$@"; do
    case "$a" in
      --text|-a) case "$1" in diff|show|log|grep|whatchanged|stash|range-diff) echo "content-git: ไม่รับ '$a' กับ '$1' เพราะทำให้เนื้อไฟล์บทถอดถูกพิมพ์ (AI-RULES ข้อ 0.1)" >&2; exit 2 ;; esac ;;
      cat-file|--textconv|--binary|blame|annotate|archive|bundle|format-patch)
        echo "content-git: ไม่รับ '$a' เพราะพิมพ์หรือส่งออกเนื้อไฟล์บทถอดได้ (AI-RULES ข้อ 0.1)" >&2; exit 2 ;;
      *:*transcripts/*|*:*picks/*|*:*picks.json|*:*picks.md|*:*source/*ถอดเทป/*|*:*source/*-part[12]/*)      # <commit>:<ไฟล์> = พิมพ์เนื้อไฟล์ตรง ๆ
        echo "content-git: ไม่รับการเปิดไฟล์บทถอดหรือผลคัดท่อนแบบ <commit>:<ไฟล์> (AI-RULES ข้อ 0.1)" >&2; exit 2 ;;
    esac
  done
}

case "${1:-sync}" in
  clone)
    git clone -q --bare "${2:?ใส่ URL ของ repo เนื้อหา}" .git-content
    "${G[@]}" config core.bare false
    "${G[@]}" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
    "${G[@]}" config status.showUntrackedFiles no
    "${G[@]}" checkout -- .
    ;;
  sync)
    have=(); for d in "${CONTENT[@]}"; do [ -e "$d" ] && have+=("$d"); done  # ข้ามโฟลเดอร์ที่ยังไม่มี
    [ ${#have[@]} -gt 0 ] || { echo "content-git: ไม่พบโฟลเดอร์เนื้อหา ไม่ sync" >&2; exit 1; }
    "${G[@]}" add -f -A -- "${have[@]}" "${EXCLUDE[@]}"
    # ชั้นกันพลาด: ต้องไม่มีไฟล์นอกโฟลเดอร์เนื้อหาใน commit
    if "${G[@]}" diff --cached --name-only -z | tr '\0' '\n' | grep -vE "^($(IFS='|'; echo "${CONTENT[*]//./\\.}"))/" >/dev/null; then
      echo "content-git: มีไฟล์นอกโฟลเดอร์เนื้อหาในรายการที่จะ commit ไม่ sync" >&2; "${G[@]}" reset -q; exit 1
    fi
    if "${G[@]}" diff --cached --quiet; then
      echo "เนื้อหาไม่มีอะไรเปลี่ยน"
    else
      "${G[@]}" commit -q -m "${2:-อัปเดตเนื้อหา $(date +%F)}"
      "${G[@]}" log --oneline -1
    fi
    if "${G[@]}" remote get-url origin >/dev/null 2>&1; then "${G[@]}" push -q origin HEAD; else echo "(ยังไม่มี remote: commit ไว้ในเครื่อง)"; fi
    ;;
  *)
    guard "$@"
    "${G[@]}" "$@"
    ;;
esac
