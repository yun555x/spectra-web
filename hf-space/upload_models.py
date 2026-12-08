# -*- coding: utf-8 -*-
"""Upload the locally downloaded DECIMER weights (zenodo.org is unreachable here) to the studio repo."""
import os

from modelscope.hub.api import HubApi

TOKEN = os.environ.get("MS_TOKEN", "").strip()
REPO = "ZHOUYUN5/spectra-recognizer"
ROOT = os.path.join(os.path.expanduser("~"), ".data", "DECIMER-V2")

api = HubApi()
api.login(TOKEN)

uploaded = 0
for dirpath, _dirs, files in os.walk(ROOT):
    for f in files:
        local = os.path.join(dirpath, f)
        rel = os.path.relpath(local, os.path.dirname(ROOT))  # DECIMER-V2/...
        target = "models/" + rel.replace("\\", "/")
        size_mb = os.path.getsize(local) / 1e6
        print(f"-> {target} ({size_mb:.1f} MB)", flush=True)
        api.upload_file(
            repo_id=REPO,
            path_or_fileobj=local,
            path_in_repo=target,
            repo_type="studio",
            token=TOKEN,
            commit_message=f"add model {target}",
        )
        uploaded += 1
print("done, files =", uploaded)
