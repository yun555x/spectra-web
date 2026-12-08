# -*- coding: utf-8 -*-
"""Poll the studio deployment until it reaches a terminal state (Running / DeployFailed / ...)."""
import os
import time

from modelscope.hub.api import HubApi

TOKEN = os.environ.get("MS_TOKEN", "").strip()
REPO = "ZHOUYUN5/spectra-recognizer"

api = HubApi()
api.login(TOKEN)

while True:
    r = api.update_studio_settings(REPO, token=TOKEN).get("runtime") or {}
    st = r.get("status")
    print(time.strftime("%H:%M:%S"), st, r.get("error_message") or "", flush=True)
    if st not in ("Building", "Deploying"):
        break
    time.sleep(45)
