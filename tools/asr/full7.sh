#!/bin/sh
# ถอดทั้งชุดแบบบรรทัดสั้น (--max-seg 7) สำหรับงานฟังตรวจ — โฟลเดอร์ใหม่ ไม่ทับชุด 15 วินาที
cd "$(dirname "$0")"
./run.sh full7 $(ls audio/p2_*.mp3 | sort) --model iapp/OpenThai2.1-ASR-Offline-20261212 --beams 1 --max-seg 7 --out out/full_openthai_seg7 --skip-existing
echo FULL7_DONE
