#!/bin/sh
# รันทั้งชุดด้วยเครื่องมือที่เลือกจากรอบนำร่อง (OpenThai2.1 ASR Offline, greedy) เรียงตอน 001–200 รันซ้ำได้ ข้ามไฟล์ที่เสร็จแล้ว
cd "$(dirname "$0")"
./run.sh full $(ls audio/p2_*.mp3 | sort) --model iapp/OpenThai2.1-ASR-Offline-20261212 --beams 1 --out out/full_openthai --skip-existing
echo FULL_DONE
