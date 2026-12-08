---
title: Spectra-Web Recognizer
emoji: 🧪
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# Spectra-Web recognizer (shared cloud build, ModelScope studio)

Chemical structure screenshot → SMILES, used by the shared recognizer channel of the
[Spectra-Web NMR Workbench](https://nmr.chemspectra.top).

- `POST /predict`: `{"image": "<base64 PNG>"}` → `{"smiles": "...", "confidence": 0.98}`
- `GET /health`: health check
- SDK: Docker, listening on `0.0.0.0:7860` (the ModelScope health-check port)
- Model weights are downloaded from the `hf-mirror.com` mirror (DECIMER 2.8.0)
