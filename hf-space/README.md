---
title: Spectra-Web Recognizer
emoji: 🧪
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
short_description: Structure screenshot to SMILES for the Spectra-Web workbench
---

# Spectra-Web recognizer

Turns a chemical structure screenshot into a SMILES string. It serves the screenshot-recognition
channel of the [Spectra-Web: NMR Platform](https://nmr.chemspectra.top) and can be used on its own
through the HTTP API below.

- `POST /predict` with `{"image": "<base64 PNG>"}` returns `{"smiles": "...", "confidence": 0.98}`
- `GET /health` returns `{"status": "ok", "model": "ready" | "cold", "backend": "decimer"}`
- Docker SDK, listening on `0.0.0.0:7860`
- Model: DECIMER 2.8.0, weights fetched at image build time and cached under `/app/models`

The first request after a cold start loads the model and takes 40–60 s. A warm container answers in
2–5 s on CPU.

Deployment notes for using this service as the recognizer of a mirror running outside mainland China
are in [`docs/OVERSEAS-MIRROR.md`](../docs/OVERSEAS-MIRROR.md). Scripts that publish to the
ModelScope studio live in `modelscope/`.
