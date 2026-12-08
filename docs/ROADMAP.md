# Delivery options: keep it a website, or package it as a desktop app

> Updated 2026-10-18. Short version: **continue with the website (as a PWA) in the short term, add an
> Electron build in the medium term.** The two do not conflict, and about 90% of the code is shared.

---

## 1. The two routes compared

| Dimension | Route A: keep it a website | Route B: package a desktop app (Electron / Tauri) |
|---|---|---|
| **Stack** | Existing Node.js + Express + plain Canvas, unchanged | Wrap the existing code in Electron (Chromium + Node) or Tauri (Rust + system WebView) |
| **Effort** | Done; maintenance only | Electron: 1–2 days (packaging, signing, auto-update); Tauri: 2–4 days (needs a Rust toolchain) |
| **Distribution** | Already deployed; send a link (also runs on Render or Railway) | Ship a .exe/.dmg installer (cloud drive or GitHub Releases); every update must be redistributed |
| **Offline use** | Works once loaded; recognition unavailable offline unless a local DECIMER runs | **Fully offline**: prediction, CDXML, peak picking and matching all local; DECIMER can be bundled |
| **Barrier for others** | None: open a browser | Moderate: download, install, possible SmartScreen warning (unsigned) |
| **Maintenance** | Low: a change reaches everyone at once | High: package, distribute and test on each OS for every version |
| **Recognition (OCSR)** | No GPU or TensorFlow in the cloud; needs a self-hosted service or a local machine | Bundle decimer directly (Python sidecar or ONNX), works out of the box |
| **Data privacy** | Inputs pass through a server | Entirely local |
| **Best for** | Homework, courses, quick lookups, shared use | Offline rooms (lab, classroom), heavy users, bundled recognition |

### Key conclusions

1. **Screenshot recognition is the only heavy dependency.** DECIMER needs TensorFlow (about 500 MB,
   plus 2 GB of memory). That is the dividing line: a hosted website cannot run the model for free,
   while a desktop package solves it naturally.
2. Every other function (HOSE prediction, 2D spectra, CDXML, spectrum matching) runs in the server
   or the browser and **is already deployed**, so the marginal cost of staying a website is near zero.
3. The value of a desktop build is offline use, bundled recognition and privacy; the cost is
   distribution and maintenance.

---

## 2. Recommendation: two stages

### Stage 1 (now): website plus PWA — largely complete

- [x] Core: structure → spectra (¹H / ¹³C / HSQC / HMBC / COSY) with the provenance panel
- [x] Spectrum → structure (peak picking plus the compound library)
- [x] CDXML export that ChemDraw opens directly
- [x] Public deployment: <https://nmr.chemspectra.top>
- [ ] PWA: add `manifest.json` and a service worker so the app can be installed to a phone home screen
- [ ] Recognition service: self-host plus tunnelling (`start-recognizer-public.cmd` is ready), or
      deploy to a PaaS with a GPU

### Stage 2 (when offline use or distribution is needed): Electron

1. `npm i -D electron electron-builder`, add `electron/main.js`; load the existing `public/` in a
   window and either keep Express behind it or serve over file:// with a local API.
2. Reuse the backend: `/api/predict`, `/api/cdxml` and `/api/library/*` move into the Electron main
   process with almost no change, since both are Node.
3. Bundle recognition: package `decimer_service.py` with PyInstaller as a single-file sidecar,
   start it with the app and stop it on exit; converting DECIMER to ONNX with onnxruntime-node is
   possible but more work.
4. Package: `electron-builder --win portable` for a single executable, or `--win nsis` for an
   installer; code signing is optional, and an unsigned build triggers SmartScreen.
5. Distribute through GitHub Releases, which is free and supports auto-update.

**Dependencies:** electron, electron-builder, PyInstaller for the sidecar, optionally a signing
certificate.

**Known risks:**

- Installer size of roughly 250–400 MB, or about 700 MB with DECIMER bundled.
- Unsigned builds trigger SmartScreen on Windows and Gatekeeper on macOS.
- TensorFlow requires AVX on older CPUs.

### Alternatives by situation

| Situation | Option |
|---|---|
| Others only need it occasionally | Keep using the hosted version and point its recognizer setting at your own service |
| A few fixed lab computers | Portable build, unzip and run, no installer |
| Fully offline without Python | Replace the prediction library with a pure JS or ONNX implementation (1–2 weeks); only worth it under strong demand |
| Phones | The responsive website already works; a native app would need a React Native rewrite and is not recommended |

---

## 3. Rough cost

| Item | Website | Electron app |
|---|---|---|
| Initial build | 0 (done) | 1–2 person-days |
| Each update | Immediate | Repackage and redistribute, about 0.5 person-days |
| Server | Free tier hosting | None, it runs on the user's machine |
| Recognition service | A small VPS around ¥30–60 per month, or 0 with a local machine plus tunnel | 0, bundled |
| Distribution | Send a link | GitHub Releases or a cloud drive |
