# Spectra-Web · NMR Workbench

**From structure to spectrum and back.** A browser-based, bidirectional NMR workstation for
undergraduate spectroscopy teaching: structure → predicted ¹H / ¹³C / HSQC / HMBC / COSY
spectra → structure, with a traceable evidence chain behind every predicted signal.

Live demo: <https://nmr.chemspectra.top>  
Mirror for readers outside mainland China: see `docs/OVERSEAS-MIRROR.md`.

---

## What it solves

Conventional exercises grade the answer, not the basis for it. The workstation places both
directions in one window:

| Direction | Input | Output |
|---|---|---|
| Forward | structure screenshot, name / CAS number, SMILES | predicted ¹H, ¹³C, HSQC, HMBC, COSY spectra; peak table; CDXML |
| Reverse | spectrum screenshot | two-point calibration → automatic peak picking → library match → ranked candidates + per-peak deviations |

Every predicted signal carries its provenance: the assigned atom, the HOSE level reached, the
number of records behind the value, σ, and an evidence-strength tier (high / medium / low,
computed from level and record count). Students can ask what a number rests on instead of
accepting it.

Cross-spectrum assignment links the views: clicking a cross-peak in HSQC, HMBC or COSY highlights the
matching ¹H and ¹³C signals, names the atoms involved and explains what the correlation means. In the
reverse direction, any candidate can be compared with the measured spectrum: predicted curve and
picked peaks are drawn on one axis, every signal gets a Δδ, peaks that appear on only one side are
marked, and students can record why they think the deviation arises.

The reverse search says when it does not know. The result shows the score gap between the first and
second candidate, marks a result as *no reliable match* when the top score is low or too close to the
runner-up, and offers an explicit **None of the candidates** choice. Choosing it dims the ranking and
opens a short worksheet (molecular formula, IR bands, MS fragments, conclusion) so students continue
with other evidence instead of accepting the closest hit.

Multiplets are drawn, not just labelled: ¹H signals are split by the coupling constants
estimated from the connection table (³J and ⁴J), sub-peak heights follow Pascal's triangle,
and the resulting pattern is labelled d, dd, dt, td and so on. Every J value in the peak
table can be edited, and the spectrum and the label follow.

## Quick start

```bash
npm install          # express / openchemlib / @rdkit/rdkit / nmr-predictor
node server.js       # http://127.0.0.1:3000
```

Open <http://127.0.0.1:3000> and enter a SMILES string (aspirin, `CC(=O)Oc1ccccc1C(=O)O`) to
draw a spectrum. The interface opens in English; the toggle in the header switches to Chinese.

Screenshot recognition needs a separate DECIMER service (see `docs/`). Without it, every other
function still works.

## Layout

```
server.js            Express server and API (/api/predict, /api/library/match, /api/cdxml,
                     /api/name2smiles, /api/recognize)
src/nmr.js           HOSE retrieval, shift prediction, 2D correlations from molecular topology
src/spectraMatch.js  reverse search: scoring, ranking, library cache
src/cdxml.js         SMILES → CDXML (RDKit)
src/library.js       186 built-in teaching compounds
public/              front end (vanilla JS + Canvas, no framework)
data/                NMRShiftDB2 statistics (source of every predicted shift)
hf-space/            deployment files for the cloud recognizer (optional)
docs/                architecture, tunnel setup, delivery roadmap, overseas mirror
```

## Data

- Shift library: NMRShiftDB2 (47,247 HOSE codes for ¹H, 309,334 for ¹³C), compressed and built in.
- Reverse-search library: 186 common teaching compounds, C ≤ 12.
- 2D cross-peaks are derived from the connection table by shortest bond distance, not looked up,
  and carry no intensity.

## Limits

- Shifts are statistical predictions; measured values usually differ by 0.1–0.3 ppm for ¹H,
  and more in the aromatic region.
- Reverse search is a library search: when the compound is absent from the library, the
  top-ranked candidate is necessarily wrong.
- Screenshot recognition is sensitive to image quality; the result must be checked visually.

## Citation

If you use the workstation in teaching or research, please cite:

> Zhou, Y.; Wang, W. From Structure to Spectrum and Back: A Web-Based Bidirectional NMR
> Workstation for Undergraduate Spectroscopy Education. 2026 (manuscript in preparation).

`CITATION.cff` carries the same information in machine-readable form.

## License

MIT, see `LICENSE`. Third-party data and models keep their original licences (NMRShiftDB2,
DECIMER, RDKit, OpenChemLib).
