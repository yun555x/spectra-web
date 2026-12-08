# -*- coding: utf-8 -*-
"""
DECIMER recognizer service, Space build
The API matches the local decimer_service.py exactly:
    POST /predict  {"image": "<base64>"}  ->  {"smiles": "...", "confidence": 0.98}
    GET  /health   ->  {"status": "ok"}
"""
import base64
import io
import os

from flask import Flask, jsonify, request

app = Flask(__name__)


@app.after_request
def _allow_cors(resp):
    # the browser calls this service directly, so CORS is required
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
        path = "/tmp/_upload.png"
        with open(path, "wb") as f:
            f.write(raw)
        predict_smiles = get_predictor()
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


@app.route("/")
def index():
    return jsonify(
        {
            "service": "DECIMER structure-image recognizer",
            "usage": 'POST /predict {"image": "<base64>"}',
            "health": "/health",
        }
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 7860)))
