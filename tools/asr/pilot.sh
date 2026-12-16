#!/bin/sh
# รอบนำร่องตามสเปก: 2 โมเดล × (เสียงเดิม / ลดเสียงรบกวน) บน 5 ตอน, part1 เทียบ part2 ตอน 1 2 4, และลองส่งรายการคำศัพท์
cd "$(dirname "$0")"
P="audio/p2_018.mp3 audio/p2_022.mp3 audio/p2_023.mp3 audio/p2_041.mp3 audio/p2_044.mp3"
X="audio/p2_001.mp3 audio/p2_002.mp3 audio/p2_004.mp3 audio/p1_001.opus audio/p1_002.opus audio/p1_004.opus"
TH=biodatlab/whisper-th-large-v3-combined
OA=openai/whisper-large-v3
./run.sh th   $P $X --model $TH --out out/th
./run.sh oa   $P $X --model $OA --out out/oa
./run.sh thdn $P $X --model $TH --out out/th_denoise --denoise
./run.sh oadn $P    --model $OA --out out/oa_denoise --denoise
./run.sh thpr $P    --model $TH --out out/th_prompt --prompt-file glossary.txt
./run.sh oapr $P    --model $OA --out out/oa_prompt --prompt-file glossary.txt
echo PILOT_DONE
