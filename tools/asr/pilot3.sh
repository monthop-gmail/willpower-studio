#!/bin/sh
# รอบนำร่องรอบ 3: บรรทัดสั้นสำหรับงานฟังตรวจ — OpenThai greedy ที่ max-seg 7, 5, 10 (ตัดที่จุดเสียงเบา)
cd "$(dirname "$0")"
P="audio/p2_018.mp3 audio/p2_022.mp3 audio/p2_023.mp3 audio/p2_041.mp3 audio/p2_044.mp3"
OT=iapp/OpenThai2.1-ASR-Offline-20261212
for m in 7 5 10; do ./run.sh seg$m $P --model $OT --beams 1 --max-seg $m --out out/r3_seg$m; done
echo PILOT3_DONE
