# Spectra-Web self-hosted image (Render / Railway / any Docker-capable server or NAS)
# Scope: the website only (NMR prediction and CDXML export).
# Screenshot recognition needs decimer_service.py separately (TensorFlow, large image);
# point DECIMER_REMOTE_URL at it.
FROM node:22-slim

WORKDIR /app

COPY . .
RUN npm install --omit=dev

ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.js"]
