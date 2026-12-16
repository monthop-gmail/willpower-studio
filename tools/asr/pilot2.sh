#!/bin/sh
# รอบนำร่องรอบ 2 (หลังแก้ตัวตรวจวนซ้ำเป็น TIS-620): เทียบ 3 โมเดลกับไฟล์ชุดเดิม เสียงเดิม ไม่ใช้ prompt
cd "$(dirname "$0")"
P="audio/p2_018.mp3 audio/p2_022.mp3 audio/p2_023.mp3 audio/p2_041.mp3 audio/p2_044.mp3"
X="audio/p2_001.mp3 audio/p2_002.mp3 audio/p2_004.mp3 audio/p1_001.opus audio/p1_002.opus audio/p1_004.opus"
OT=iapp/OpenThai2.1-ASR-Offline-20261212
./run.sh ot5 $P $X --model $OT --out out/r2_openthai_b5 --beams 5
./run.sh oa  $P $X --model openai/whisper-large-v3 --out out/r2_oa
./run.sh th  $P $X --model biodatlab/whisper-th-large-v3-combined --out out/r2_th
./run.sh ot1 $P    --model $OT --out out/r2_openthai_b1 --beams 1
echo PILOT2_DONE
