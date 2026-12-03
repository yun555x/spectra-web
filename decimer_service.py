# -*- coding: utf-8 -*-
"""
DECIMER 图像识别微服务（可选组件）
化学结构式截图 -> SMILES

安装（建议在独立虚拟环境中，模型约 1 GB）:
    pip install decimer-image-transformer flask

启动:
    python decimer_service.py        # 监听 127.0.0.1:5001

接口:
    POST /predict   {"image": "<base64 PNG>"}  ->  {"smiles": "...", "confidence": ...}

备选方案：可将本文件替换为 MolScribe (pip install molscribe) 或 OSRA 命令行封装，
接口约定不变即可，Node 端 /api/recognize 无需改动。
"""
import base64
import io
import os

from flask import Flask, jsonify, request

app = Flask(__name__)


# 允许浏览器直连（在线版「共享识别服务」会从前端直接 POST 到本服务）
@app.after_request
def _allow_cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return resp


_predictor = None


def get_predictor():
    global _predictor
    if _predictor is None:
        from DECIMER import predict_SMILES  # decimer-image-transformer
        _predictor = predict_SMILES
    return _predictor


@app.route("/predict", methods=["POST", "OPTIONS"])
def predict():
    if request.method == "OPTIONS":
        return ("", 204)
    data = request.get_json(force=True, silent=True) or {}
    image_b64 = data.get("image")
    if not image_b64:
        return jsonify({"error": "missing image"}), 400
    try:
        raw = base64.b64decode(image_b64.split(",")[-1])
        path = os.path.join(os.path.dirname(__file__), "_tmp_upload.png")
        with open(path, "wb") as f:
            f.write(raw)
        predict_smiles = get_predictor()
        # decimer 2.x 返回 (smiles, tokens, confidence 数组)
        result = predict_smiles(path)
        smiles = result[0] if isinstance(result, (tuple, list)) else result
        conf = None
        if isinstance(result, (tuple, list)) and len(result) > 2 and result[2] is not None:
            try:
                vals = list(result[2])
                conf = sum(vals) / len(vals) if vals else None
            except TypeError:
                conf = float(result[2])
        return jsonify({"smiles": smiles, "confidence": conf})
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": str(e)}), 500


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    # 默认仅本机可访问；容器/局域网部署时通过环境变量 HOST=0.0.0.0 放开
    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 5001)))
