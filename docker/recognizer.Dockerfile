# 识别服务镜像：把 decimer_service.py 打包成可部署到任意服务器的容器
# 构建：docker build -f docker/recognizer.Dockerfile -t spectra-recognizer .
# 运行：docker run -d -p 5001:5001 --name spectra-recognizer --restart unless-stopped spectra-recognizer
# 说明：镜像较大（TensorFlow + 模型约 1.5 GB），首次启动会自动下载识别模型（约 570 MB）
FROM python:3.11-slim

WORKDIR /app

RUN pip install --no-cache-dir decimer flask

COPY decimer_service.py ./

ENV PYTHONUNBUFFERED=1
ENV HOST=0.0.0.0
EXPOSE 5001

# 模型缓存挂载到卷，容器重建时无需重新下载
VOLUME ["/root/.data"]

CMD ["python", "decimer_service.py"]
