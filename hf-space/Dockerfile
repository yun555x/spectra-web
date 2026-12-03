FROM python:3.11-slim

# OpenCV / 图像处理需要的系统库（缺 libxcb.so.1、libGL.so.1 会导致识别时崩溃）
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

# 权重内置（DECIMER 默认去 zenodo.org 下载，国内不可达）：
# PYSTOW_HOME 指向 /app/models 后，pystow.join("DECIMER-V2") 即 /app/models/DECIMER-V2
ENV PIP_NO_CACHE_DIR=1 \
    PYSTOW_HOME=/app/models \
    MPLCONFIGDIR=/tmp/mpl \
    TF_CPP_MIN_LOG_LEVEL=2

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .
COPY models /app/models

EXPOSE 7860

# 魔搭创空间的健康检查探 7860 端口；1 个 worker：DECIMER 模型约 1 GB，避免多进程重复加载
CMD ["gunicorn", "-b", "0.0.0.0:7860", "-w", "1", "--threads", "4", "-t", "300", "app:app"]
