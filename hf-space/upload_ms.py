# -*- coding: utf-8 -*-
"""Upload deployment files to the ModelScope studio repo and trigger a Docker build."""
import os
import sys

from modelscope.hub.api import HubApi

TOKEN = os.environ.get("MS_TOKEN", "").strip()
REPO = "ZHOUYUN5/spectra-recognizer"
HERE = os.path.dirname(os.path.abspath(__file__))

api = HubApi()
api.login(TOKEN)

for f in ("app.py", "requirements.txt", "Dockerfile", "README.md"):
    p = os.path.join(HERE, f)
    api.upload_file(
        repo_id=REPO,
        path_or_fileobj=p,
        path_in_repo=f,
        repo_type="studio",
        token=TOKEN,
        commit_message="DECIMER recognizer (Docker, 7860)",
    )
    print("uploaded", f)

print("settings:", api.update_studio_settings(
    REPO, sdk_type="docker", hardware="platform/2v-cpu-8g-mem", token=TOKEN
))
print("deploy:", api.deploy_studio(REPO, token=TOKEN))
