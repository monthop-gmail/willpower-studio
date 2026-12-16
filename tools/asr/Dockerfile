# ASR ไทยบนเซิร์ฟเวอร์ GPU ของทีม: ต่อยอด image ของ ComfyUI ที่มี torch cu128 รองรับการ์ด RTX 50xx อยู่แล้ว
# build:  docker build -t willpower-asr:local -f tools/asr/Dockerfile tools
FROM comfyui:local
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir "accelerate>=1.0" "silero-vad>=6"
COPY transcribe.py cer.py /app/
WORKDIR /work
ENTRYPOINT ["python", "/app/transcribe.py"]
