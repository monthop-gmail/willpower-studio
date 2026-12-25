#!/bin/bash
# เปิดอุโมงค์ SSH ไป ai-local แล้วรัน local_pick.py (ต่อ VPN ก่อน) ค่าเครื่องอยู่ใน env ไม่เขียนลง repo
#   AI_LOCAL_SSH=<user@host> tools/local_pick.sh --src ... --episodes ... --topics ... --out ...
# ไม่รันเมื่อ GPU กำลังทำงานอื่นอยู่ (AI-RULES ข้อ 0.1 เงื่อนไข 4)
set -u
cd "$(dirname "$0")/.." || exit 1
: "${AI_LOCAL_SSH:?ตั้ง AI_LOCAL_SSH ก่อน}"
PORT=${AI_LOCAL_PORT:-21434}; SOCK=$(mktemp -u "${XDG_RUNTIME_DIR:-/tmp}/lpick.XXXXXX")
trap 'ssh -S "$SOCK" -O exit "$AI_LOCAL_SSH" 2>/dev/null' EXIT
ssh -fNM -S "$SOCK" -o BatchMode=yes -o ConnectTimeout=20 -o ExitOnForwardFailure=yes -L "127.0.0.1:$PORT:127.0.0.1:11434" "$AI_LOCAL_SSH" || { echo "event=stopped error=ssh_failed"; exit 1; }
# การ์ดที่ใช้งานมากสุดต้องไม่เกิน 20% local_pick.py ตรวจก่อนเริ่มทุกตอน แล้วหยุดเองถ้ามีงานอื่นเข้ามา (ผลของตอนที่เสร็จแล้วยังเก็บ)
GPU="ssh -S $SOCK $AI_LOCAL_SSH nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits"
python3 tools/local_pick.py --host "http://127.0.0.1:$PORT" --gpu-cmd "$GPU" "$@"
