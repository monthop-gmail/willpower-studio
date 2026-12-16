#!/bin/sh
# รัน ASR ใน container (root) แล้วคืนสิทธิ์ไฟล์ผลลัพธ์ให้ผู้ใช้ — ใช้: ./run.sh NAME ARGS...
name=$1; shift
cd "$(dirname "$0")"
docker run --rm --gpus all --name "willpower-asr-$name" -e HF_HOME=/work/hf-cache -v "$PWD":/work willpower-asr:local "$@"
rc=$?
docker run --rm -v "$PWD":/work --entrypoint chown willpower-asr:local -R "$(id -u):$(id -g)" /work/out /work/hf-cache
exit $rc
