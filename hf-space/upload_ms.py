# -*- coding: utf-8 -*-
"""上传部署文件到魔搭创空间 ZHOUYUN5/spectra-recognizer，并触发 Docker 部署。"""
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
        commit_message="DECIMER 识别服务（Docker, 8080）",
    )
    print("uploaded", f)

print("settings:", api.update_studio_settings(
    REPO, sdk_type="docker", hardware="platform/2v-cpu-8g-mem", token=TOKEN
))
print("deploy:", api.deploy_studio(REPO, token=TOKEN))
