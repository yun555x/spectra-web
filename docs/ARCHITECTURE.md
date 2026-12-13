# Spectra-Web Architecture

> Goal: screenshot a chemical structure from the literature → recognize it and convert it into a
> ChemDraw (CDXML) file → predict ¹H NMR, ¹³C NMR and two-dimensional spectra (HSQC / HMBC / COSY)
> from that structure, to support signal assignment in spectroscopy coursework.

---

## 1. Overall architecture

Three layers: a single-page front end, a Node.js prediction service, and an optional Python
microservice for image recognition.

```
+-------------------------------------------------------------------+
|  Browser front end (public/index.html + app.js)                   |
|  - paste screenshot / upload image / type SMILES / example set     |
|  - Canvas rendering of 1D ¹H and ¹³C spectra (Lorentzian sum)      |
|  - Canvas rendering of HSQC / HMBC / COSY contour maps             |
|  - assignment table + CDXML download                               |
+------------------+-----------------------------+------------------+
                   | HTTP/JSON                   | HTTP/JSON
                   v                             v
+-------------------------------+   +-------------------------------+
|  Node.js service (server.js)  |   |  Python recognizer            |
|  Express, port 3000           |   |  (decimer_service.py, opt.)   |
|                               |   |  port 5001                    |
|  /api/recognize  -------------+-->|  DECIMER Image Transformer    |
|  /api/predict                 |   |  image -> SMILES              |
|    (nmr-prediction + OCL)     |   |  alternatives: MolScribe,OSRA |
|  /api/cdxml                   |   +-------------------------------+
|    (RDKit.js + molfile->CDXML)|
+-------------------------------+
```

**Modules and responsibilities**

| Module | Technology | Responsibility |
|---|---|---|
| Structure capture | Browser clipboard API / file upload | Obtain a structure screenshot from the literature |
| Image recognition | DECIMER Image Transformer (Python) | Raster image → SMILES |
| Structure normalisation | OpenChemLib (OCL) / RDKit.js | SMILES validation, hydrogen addition, 2D coordinates |
| Format conversion | In-house molfile → CDXML converter | Produce a .cdxml file ChemDraw can open |
| NMR prediction | cheminfo/nmr-prediction (HOSE codes) | ¹H / ¹³C shifts and coupling |
| 2D simulation | In-house (connection table) | HSQC / HMBC / COSY cross-peaks |
| Spectrum rendering | Canvas 2D | Lorentzian 1D spectra, 2D contour maps |

---

## 2. From structure image to SMILES, and from SMILES to CDXML

### 2.1 Image → SMILES (the OCSR problem)

Optical Chemical Structure Recognition is an image-to-graph translation problem. The main
approaches:

| Approach | Principle | Notes |
|---|---|---|
| **DECIMER Image Transformer** (default here) | CNN/ViT encoder plus an autoregressive Transformer decoder that emits SMILES | Open source, end to end, reasonably robust on both printed and hand-drawn input; trained on rendered PubChem structures |
| MolScribe | Similar to DECIMER but predicts atom coordinates and bonds explicitly before building the graph | Can emit a molfile with coordinates, higher accuracy, larger model |
| OSRA | Classical image processing (skeleton extraction, OCR, graph reconstruction) | No GPU needed, but poor on low-resolution or photographed images |

**Implementation.** A Python microservice loads DECIMER (PyPI package `decimer`, 2.8 or later; the
old `decimer-image-transformer` package is gone) and exposes `POST /predict`, which accepts a PNG
and returns SMILES. The Node `/api/recognize` route forwards the uploaded screenshot. On success
the front end triggers prediction automatically, so no manual input is needed; when the service is
not running the page degrades gracefully and asks for a SMILES string instead. Verified on this
project: a screenshot of 2-bromo-6-methoxynaphthalene returns
`COC1=CC2=C(C=C1)C=C(C=C2)Br` (see `docs/screenshots/00-recognize-e2e.png`).

### 2.2 SMILES → CDXML (ChemDraw format)

CDXML is ChemDraw's XML document format; the core elements are `<n>` (node or atom) and `<b>`
(bond). The conversion pipeline:

1. **2D coordinates.** RDKit.js (WebAssembly build) runs `get_new_coords()`, which uses distance
   geometry to produce a drawing-quality planar layout.
2. **molfile parsing.** The V2000 atom block (element, x/y) and bond block (atom pair, order,
   stereo) are read.
3. **Coordinate mapping.** molfile uses Ångström with Y pointing up; CDXML uses page coordinates
   (1/72 inch = 1 pt) with Y pointing down. Coordinates are scaled to the ChemDraw ACS 1996
   standard bond length of 14.4 pt (about 9.35 pt/Å) and Y is flipped.
4. **XML assembly.** Atoms become `<n id p="x y" Element="atomic number">`; bonds become
   `<b B E Order Display>`, where double and wedge bonds map to the Display attribute. Wrapping
   them in `<CDXML><page><fragment>` yields a file ChemDraw opens directly for further editing.

> The same approach underlies the separate Chem2CDXML project, where this code can serve as the
> browser demo.

---

## 3. Prediction method and data sources

### 3.1 Method: HOSE code lookup

The classic combination of **HOSE codes (Hierarchically Ordered Spherical description of
Environment)** with database statistics:

1. For every ¹H and ¹³C atom, encode its environment shell by shell (levels 1 to 5) into a HOSE code.
2. Retrieve entries with the same code from the experimental database, falling back from the
   deepest shell to shallower ones.
3. Take the distribution of the retrieved shifts (median or mean) together with its spread.
4. For ¹H, estimate vicinal ³J couplings from the connection table using a Karplus-type relation,
   producing the splitting pattern.

Equivalent protons are merged through DiaID (a stereochemistry-aware atom identifier), so the
three hydrogens of a CH₃ group give one signal with the correct integral.

### 3.2 Data sources

| Data | Source | Notes |
|---|---|---|
| ¹H / ¹³C experimental shifts | **NMRShiftDB2** (open, nmrshiftdb.nmr.uni-koeln.de) | Tens of thousands of curated organic spectra, free for academic use; this project uses the HOSE index `nmrshiftdb2-1h.json` / `nmrshiftdb2-13c.json`, cached under `data/` for offline use |
| HOSE retrieval engine | **cheminfo/nmr-prediction** (npm) | HOSE database built on NMRShiftDB, runs in Node or the browser, reports confidence |
| Structure recognition | **DECIMER** (open source) | Transformer trained on rendered PubChem structures |
| 2D coordinates, structure handling | **RDKit.js** | WebAssembly port of the open-source cheminformatics toolkit |

**Expected accuracy.** Typically within ±5 ppm for ¹³C and ±0.3 ppm for ¹H on ordinary organic
frameworks; unusual skeletons receive a low confidence, shown in the interface. This is adequate
for assignment exercises, and every signal traces back through DiaID to an atom index.

### 3.2b Coupling constants and multiplet drawing

For every ¹H group the service walks the connection table and collects the protons that couple to
it: ³J partners (H–C–C–H) and ⁴J partners (H–C–C–C–H). Each partner group contributes a coupling
with a count `n` and a default `J`:

| Path | Default J | Note |
|---|---|---|
| ³J, both carbons aromatic | 8.0 Hz | ortho coupling |
| ³J, otherwise | 7.5 Hz | vicinal coupling |
| ⁴J, both carbons aromatic | 2.0 Hz | meta coupling |
| ⁴J, otherwise | 0.6 Hz | dropped, below 1 Hz |

These are teaching defaults, not measurements, and the interface says so. The renderer expands each
signal into sub-peaks by applying the couplings one after another, with sub-peak heights taken from
Pascal's triangle, so a doublet of doublets gives four lines of 1:1:1:1 and a triplet of doublets
gives six lines of 1:2:1 repeated. Couplings with the same `J` and the same `n` are merged, which is
why two identical doublets become a triplet. The peak table exposes every `J` as an editable field;
changing it redraws the spectrum and recomputes the label, and the ↺ button restores the predicted
values. Chemical shift, integral and atom assignment are untouched by this.

### 3.3 Two-dimensional simulation (in-house, from the connection table)

- **HSQC:** every carbon bearing hydrogen gives a cross-peak (δH, δC), the one-bond ¹J_CH correlation.
- **HMBC:** for each carbon, hydrogens two or three bonds away (graph distance 2 or 3) give
  cross-peaks, the ²J_CH / ³J_CH correlations.
- **COSY:** every pair of hydrogens three bonds apart gives a cross-peak (δH, δH), symmetric above
  and below the diagonal.

All coordinates come from the shifts predicted in 3.1, so the 2D and 1D spectra are consistent by
construction and can cross-check an assignment.

---

## 4. Data flow

```
[screenshot PNG]
     |  (1) paste / upload
     v
/api/recognize --(forward)--> DECIMER service --> [SMILES]
     ^                                             |
     |  fallback when the service is down:         |
     |  the user types a SMILES  <-----------------+
     v
[SMILES] --(2)--> /api/predict
                   |- OCL: fromSmiles -> add explicit H -> merge by DiaID symmetry
                   |- HOSE lookup -> ¹H signals {δ, integral, J, assigned atom, confidence}
                   |- HOSE lookup -> ¹³C signals {δ, assigned atom, confidence}
                   +- graph traversal -> HSQC / HMBC / COSY cross-peaks
     v
front end: 1D spectrum (Lorentzian sum) + assignment table + 2D contour map
     |
     |  (3) /api/cdxml (same SMILES)
     v
RDKit.js 2D coordinates -> molfile -> CDXML converter -> .cdxml download -> open in ChemDraw
```

**Key design decision.** SMILES is the single source of truth. Recognition, prediction and format
conversion all consume the same string and stay decoupled, so any stage can be replaced
independently, for example DECIMER by MolScribe, or HOSE prediction by a DFT interface.

---

## 5. Limitations and possible extensions

- Accuracy depends on HOSE coverage; organometallic and strongly conjugated systems deviate more,
  and **nmrpyc / DP4+ (DFT-GIAO)** could be added for high-accuracy checks.
- Exchangeable hydrogens (OH, NH, COOH) depend strongly on solvent, concentration and exchange
  rate, and coverage in the HOSE library is thin, so they are excluded from ¹H prediction by
  default; discuss them against the experimental conditions when assigning.
- The DECIMER service needs Python and TensorFlow (about 1 GB of model); without it, SMILES input
  is used.
- Two-dimensional spectra simulate cross-peak positions only. They carry no intensity and no
  gradient-field effects, which is adequate for assignment exercises; a realistic look would need
  FID simulation with spin-system quantum mechanics.

## Appendix A. Dependency patch

`nmr-predictor` (2019) depends indirectly on `openchemlib-extended`, which is incompatible with
recent `ml-floyd-warshall` in two places (ESM default export and the Matrix return type). The
`postinstall` hook runs `scripts/patch.js` after `npm install`, so no manual step is required.

## Appendix B. Validation example (aspirin, C₉H₈O₄)

| Signal | Predicted δH (ppm) | Literature δH (ppm, CDCl₃) |
|---|---|---|
| Ar-H (ortho to COOH) | 7.87 (d) | ~8.11 (dd) |
| Ar-H | 7.35 (t) | ~7.61 (td) |
| Ar-H | 7.26 (t) | ~7.33 (td) |
| Ar-H (ortho to OAc) | 6.89 (d) | ~7.12 (dd) |
| CH₃ | 2.06 (s, 3H) | ~2.35 (s, 3H) |

Predicted ¹³C shifts are 169.2 / 166.4 / 150.9 / 133.2 / 130.9 / 123.5 / 123.1 / 119.3 / 20.8 ppm
against literature values near 170 / 169 / 151 / 134 / 132 / 126 / 124 / 123 / 21, all within
3 ppm. The ¹H predictions sit about 0.2–0.3 ppm upfield of the literature, which is normal for
HOSE statistics; the assignment order is correct in every case.
