# -*- coding: utf-8 -*-
"""
DECIMER recognizer service (Hugging Face Space / ModelScope studio)

API, identical to the local decimer_service.py:
    POST /predict  {"image": "<base64>"}  ->  {"smiles": "...", "confidence": 0.98}
    GET  /health   ->  {"status": "ok", "model": "ready" | "cold"}

Supports both DECIMER distributions:
    decimer >= 2.8            -> from decimer import DECIMER   (class API)
    decimer-image-transformer -> from DECIMER import predict_SMILES (legacy)
"""
import base64
import io
import os
import threading

from flask import Flask, jsonify, request

app = Flask(__name__)

_state = {"predict": None, "ready": False, "error": None, "backend": None}
_lock = threading.Lock()


@app.after_request
def _allow_cors(resp):
    # the browser may call this service directly, so CORS is required
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return resp


def _load():
    """Load the model once and return a callable that maps an image path to a SMILES."""
    try:
        from decimer import DECIMER  # decimer >= 2.8

        model = DECIMER()
        return (lambda path: model.predict_SMILES(path)), "decimer"
    except Exception:
        from DECIMER import predict_SMILES  # legacy package

        return predict_SMILES, "decimer-image-transformer"


def get_predictor():
    if _state["predict"] is None:
        with _lock:
            if _state["predict"] is None:
                _state["predict"], _state["backend"] = _load()
                _state["ready"] = True
    return _state["predict"]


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
        result = get_predictor()(path)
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
        _state["error"] = str(e)
        return jsonify({"error": str(e)}), 500


@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "model": "ready" if _state["ready"] else "cold",
        "backend": _state["backend"],
    })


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
