# Spectra-Web 自托管镜像（用于部署到任意支持 Docker 的平台：Render / Railway / 自有服务器 / NAS）
# 说明：本镜像仅包含网站服务（NMR 预测 + CDXML 导出）。
# 截屏识别需另跑 decimer_service.py（TensorFlow，镜像较大），可用 DECIMER_REMOTE_URL 指向它。
FROM node:22-slim

WORKDIR /app

COPY . .
RUN npm install --omit=dev

ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.js"]
