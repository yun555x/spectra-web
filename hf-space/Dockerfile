FROM python:3.11-slim

# System libraries for OpenCV (missing libxcb.so.1 or libGL.so.1 crashes recognition)
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgl1 \
        libglib2.0-0 \
        libxcb1 \
        libxcb-shm0 \
        libxcb-render0 \
        libxcb-xfixes0 \
        libxrender1 \
        libxext6 \
        libsm6 \
        libice6 \
        libxkbcommon-x11-0 \
        libdbus-1-3 \
        libxtst6 \
        libxi6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Weights are baked in (DECIMER normally downloads from zenodo.org, unreachable here):
# with PYSTOW_HOME=/app/models, pystow.join("DECIMER-V2") resolves to /app/models/DECIMER-V2
ENV PIP_NO_CACHE_DIR=1 \
    PYSTOW_HOME=/app/models \
    MPLCONFIGDIR=/tmp/mpl \
    TF_CPP_MIN_LOG_LEVEL=2

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .
COPY models /app/models

EXPOSE 7860

# ModelScope probes port 7860; one worker, because the DECIMER model is about 1 GB
# and extra workers would load it again
CMD ["gunicorn", "-b", "0.0.0.0:7860", "-w", "1", "--threads", "4", "-t", "300", "app:app"]
