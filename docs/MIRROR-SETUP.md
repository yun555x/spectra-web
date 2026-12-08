# Mirror setup: operator runbook

Step-by-step instructions for putting the full workstation online outside mainland China. Every step
lists what to do, what success looks like, and what to do if it fails.

Estimated time: 60–90 minutes, most of it waiting for the Space to build.

---

## 0. Before starting

| Item | Requirement |
|---|---|
| Accounts | GitHub `yun555x`, Hugging Face, Render, Cloudflare (DNS for `chemspectra.top`) |
| Local tools | Git, Python 3.11+ with `pip` |
| Money | Render Starter, about $7 per month |
| Network | GitHub push must work from your machine; a phone hotspot or VPN is usually enough |

Check the last one now, because step 1 depends on it:

```powershell
& "C:\Users\15023\.workbuddy\binaries\PortableGit\versions\1.3.0\cmd\git.exe" ls-remote origin
```

A list of refs means you are ready. A timeout means the mirror cannot pull `render.yaml` from GitHub
until this is solved.

---

## 1. Push the two new files

The mirror needs `render.yaml` and `docs/OVERSEAS-MIRROR.md` on GitHub.

```powershell
cd C:\Users\15023\WorkBuddy\2026-10-11-17-03-33\spectra-web
& "C:\Users\15023\.workbuddy\binaries\PortableGit\versions\1.3.0\cmd\git.exe" push origin main
```

**Success:** GitHub shows a commit containing `render.yaml` at the repository root.

**If the push is rejected** because the local and remote histories differ, run:

```powershell
& "C:\Users\15023\.workbuddy\binaries\PortableGit\versions\1.3.0\cmd\git.exe" fetch origin
& "C:\Users\15023\.workbuddy\binaries\PortableGit\versions\1.3.0\cmd\git.exe" reset --hard origin/main
```

This keeps the remote content and discards local commit history; the files are identical.

---

## 2. Create the recognizer Space

### 2.1 Create it in the browser

1. Go to <https://huggingface.co/new-space>.
2. Owner: your account. Name: `spectra-recognizer`.
3. SDK: **Docker**. Hardware: **CPU basic (free)**. Visibility: **Public**.
4. Click **Create Space**.

### 2.2 Upload the service

Only four items are needed: `Dockerfile`, `app.py`, `requirements.txt`, `README.md`. The ModelScope
scripts in `modelscope/` are not part of the image.

```powershell
pip install -U huggingface_hub
huggingface-cli login          # paste a token with write access

cd C:\Users\15023\WorkBuddy\2026-10-11-17-03-33\spectra-web\hf-space
huggingface-cli upload <your-account>/spectra-recognizer . --repo-type space `
    --exclude "modelscope/*" --exclude "models/*"
```

**Success:** the Space page switches to *Building*, then *Running* after 10–20 minutes. The build log
contains either a DECIMER download line or `weight warm-up skipped`.

**Do not upload `models/`.** The image downloads the weights itself during the build, where the
network can reach zenodo.org. Uploading 660 MB from China is slower and usually fails.

---

## 3. Verify the recognizer

```powershell
curl https://<your-account>-spectra-recognizer.hf.space/health
```

**Success:** `{"status":"ok","model":"ready","backend":"decimer"}`.

If it returns `model: cold`, the build skipped the warm-up; send one request to trigger the download:

```powershell
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\structure.png"))
curl -X POST https://<your-account>-spectra-recognizer.hf.space/predict `
     -H "Content-Type: application/json" `
     -d "{`"image`":`"$b64`"}"
```

**Success:** `{"smiles":"..."}` within a few seconds on a warm container. The first call after a cold
start can take 40–60 s.

---

## 4. Create the web service on Render

1. <https://dashboard.render.com> → **New → Blueprint**.
2. Connect GitHub and choose `yun555x/spectra-web`.
3. Render reads `render.yaml` and shows one service, `spectra-web-mirror`, plan Starter.
4. Before the first deploy, open the service's **Environment** and set:

   | Key | Value |
   |---|---|
   | `DECIMER_REMOTE_URL` | `https://<your-account>-spectra-recognizer.hf.space/predict` |

5. Apply and let it deploy (5–8 minutes).

**Success:** the log ends with `Spectra-Web started` and the service shows *Live*.

---

## 5. Verify the mirror

```powershell
curl https://<service>.onrender.com/api/health
```

`recognizers` must include the Space with `"online": true`.

Then open the URL in a browser and work through the checklist:

- [ ] SMILES input draws ¹H and ¹³C spectra, evidence columns filled
- [ ] HSQC, HMBC, COSY tabs render
- [ ] CDXML downloads and opens in ChemDraw
- [ ] Screenshot recognition returns a structure (this proves the Space link)
- [ ] Reverse search: upload, calibrate at two points, pick peaks, ranked candidates appear
- [ ] Interface opens in English, the toggle switches to Chinese
- [ ] Cloud records: sign in, save one record, reopen it

Do not proceed to the next step until every box is ticked.

---

## 6. Point a domain at it

1. Render → service → **Settings → Custom Domains → Add** `en.chemspectra.top`; Render shows a
   target host name.
2. Cloudflare → `chemspectra.top` → **DNS → Add record**: type `CNAME`, name `en`, target that host,
   proxy **DNS only** (grey cloud) for the first check.
3. Wait 2–5 minutes, then open <https://en.chemspectra.top>. Once it works you may switch the record
   to proxied (orange cloud).

**Success:** the padlock is valid and the page loads the same content as the Render URL.

---

## 7. Keep the Space warm

A Space sleeps after 48 hours without traffic, and a cold start adds 40–60 s to the first screenshot.

1. <https://uptimerobot.com> → **Add New Monitor** → HTTP(s).
2. URL: `https://<your-account>-spectra-recognizer.hf.space/health`.
3. Interval: every 6 hours.

Render Starter does not sleep, so no monitor is needed there.

---

## 8. Update the manuscript

Add the mirror to the Data and Code Availability section:

> The workstation is available at https://nmr.chemspectra.top (main deployment, used in teaching) and
> https://en.chemspectra.top (mirror for readers outside mainland China, identical functions). The
> source code at https://github.com/yun555x/spectra-web reproduces every function locally.

---

## 9. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Space build fails on `pip install decimer` | Transient PyPI or wheel issue | Restart the build; check the log line that failed |
| `/health` returns 500 | Model files missing | Set `model` warm-up in the log; one `/predict` call triggers the download |
| `/predict` returns 500 with a shape error | Input image too small or blank | Try a normal screenshot at least 300 px wide |
| Render health check fails | `DECIMER_REMOTE_URL` empty or wrong | It must end in `/predict`; re-save the variable and redeploy |
| Recognition works on Render but not in the browser | The page may use the shared recognizer list first | Open the settings panel and pin the Space address |
| Domain shows 522 or 525 | Cloudflare proxied before the certificate existed | Switch the record to DNS only, wait, then re-enable |
| First screenshot of the day times out | Space cold | Wait 60 s and retry; check the uptime monitor is running |

---

## Appendix: command cheat sheet

```powershell
$GIT = "C:\Users\15023\.workbuddy\binaries\PortableGit\versions\1.3.0\cmd\git.exe"

# push the repository
& $GIT -C C:\Users\15023\WorkBuddy\2026-10-11-17-03-33\spectra-web push origin main

# upload the recognizer
huggingface-cli upload <account>/spectra-recognizer `
    C:\Users\15023\WorkBuddy\2026-10-11-17-03-33\spectra-web\hf-space . --repo-type space `
    --exclude "modelscope/*" --exclude "models/*"

# check both services
curl https://<account>-spectra-recognizer.hf.space/health
curl https://<service>.onrender.com/api/health
```
