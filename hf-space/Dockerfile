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

# Weights live under /app/models and are fetched during the build, where the builder can
# reach zenodo.org. If that call fails the build still succeeds and the first request
# downloads them instead, which is slower but does not break the deployment.
ENV PIP_NO_CACHE_DIR=1 \
    PYSTOW_HOME=/app/models \
    MPLCONFIGDIR=/tmp/mpl \
    TF_CPP_MIN_LOG_LEVEL=2

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

RUN python -c "from decimer import DECIMER; DECIMER()" \
    || echo "weight warm-up skipped; the model will download on the first request"

EXPOSE 7860

# One worker: the model is about 1 GB, extra workers would load it again.
CMD ["gunicorn", "-b", "0.0.0.0:7860", "-w", "1", "--threads", "4", "-t", "300", "app:app"]
