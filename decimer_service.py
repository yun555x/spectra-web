# -*- coding: utf-8 -*-
"""
DECIMER recognizer microservice (optional component)
Chemical structure screenshot -> SMILES

Install (a dedicated virtual environment is advisable; the model is about 1 GB):
    pip install decimer flask

Run:
    python decimer_service.py        # listens on 127.0.0.1:5001

API:
    POST /predict   {"image": "<base64 PNG>"}  ->  {"smiles": "...", "confidence": ...}

Alternatives: this file can be replaced by MolScribe (pip install molscribe) or a wrapper
around the OSRA command line, as long as the API contract is unchanged; the Node side
/api/recognize needs no modification.
"""
import base64
import io
import os

from flask import Flask, jsonify, request

app = Flask(__name__)


# Allow direct browser access (the shared recognizer posts here from the front end)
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
        # decimer 2.x returns (smiles, tokens, confidence array)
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
    # Reachable from localhost by default; set HOST=0.0.0.0 for container or LAN deployment
    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 5001)))
