# Running the full workstation outside mainland China

The public deployment used in class sits behind a mainland host. Readers abroad may find it slow or
unreachable, so this document describes a mirror that keeps **every function**, including screenshot
recognition, on infrastructure that is reachable worldwide.

Nothing in the application changes: the same code runs on both hosts, and the only difference is two
environment variables.

---

## 1. What has to be split

| Function | Where it runs | Note |
|---|---|---|
| Prediction (HOSE), 2D correlations, CDXML | The Node service itself | Pure JavaScript, no model |
| Reverse search, scoring, peak picking | Browser plus the same Node service | No model |
| Screenshot recognition (DECIMER) | A separate Python service | TensorFlow, about 1 GB of weights |

The first two groups travel together. Recognition is the only piece that needs its own machine, and
the application already supports pointing at any reachable instance through `DECIMER_REMOTE_URL`
(see `server.js`, `readRemoteUrl()`), with the on-page settings panel as a fallback.

So the mirror is two pieces:

```
reader's browser
      |
      v
Render web service (Node, full app)  --HTTPS-->  Hugging Face Space (DECIMER, CPU)
      |
      +-- WorkBuddy cloud (records/settings), reached directly by the browser
```

---

## 2. Components and cost

| Piece | Choice | Why | Cost |
|---|---|---|---|
| Web app | Render, Starter plan | No sleep; free instances sleep after 15 min and a reviewer would wait about 50 s | about $7/month |
| Recognizer | Hugging Face Space, Docker SDK, CPU Basic | Public endpoint, 2 vCPU / 16 GB, no card required; the image already exists in `hf-space/` | free |
| Domain | `en.chemspectra.top` (CNAME) | Same domain family as the teaching site | 0 |
| Keep-alive | UptimeRobot or cron-job.org, one ping every 6 h | A Space sleeps after 48 h without traffic | free |

Total: about $7 per month. If you would rather pay nothing, an Oracle Cloud Always Free ARM instance
(4 cores, 24 GB) can run both containers, at the cost of maintaining a server.

---

## 3. Deploy the recognizer first

The existing `hf-space/` directory was written for the ModelScope studio but uses the same Docker SDK
contract, so it works on Hugging Face unchanged: it listens on `0.0.0.0:7860`, exposes `POST /predict`
and `GET /health`, and bakes the DECIMER weights into the image under `models/`.

1. Create a public Space, SDK **Docker**, hardware **CPU basic**.
2. Push the directory. The weights are about 660 MB, so they must go through Git LFS:

   ```bash
   pip install huggingface_hub
   huggingface-cli login
   huggingface-cli upload <user>/spectra-recognizer hf-space . --repo-type space
   ```

3. Wait for the build, then check the endpoint:

   ```bash
   curl https://<user>-spectra-recognizer.hf.space/health
   ```

   A cold container takes 40–60 s to answer the first request; a warm one answers in under a second.

4. Note the URL ending in `/predict`. That is the value for `DECIMER_REMOTE_URL`.

If the Space is private, recognition will fail from Render because the call is server-to-server and
needs a token; keep the Space public, or add the token as a header in `server.js` if you prefer.

---

## 4. Deploy the web app

1. Render: **New → Blueprint**, pick this repository. `render.yaml` at the root defines the service
   (`npm install`, `node server.js`, health check `/api/health`).
2. In the service's environment, set `DECIMER_REMOTE_URL` to the Space URL from step 3.
3. Deploy, then check:

   ```bash
   curl https://<service>.onrender.com/api/health
   ```

   `recognizers` in the response should list the Space and report `online: true`.

---

## 5. Domain and the two links in the paper

Add a CNAME record `en` pointing at the Render hostname, then add the custom domain in Render; TLS is
issued automatically.

Suggested wording for the manuscript:

> The workstation is available at https://nmr.chemspectra.top (main deployment, used in teaching) and
> at https://en.chemspectra.top (mirror for readers outside mainland China; identical functions). The
> source code at https://github.com/yun555x/spectra-web reproduces every function locally.

---

## 6. Function parity checklist

Verify on the mirror before pointing reviewers at it:

- [ ] SMILES input draws ¹H and ¹³C spectra with the evidence columns filled
- [ ] HSQC / HMBC / COSY tabs render
- [ ] CDXML downloads and opens in ChemDraw
- [ ] Screenshot recognition returns a SMILES (this exercises the Space)
- [ ] Reverse search: upload, two-point calibration, peak picking, ranked candidates
- [ ] Interface opens in English; the toggle switches to Chinese
- [ ] `/api/health` reports the Space as online

---

## 7. Known differences from the main deployment

- **Cloud records** are served by WorkBuddy Cloud and reached directly from the browser, so latency
  from Europe or America is higher than from China. Saving and reading records still works; the
  settings panel and shared recognizer list behave the same.
- **Cold start**: only the recognizer sleeps. A warm Space answers recognition in about 2 s; a cold
  one adds 40–60 s to the first screenshot of the day. A six-hourly ping keeps it warm during a
  review cycle.
- **No GPU**: recognition on CPU takes 2–5 s per image. That is acceptable for teaching and for a
  reviewer checking one or two structures.
