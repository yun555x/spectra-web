---
title: Spectra-Web Recognizer
emoji: 🧪
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# Spectra-Web 识别服务（云端共享版 · ModelScope 创空间）

化学结构式截图 → SMILES，供 [波谱分析工作台](https://spectra-workbench.app.workbuddy.host/) 的「共享识别服务」调用。

- `POST /predict`：`{"image": "<base64 PNG>"}` → `{"smiles": "...", "confidence": 0.98}`
- `GET /health`：健康检查
- SDK：Docker，监听 `0.0.0.0:7860`（魔搭健康检查端口）
- 模型权重经 `hf-mirror.com` 镜像下载（DECIMER 2.8.0）
