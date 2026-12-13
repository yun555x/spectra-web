/* Spectra-Web front end
 * Mode 1 (structure -> spectra): screenshot / name lookup / SMILES -> prediction ->
 *   rendered spectra with a linked peak table
 * Mode 2 (spectra -> structure): spectrum image -> axis calibration -> peak picking ->
 *   peak list -> library match
 */
'use strict';

const $ = (id) => document.getElementById(id);
var t = (s) => (window.I18N ? window.I18N.t(s) : s);
var tb = (s) => (window.I18N ? window.I18N.block(s) : s);
var scan = (el) => { if (window.I18N && el) window.I18N.scan(el); };
var tp = (p, v) => (window.I18N ? window.I18N.tp(p, v) : p);

const state = {
  result: null, smiles: '', specs: {}, peaks: [], calib: [],
  recognizerUrl: '',      // 客户端直连的识别服务地址（云端共享或用户自建）
  lastOcrFile: null,      // 最近一次结构截图（保存到云端时用）
  lastSpecFile: null,     // 最近一次谱图图片
  // 谱图标注偏好：核磁频率、溶剂、是否标峰位、是否画积分曲线
  annot: { frequency: 600, solvent: 'CDCl₃', showDeltaLabels: false, showIntegral: true },
};
window.state = state;

// 本地偏好：上次使用的识别服务地址
try { state.recognizerUrl = localStorage.getItem('spectra.recognizerUrl') || ''; } catch { /* 忽略 */ }

// 本地偏好：谱图标注设置（默认不标峰位，避免数字重叠）
const ANNOT_KEY = 'spectra.annot';
try {
  const saved = JSON.parse(localStorage.getItem(ANNOT_KEY) || 'null');
  if (saved && typeof saved === 'object') Object.assign(state.annot, saved);
} catch { /* 忽略 */ }
function saveAnnot() {
  try { localStorage.setItem(ANNOT_KEY, JSON.stringify(state.annot)); } catch { /* 忽略 */ }
}

/** 把标注设置同步到所有已渲染的谱图并重绘 */
function applyAnnot() {
  const a = state.annot;
  for (const spec of Object.values(state.specs)) {
    if (!spec || !spec.opts) continue;
    spec.opts.frequency = a.frequency;
    spec.opts.solvent = a.solvent;
    spec.opts.showDeltaLabels = a.showDeltaLabels;
    spec.opts.showIntegral = a.showIntegral;
  }
  redrawAll();
}

// ============================ 模式切换 ============================
document.querySelectorAll('.mode').forEach((btn) => {
  btn.addEventListener('click', () => {
    const name = btn.dataset.mode;
    document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === name));
    document.querySelectorAll('.mode-page').forEach((p) => (p.hidden = p.id !== `mode-${name}`));
    if (name === 'about') renderAbout();
    if (name === 'cloud') window.SpectraCloud?.refreshHistory();
    if (name === 'forward') requestAnimationFrame(redrawAll);
  });
});

// ============================ 模式一：输入 ============================

// 探测识别服务可用性
async function refreshRecognizerStatus() {
  const status = $('recogStatus');
  try {
    const h = await (await fetch('/api/health')).json();
    // await 期间云端共享地址可能已到位，此时不要覆盖「已接入」提示
    if (state.recognizerUrl) return;
    if (h.recognizeAvailable) {
      status.className = 'status';
      status.textContent = t('✓ 截屏识别服务已就绪，可直接粘贴结构式截图');
    } else {
      status.className = 'status warn';
      status.textContent = t('提示：正在从云端获取共享识别服务…若长时间无响应，可用 SMILES 输入，或在「识别服务设置」中填入自建识别服务地址；本机运行 npm run start:decimer 也可启用');
    }
  } catch { /* 忽略 */ }
}
refreshRecognizerStatus();

(async () => {
  try {
    const d = await (await fetch('/api/settings/recognizer')).json();
    if (d.url) $('recognizerUrl').value = d.url;
  } catch { /* 忽略 */ }
})();

$('saveRecognizer').addEventListener('click', async () => {
  const result = $('recognizerResult');
  result.className = 'status';
  result.textContent = t('测试中…');
  try {
    const r = await fetch('/api/settings/recognizer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: $('recognizerUrl').value.trim() }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    if (!d.url) {
      result.textContent = t('已清除远程识别地址');
    } else {
      result.className = d.online ? 'status' : 'status error';
      result.textContent = d.online ? '✓ 连接成功，截屏识别已启用' : '✗ 无法连接该地址（请确认服务已启动且可公网访问）';
    }
    state.recognizerUrl = d.url || '';
    try { localStorage.setItem('spectra.recognizerUrl', state.recognizerUrl); } catch { /* 忽略 */ }
    refreshRecognizerStatus();
  } catch (e) {
    result.className = 'status error';
    result.textContent = t('保存失败：') + e.message;
  }
});

// ---- 云端共享识别服务 ----
$('useCloudRecognizer').addEventListener('click', () => {
  const i = parseInt($('cloudRecognizer').value, 10);
  const list = window.SpectraCloud?.Cloud.sharedRecognizers || [];
  if (!Number.isInteger(i) || !list[i]) {
    $('cloudRecogStatus').className = 'status warn';
    $('cloudRecogStatus').textContent = t('当前没有可选的共享地址');
    return;
  }
  window.SpectraCloud.adoptRecognizer(list[i]);
});

$('shareRecognizer').addEventListener('click', async () => {
  const st = $('cloudRecogStatus');
  const url = ($('recognizerUrl').value || state.recognizerUrl || '').trim();
  if (!url) {
    st.className = 'status warn';
    st.textContent = t('请先在下方填入你自己的识别服务地址，再共享');
    return;
  }
  const label = prompt('给这个共享识别服务起个名字（别人会看到）：', '我的 DECIMER 服务');
  if (label == null) return;
  st.className = 'status';
  st.textContent = t('正在共享…');
  try {
    const session = await window.SpectraCloud.requireSession();
    if (!session) { st.className = 'status'; st.textContent = ''; return; }
    await window.SpectraCloud.dbShareRecognizer(label.trim() || '我的 DECIMER 服务', url, t('由用户共享'));
    st.className = 'status';
    st.textContent = t('✓ 已共享，其他访客打开页面会自动接入');
    window.SpectraCloud.loadCloudRecognizers();
  } catch (e) {
    st.className = 'status error';
    st.textContent = t('共享失败：') + (e.message || e);
  }
});

// 结构式截图识别
$('dropZone').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', (e) => {
  if (e.target.files[0]) recognizeImage(e.target.files[0]);
});
document.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (!item) return;
  if (!$('mode-reverse').hidden) loadSpectrumImage(item.getAsFile());
  else recognizeImage(item.getAsFile());
});

async function recognizeImage(file) {
  const status = $('recogStatus');
  status.className = 'status';
  status.textContent = t('预处理截图…');
  const preview = $('pastePreview');
  state.lastOcrFile = file;
  const reader = new FileReader();
  reader.onload = async () => {
    let src = reader.result;
    let note = '';
    try {
      const p = await prepareStructureImage(src);
      if (p) {
        src = p.dataURL;
        preview.src = src;
        preview.hidden = false;
        if (p.trimmed && p.scaled) note = t('（已裁边并缩放）');
        else if (p.trimmed) note = t('（已裁边）');
        else if (p.scaled) note = t('（已缩放）');
      } else {
        preview.src = src; preview.hidden = false;
      }
    } catch { preview.src = src; preview.hidden = false; }
    status.textContent = t('识别中…（DECIMER 深度学习模型，首次调用需加载模型，约 1–2 分钟）');
    try {
      const data = await runOcr(src.split(',')[1]);
      $('smilesInput').value = data.smiles;
      status.className = 'status';
      status.textContent = t('识别成功：') + data.smiles + note +
        (data.confidence != null ? tp('（证据强度 {p}%）', { p: (data.confidence * 100).toFixed(0) }) : '') + t('，正在自动预测…');
      $('predictBtn').click();
    } catch (err) {
      status.className = 'status error';
      status.textContent = err.message;
    }
  };
  reader.readAsDataURL(file);
}

/**
 * 截图预处理：裁掉四周白边、把过小的图放大到 640 px、过大的图压到 1600 px。
 * DECIMER 对「结构式占满画面」的图像最稳，用户往往把整页截图或只截到一个小角，
 * 这一步把两种情况都拉回可用区间。返回 null 表示不值得处理（原图直接送）。
 */
async function prepareStructureImage(dataURL) {
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataURL;
  });
  const W0 = img.naturalWidth, H0 = img.naturalHeight;
  if (!W0 || !H0) return null;

  const MAX0 = 2400;                       // 先限一下，避免超大截图算得太慢
  const s0 = Math.min(1, MAX0 / Math.max(W0, H0));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(W0 * s0));
  cv.height = Math.max(1, Math.round(H0 * s0));
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(img, 0, 0, cv.width, cv.height);

  // 找非白像素的外接矩形（阈值 242，容忍扫描底灰）
  const { data } = ctx.getImageData(0, 0, cv.width, cv.height);
  const TH = 242;
  let x0 = cv.width, y0 = cv.height, x1 = -1, y1 = -1;
  for (let y = 0; y < cv.height; y++) {
    const row = y * cv.width * 4;
    for (let x = 0; x < cv.width; x++) {
      const i = row + x * 4;
      if (data[i] < TH || data[i + 1] < TH || data[i + 2] < TH) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }

  let crop = { x: 0, y: 0, w: cv.width, h: cv.height };
  let trimmed = false;
  if (x1 > x0 && y1 > y0) {
    const pad = Math.round(Math.min(cv.width, cv.height) * 0.02) + 6;
    const nx = Math.max(0, x0 - pad), ny = Math.max(0, y0 - pad);
    const nw = Math.min(cv.width - nx, x1 - x0 + 1 + pad * 2);
    const nh = Math.min(cv.height - ny, y1 - y0 + 1 + pad * 2);
    if (nw < cv.width * 0.98 || nh < cv.height * 0.98) {
      crop = { x: nx, y: ny, w: nw, h: nh };
      trimmed = true;
    }
  }

  const target = Math.min(1600, Math.max(640, crop.w));
  const scale = target / crop.w;
  const scaled = Math.abs(scale - 1) > 0.05;
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(crop.w * scale));
  out.height = Math.max(1, Math.round(crop.h * scale));
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.fillStyle = '#fff';
  octx.fillRect(0, 0, out.width, out.height);
  octx.drawImage(cv, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height);

  if (!trimmed && !scaled) return null;    // 已经合适，省一次编码
  return { dataURL: out.toDataURL('image/png'), trimmed, scaled, size: [out.width, out.height] };
}

/**
 * 调用图像识别。优先直连客户端选定的识别服务（云端共享 / 用户自建，需服务开启 CORS），
 * 失败则回落到站点服务端通道（并带上 url 让服务端代理，绕过浏览器跨域限制）。
 */
async function runOcr(b64) {
  const errors = [];
  if (state.recognizerUrl) {
    try {
      const r = await fetch(state.recognizerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: b64 }),
        signal: AbortSignal.timeout(180000),
      });
      if (r.ok) {
        const d = await r.json();
        if (d.smiles) return { smiles: d.smiles, confidence: d.confidence ?? null, source: t('识别服务') };
        errors.push('识别服务未返回 SMILES');
      } else {
        errors.push(tp('识别服务返回 {s}', { s: r.status }));
      }
    } catch (e) {
      errors.push(t('直连失败：') + (e.message || e));
    }
  }
  try {
    const r = await fetch('/api/recognize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64, url: state.recognizerUrl || undefined }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.fallback || d.error);
    return d;
  } catch (e) {
    throw new Error((errors.length ? errors.join('；') + '；' : '') + (e.message || e));
  }
}

document.querySelectorAll('.example').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('smilesInput').value = btn.dataset.smiles;
    $('predictBtn').click();
  });
});

// 名称 / CAS 号查询
$('nameQuery').addEventListener('click', async () => {
  const name = $('nameInput').value.trim();
  if (!name) return alert('请输入化合物名称或 CAS 号');
  const status = $('nameStatus');
  status.className = 'status';
  status.textContent = t('查询中…');
  try {
    const r = await fetch('/api/name2smiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error + (d.hint ? '（' + d.hint + '）' : ''));
    $('smilesInput').value = d.smiles;
    status.textContent = tp('已从 {s} 获取：{smi}', { s: d.source, smi: d.smiles });
    $('predictBtn').click();
  } catch (e) {
    status.className = 'status error';
    status.textContent = e.message;
  }
});
$('nameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('nameQuery').click();
});

// ============================ 模式一：预测与渲染 ============================

$('predictBtn').addEventListener('click', async () => {
  window.__predictT0 = performance.now();
  const smiles = $('smilesInput').value.trim();
  if (!smiles) return alert('请先输入 SMILES 或粘贴结构式截图');
  const btn = $('predictBtn');
  btn.disabled = true;
  btn.textContent = t('预测中…');
  try {
    const r = await fetch('/api/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smiles }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    state.result = data;
    state.smiles = smiles;
    renderAll(data);
  } catch (err) {
    alert('预测失败：' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = t('② 预测 NMR 谱');
  }
});

/** 按容器宽度设置画布 CSS 尺寸（引擎内部处理 HiDPI） */
function fitCanvas(canvas, h) {
  const w = Math.max(660, Math.min(canvas.parentElement.clientWidth || 900, 1200));
  canvas._cssW = w;
  canvas._cssH = h;
  return canvas;
}

/** 服务端同时给出中英文时，按当前语言取值 */
function LZ(zh, en) {
  return (window.I18N && window.I18N.lang === 'en' && en) ? en : (window.I18N ? window.I18N.t(zh) : zh);
}

function renderAll(data) {
  $('emptyHint').hidden = true;
  $('cdxmlBtn').disabled = false;
  const rs = $('runStatus');
  if (rs) {
    const dt = window.__predictT0 ? (performance.now() - window.__predictT0) / 1000 : 0;
    rs.hidden = false;
    rs.textContent = dt > 0 ? tp('分析完成 · {s} s', { s: dt.toFixed(1) }) : t('分析完成');
  }
  $('structurePreview').innerHTML = data.svg || '';
  $('formulaLine').textContent = tp('分子式 {f} · 共 {n} 个原子（含氢）', { f: data.formula, n: data.atomCount });

  const h1 = data.h1 || [], c13 = data.c13 || [];
  const hRange = h1.length
    ? [Math.min(...h1.map((s) => s.delta)) - 0.6, Math.max(...h1.map((s) => s.delta)) + 0.6]
    : [-0.3, 9.5];
  const cRange = c13.length
    ? [Math.min(...c13.map((s) => s.delta)) - 8, Math.max(...c13.map((s) => s.delta)) + 8]
    : [-5, 225];

  const A = state.annot;
  const NOTE = t('预测谱（经验库推算，非实测）');
  state.specs.h1 = new SV.Spec1D(fitCanvas($('canvas-h1'), 410), {
    signals: h1, isCarbon: false,
    formula: data.formula, frequency: A.frequency, solvent: A.solvent,
    showDeltaLabels: A.showDeltaLabels, showIntegral: A.showIntegral, note: NOTE,
    onHover: (s) => highlightRow('table-h1', s && s.delta),
  });
  state.specs.c13 = new SV.Spec1D(fitCanvas($('canvas-c13'), 390), {
    signals: c13, isCarbon: true,
    formula: data.formula, frequency: A.frequency, solvent: A.solvent,
    showDeltaLabels: A.showDeltaLabels, note: NOTE,
    onHover: (s) => highlightRow('table-c13', s && s.delta),
  });
  state.specs.hsqc = new SV.Spec2D(fitCanvas($('canvas-hsqc'), 540), {
    points: data.hsqc, h1, c13, mode: 'HSQC', hRange, cRange, color: '#d0342c',
    onClick: (p) => crossAssign('HSQC', p),
    formula: data.formula, frequency: A.frequency, solvent: A.solvent,
  });
  state.specs.hmbc = new SV.Spec2D(fitCanvas($('canvas-hmbc'), 540), {
    points: data.hmbc, h1, c13, mode: 'HMBC', hRange, cRange, color: '#d0342c',
    onClick: (p) => crossAssign('HMBC', p),
    formula: data.formula, frequency: A.frequency, solvent: A.solvent,
  });
  state.specs.cosy = new SV.Spec2D(fitCanvas($('canvas-cosy'), 540), {
    points: data.cosy, h1, c13, mode: 'COSY',
    hRange: hRange.slice(), cRange: hRange.slice(), color: '#d0342c',
    onClick: (p) => crossAssign('COSY', p),
    formula: data.formula, frequency: A.frequency, solvent: A.solvent,
  });

  renderH1Table(h1);
  renderC13Table(c13);
  renderAssign(data);
  switchTab('h1');
}

function redrawAll() {
  Object.values(state.specs).forEach((s) => {
    if (s && s.draw) { fitCanvas(s.canvas, s.canvas._cssH); s.draw(); }
  });
}

// ---------- 谱图标注设置（频率 / 溶剂 / 峰位标注 / 积分曲线） ----------
(function initAnnotControls() {
  const a = state.annot;
  $('nmrFreq').value = String(a.frequency);
  $('nmrSolvent').value = a.solvent;
  $('optDeltaLabels').checked = a.showDeltaLabels;
  $('optIntegral').checked = a.showIntegral;

  $('nmrFreq').addEventListener('change', (e) => {
    a.frequency = Number(e.target.value) || null; saveAnnot(); applyAnnot();
  });
  $('nmrSolvent').addEventListener('change', (e) => {
    a.solvent = e.target.value; saveAnnot(); applyAnnot();
  });
  $('optDeltaLabels').addEventListener('change', (e) => {
    a.showDeltaLabels = e.target.checked; saveAnnot(); applyAnnot();
  });
  $('optIntegral').addEventListener('change', (e) => {
    a.showIntegral = e.target.checked; saveAnnot(); applyAnnot();
  });
})();

// 切换语言后：重画所有已渲染的动态内容（谱图内文字 + 表格 + 面板）
if (window.I18N) {
  window.I18N.onChange(() => {
    Object.values(state.specs).forEach((sp) => {
      if (sp && sp.opts) sp.opts.note = t('预测谱（经验库推算，非实测）');
    });
    redrawAll();
    renderPeakTable();
    const d = state.result;
    if (d) {
      renderH1Table(d.h1 || []);
      renderC13Table(d.c13 || []);
      renderAssign(d);
    }
    if (state.lastMatch) renderMatchResult(state.lastMatch);
    const about = document.getElementById('mode-about');
    if (about && !about.hidden) renderAbout();
  });
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(redrawAll, 180);
});

// ---------- 归属表（含溯源） ----------

/** 由耦合列表推导一阶裂分标注（与后端规则一致），供用户改 J 后重算 */
function multipletFromCouplings(cs) {
  if (!cs || !cs.length) return 's';
  const names = ['s', 'd', 't', 'q', 'quint', 'sext', 'sept'];
  const merged = [];
  for (const c of [...cs].sort((a, b) => b.J - a.J)) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.J - c.J) < 0.05 && last.n === c.n) last.n += c.n;
    else merged.push({ n: c.n, J: c.J });
  }
  if (merged.length > 3) return 'm';
  return merged.map((c) => (c.n < names.length ? names[c.n] : 'm')).join('');
}

/** 把用户输入的 J 列表写回信号：按顺序覆盖已有耦合，多出的补 n=1，少的丢弃 */
function applyJList(sig, list) {
  const base = sig._couplingsDefault || sig.couplings || [];
  sig.couplings = list.map((J, i) => {
    const b = base[i] || { n: 1, kind: '3J', partnerDelta: null };
    return { J, n: b.n, kind: b.kind, partnerDelta: b.partnerDelta };
  });
  sig.multiplet = multipletFromCouplings(sig.couplings);
}

/* ================= 跨谱图归属：二维交叉峰 → 一维峰 → 原子 ================= */
function crossAssign(mode, pt) {
  const box = $('crossAssign');
  if (!box || !pt) return;
  const data = state.result || {};
  const h1 = data.h1 || [], c13 = data.c13 || [];
  const near = (arr, d) => arr.reduce((b, s) => (!b || Math.abs(s.delta - d) < Math.abs(b.delta - d) ? s : b), null);
  const hs = near(h1, pt.x);
  const cs = mode === 'COSY' ? near(h1, pt.y) : near(c13, pt.y);

  if (state.specs.h1) { state.specs.h1.activePeak = hs || null; state.specs.h1.draw(); }
  if (mode !== 'COSY' && state.specs.c13) { state.specs.c13.activePeak = cs || null; state.specs.c13.draw(); }
  highlightRow('table-h1', hs ? hs.delta : null);
  if (mode !== 'COSY') highlightRow('table-c13', cs ? cs.delta : null);

  const meaning = mode === 'HSQC' ? t('¹JCH：氢与该碳直接相连')
    : mode === 'HMBC' ? tp('²J/³JCH：相隔 {b} 键的远程相关', { b: pt.bonds || '2–3' })
    : t('³JHH：两个氢之间存在耦合');
  const hIdx = hs ? h1.indexOf(hs) + 1 : null;
  const cIdx = (mode !== 'COSY' && cs) ? c13.indexOf(cs) + 1 : null;

  box.hidden = false;
  box.innerHTML = `
    <div class="ca-head"><span class="badge">${mode}</span><b>${t('跨谱图归属')}</b><span class="hint">${meaning}</span></div>
    <div class="ca-rows">
      <div class="ca-row">
        <span class="ca-k">δH</span>
        <span class="ca-v">${pt.x.toFixed(2)} ppm</span>
        <span class="ca-a">${hs ? tp('¹H 峰 H-{i} · 原子 {a}', { i: hIdx, a: hs.atomIDs.join(', ') }) : t('¹H 谱中无对应峰')}</span>
        ${hs ? `<button class="secondary small" data-goto="h1" data-d="${hs.delta}">${t('在 ¹H 谱中查看')}</button>` : ''}
      </div>
      <div class="ca-row">
        <span class="ca-k">${mode === 'COSY' ? 'δH′' : 'δC'}</span>
        <span class="ca-v">${pt.y.toFixed(mode === 'COSY' ? 2 : 1)} ppm</span>
        <span class="ca-a">${cs ? (mode === 'COSY'
          ? tp('¹H 峰 H-{i} · 原子 {a}', { i: h1.indexOf(cs) + 1, a: cs.atomIDs.join(', ') })
          : tp('¹³C 峰 C-{i} · 原子 {a}', { i: cIdx, a: cs.atomIDs.join(', ') })) : t('无对应峰')}</span>
        ${cs ? `<button class="secondary small" data-goto="${mode === 'COSY' ? 'h1' : 'c13'}" data-d="${cs.delta}">${t(mode === 'COSY' ? '在 ¹H 谱中查看' : '在 ¹³C 谱中查看')}</button>` : ''}
      </div>
    </div>
    <p class="hint">${t('二维相关峰由连接表拓扑推导，不含强度信息；它是教学示意，不等同于实测二维谱。')}</p>`;
  scan(box);

  box.querySelectorAll('[data-goto]').forEach((b) => {
    b.addEventListener('click', () => {
      const tab = document.querySelector(`.tab[data-tab="${b.dataset.goto}"]`);
      if (tab) tab.click();
      const spec = b.dataset.goto === 'h1' ? state.specs.h1 : state.specs.c13;
      if (spec) spec.focusOn(+b.dataset.d);
    });
  });
}

/* ================= 预测谱 vs 实测谱对比 ================= */
const CMP_TOL = 0.25;

async function showCompare(smiles) {
  const box = $('compareBox');
  if (!box) return;
  box.hidden = false;
  box.innerHTML = `<p class="status">${t('正在生成该结构的预测谱…')}</p>`;
  try {
    const r = await fetch('/api/predict', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smiles }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'predict failed');

    const pred = (data.h1 || []).map((s) => ({ ...s }));
    const obs = (state.peaks || []).map((p) => ({ delta: p.delta, integral: p.integral || 1 }));

    // 一对一最近邻匹配（容差 CMP_TOL ppm）
    const usedO = new Set();
    const rows = [];
    for (const p of pred) {
      let bi = -1, bd = CMP_TOL + 1e-9;
      obs.forEach((o, i) => {
        if (usedO.has(i)) return;
        const d = Math.abs(o.delta - p.delta);
        if (d < bd) { bd = d; bi = i; }
      });
      if (bi >= 0) {
        usedO.add(bi);
        obs[bi].status = 'match';
        p._cmp = 'match';
        rows.push({ kind: 'match', pred: p, obs: obs[bi], dd: obs[bi].delta - p.delta });
      } else {
        p._cmp = 'pred-only';
        rows.push({ kind: 'pred-only', pred: p });
      }
    }
    obs.forEach((o, i) => { if (!usedO.has(i)) { o.status = 'obs-only'; rows.push({ kind: 'obs-only', obs: o }); } });
    rows.sort((a, b) => (b.pred ? b.pred.delta : b.obs.delta) - (a.pred ? a.pred.delta : a.obs.delta));

    const noteKey = 'spectra.notes.' + smiles;
    const notes = (() => { try { return JSON.parse(localStorage.getItem(noteKey) || '{}'); } catch { return {}; } })();
    const rowKey = (r) => (r.pred ? 'p' + r.pred.delta.toFixed(2) : 'o' + r.obs.delta.toFixed(2));

    box.innerHTML = `
      <h3>${t('预测谱与实测谱对比')}</h3>
      <div class="legend">
        <span><i class="lg lg-spec"></i>${t('预测（经验库）')}</span>
        <span><i class="lg lg-obs"></i>${t('实测（拾峰结果）')}</span>
        <span class="lg-mark">▲ ${t('仅实测')}</span>
        <span class="lg-mark">▼ ${t('仅预测')}</span>
      </div>
      <div class="canvas-wrap"><canvas id="compareCanvas"></canvas></div>
      <table class="no-upper">
        <tr><th>${t('信号')}</th><th>${t('预测')} δ (ppm)</th><th>${t('实测')} δ (ppm)</th><th>Δδ (ppm)</th>
            <th>${t('多重度 / J (预测)')}</th><th>${t('状态')}</th><th>${t('偏差原因（我的解释）')}</th></tr>
        ${rows.map((r) => {
          const k = rowKey(r);
          const jTxt = r.pred && r.pred.couplings && r.pred.couplings.length
            ? r.pred.couplings.map((c) => c.J.toFixed(1)).join(', ') : '—';
          const status = r.kind === 'match' ? `<span class="verdict ok">${t('匹配')}</span>`
            : r.kind === 'pred-only' ? `<span class="verdict mid">${t('仅预测')}</span>`
            : `<span class="verdict low">${t('仅实测')}</span>`;
          return `<tr>
            <td>${r.pred ? 'H-' + (pred.indexOf(r.pred) + 1) : '—'}</td>
            <td><b>${r.pred ? r.pred.delta.toFixed(2) : '—'}</b></td>
            <td><b>${r.obs ? r.obs.delta.toFixed(2) : '—'}</b></td>
            <td class="${r.kind === 'match' ? (Math.abs(r.dd) > 0.15 ? 'bad' : 'ok') : ''}">${r.kind === 'match' ? r.dd.toFixed(2) : '—'}</td>
            <td>${r.pred ? r.pred.multiplet + ' / ' + jTxt : '—'}</td>
            <td>${status}</td>
            <td><input class="cmp-note" data-k="${k}" value="${(notes[k] || '').replace(/"/g, '&quot;')}"
                 placeholder="${t('如：溶剂峰 / 检出限 / 预测偏差')}"></td>
          </tr>`;
        }).join('')}
      </table>
      <p class="note">${t('匹配容差 0.25 ppm。「仅预测」可能是检出限、弱相关或模型局限；「仅实测」可能是杂质、溶剂或库外结构。预测是可被实验检验的假设，不是答案。')}</p>`;
    scan(box);

    const A = state.annot;
    state.specs.compare = new SV.Spec1D(fitCanvas($('compareCanvas'), 360), {
      signals: pred, isCarbon: false,
      formula: data.formula, frequency: A.frequency, solvent: A.solvent,
      showDeltaLabels: true, showIntegral: false,
      note: t('预测谱（经验库推算，非实测）'),
      observed: obs,
    });

    box.querySelectorAll('.cmp-note').forEach((inp) => {
      inp.addEventListener('change', () => {
        notes[inp.dataset.k] = inp.value;
        try { localStorage.setItem(noteKey, JSON.stringify(notes)); } catch { /* 忽略 */ }
      });
    });
  } catch (e) {
    box.innerHTML = `<p class="status error">${t('生成失败')}：${e.message}</p>`;
  }
}

function renderH1Table(h1) {
  $('table-h1').innerHTML = `
    <tr><th>编号</th><th>δH (ppm)</th><th>积分</th><th>多重度</th><th>耦合常数 J (Hz)</th><th>归属原子</th>
        <th>匹配依据（HOSE 层 / 命中 / σ）</th><th>实测分布</th><th>证据强度</th></tr>
    ${h1.map((s, i) => `<tr data-delta="${s.delta}">
      <td>H-${i + 1}</td><td><b>${s.delta.toFixed(2)}</b>${s.labile ? ' *' : ''}</td>
      <td>${s.integral}H</td><td class="mult">${s.multiplet}</td>
      <td class="jcell">
        <input class="jinput" data-i="${i}" inputmode="decimal" spellcheck="false"
               value="${(s.couplings || []).map((c) => c.J).join(', ')}"
               title="${t('多个 J 用逗号分隔，例如 8.0, 2.0')}">
        <button class="jreset" data-i="${i}" title="${t('恢复预测值')}">↺</button>
      </td>
      <td>${s.atomIDs.join(', ')}</td>
      <td class="evi">${tp('{l} 层 / {n} 条 / ±{s}', { l: s.level, n: s.ncs, s: s.std })}</td>
      <td>${s.observedRange ? `${s.observedRange[0]}–${s.observedRange[1]}` : '—'}</td>
      <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td>
    </tr>`).join('')}`;
  scan($('table-h1'));
  bindRows('table-h1', state.specs.h1);
  bindJInputs(h1);
}

/** J 输入框：改 J → 重算多重度 → 重绘谱图；↺ 恢复预测值 */
function bindJInputs(h1) {
  const tbl = $('table-h1');
  tbl.querySelectorAll('.jinput').forEach((inp) => {
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('change', () => {
      const sig = h1[+inp.dataset.i];
      if (!sig) return;
      if (!sig._couplingsDefault) sig._couplingsDefault = JSON.parse(JSON.stringify(sig.couplings || []));
      const list = inp.value.split(/[,;\s]+/).map(Number).filter((v) => Number.isFinite(v) && v > 0);
      applyJList(sig, list);
      const row = inp.closest('tr');
      if (row) row.querySelector('.mult').textContent = sig.multiplet;
      if (state.specs.h1) state.specs.h1.draw();
    });
  });
  tbl.querySelectorAll('.jreset').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const sig = h1[+btn.dataset.i];
      if (!sig || !sig._couplingsDefault) return;
      sig.couplings = JSON.parse(JSON.stringify(sig._couplingsDefault));
      sig.multiplet = multipletFromCouplings(sig.couplings);
      const row = btn.closest('tr');
      if (row) {
        row.querySelector('.jinput').value = sig.couplings.map((c) => c.J).join(', ');
        row.querySelector('.mult').textContent = sig.multiplet;
      }
      if (state.specs.h1) state.specs.h1.draw();
    });
  });
}

function renderC13Table(c13) {
  $('table-c13').innerHTML = `
    <tr><th>编号</th><th>δC (ppm)</th><th>碳类型</th><th>归属原子</th>
        <th>匹配依据（HOSE 层 / 命中 / σ）</th><th>实测分布</th><th>证据强度</th></tr>
    ${c13.map((s, i) => `<tr data-delta="${s.delta}">
      <td>C-${i + 1}</td><td><b>${s.delta.toFixed(1)}</b></td><td>${s.cType || '—'}</td>
      <td>${s.atomIDs.join(', ')}</td>
      <td class="evi">${tp('{l} 层 / {n} 条 / ±{s}', { l: s.level, n: s.ncs, s: s.std })}</td>
      <td>${s.observedRange ? `${s.observedRange[0]}–${s.observedRange[1]}` : '—'}</td>
      <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td>
    </tr>`).join('')}`;
  scan($('table-c13'));
  bindRows('table-c13', state.specs.c13);
}

/** 峰表 ↔ 谱图联动：悬停高亮、点击聚焦 */
function bindRows(tableId, spec) {
  if (!spec) return;
  $(tableId).querySelectorAll('tr[data-delta]').forEach((tr) => {
    const d = +tr.dataset.delta;
    tr.addEventListener('mouseenter', () => spec.highlight(d));
    tr.addEventListener('mouseleave', () => spec.highlight(null));
    tr.addEventListener('click', () => spec.focusOn(d));
  });
}

function highlightRow(tableId, delta) {
  $(tableId).querySelectorAll('tr[data-delta]').forEach((tr) => {
    tr.classList.toggle('active', delta != null && Math.abs(+tr.dataset.delta - delta) < 1e-6);
  });
}

// ---------- 归属与溯源面板 ----------

function renderAssign(data) {
  const m = data.meta || {};
  const cs = m.confidenceSummary || {};
  const dbRows = (m.databases || []).map((d) => `
    <tr><td>${d.nucleus}</td><td>${d.name}</td><td>${d.hoseEntries.toLocaleString()}</td>
        <td>${d.spectra.toLocaleString()}</td><td>${d.file}</td></tr>`).join('');
  $('assignPanel').innerHTML = `
    <h3>证据强度总览</h3>
    <p class="note">${tp('判据：{r}', { r: LZ(m.confidenceRule, m.confidenceRuleEn) || '—' })}</p>
    <table>
      <tr><th>谱图</th><th>信号数</th><th>高</th><th>中</th><th>低</th></tr>
      <tr><td>¹H</td><td>${cs.h1?.count ?? 0}</td><td>${cs.h1?.high ?? 0}</td>
          <td>${cs.h1?.mid ?? 0}</td><td>${cs.h1?.low ?? 0}</td></tr>
      <tr><td>¹³C</td><td>${cs.c13?.count ?? 0}</td><td>${cs.c13?.high ?? 0}</td>
          <td>${cs.c13?.mid ?? 0}</td><td>${cs.c13?.low ?? 0}</td></tr>
    </table>
    <h3>数据来源</h3>
    <table>
      <tr><th>核</th><th>数据库</th><th>HOSE 码条目</th><th>统计谱图数</th><th>库文件</th></tr>
      ${dbRows}
    </table>
    <h3>方法</h3>
    <p class="note">${LZ(m.method, m.methodEn) || ''}</p>
    <p class="note">${tp('二维谱规则：{r}', { r: LZ(m.twoDRule, m.twoDRuleEn) || '' })}</p>
    <h3>引用</h3>
    <p class="note">${LZ(m.citation, m.citationEn) || ''}</p>
    <h3>逐条信号匹配依据</h3>
    <table>
      <tr><th>信号</th><th>δ (ppm)</th><th>HOSE 层</th><th>命中记录</th><th>σ</th><th>实测分布</th><th>证据强度</th></tr>
      ${(data.h1 || []).map((s, i) => `<tr><td>H-${i + 1}</td><td>${s.delta.toFixed(2)}</td>
        <td>${s.level}</td><td>${s.ncs}</td><td>±${s.std}</td>
        <td>${s.observedRange ? s.observedRange.join('–') : '—'}</td>
        <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td></tr>`).join('')}
      ${(data.c13 || []).map((s, i) => `<tr><td>C-${i + 1}</td><td>${s.delta.toFixed(1)}</td>
        <td>${s.level}</td><td>${s.ncs}</td><td>±${s.std}</td>
        <td>${s.observedRange ? s.observedRange.join('–') : '—'}</td>
        <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td></tr>`).join('')}
    </table>
    <p class="footnote">${tp('预测时间：{t}。低证据强度表示数据库中相似化学环境样本稀少，需结合文献核对。', { t: m.predictedAt || '—' })}</p>`;
  scan($('assignPanel'));
}

// ---------- 数据来源总览（模式三） ----------

async function renderAbout() {
  const m = state.result?.meta;
  let libInfo = '';
  try {
    const h = await (await fetch('/api/health')).json();
    libInfo = `<p class="note">${tp('内置化合物库：{n} 个常见化合物（用于「谱图 → 结构」匹配）。', { n: `<b>${h.librarySize}</b>` })}</p>`;
  } catch { /* 忽略 */ }

  const dbRows = m ? (m.databases || []).map((d) => `
    <tr><td>${d.nucleus}</td><td>${d.name}</td><td>${d.hoseEntries.toLocaleString()}</td>
        <td>${d.spectra.toLocaleString()}</td><td>${d.file}</td></tr>`).join('') : '';

  $('aboutPanel').innerHTML = `
    <h3>1. 化学位移预测：HOSE 码 + NMRShiftDB2</h3>
    <p class="note">${tb('about1')}</p>
    <table>
      <tr><th>核</th><th>数据库</th><th>HOSE 码条目</th><th>统计谱图数</th><th>库文件</th></tr>
      ${dbRows || '<tr><td colspan="5">（预测一次后显示实际库规模）</td></tr>'}
    </table>
    <p class="note">${tb('about2')}</p>
    ${libInfo}

    <h3>2. 二维谱：由分子连接表拓扑推导（非查表）</h3>
    <p class="note">${tb('about3')}</p>

    <h3>3. 结构式图像识别：DECIMER Image Transformer</h3>
    <p class="note">${tb('about4')}</p>

    <h3>4. 结构 → ChemDraw：CDXML 导出</h3>
    <p class="note">${tb('about5')}</p>

    <h3>5. 谱图 → 结构：库检索（不是从头解析）</h3>
    <p class="note">${tb('about6')}</p>`;
  scan($('aboutPanel'));
}

// ---------- Tab ----------

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-page').forEach((p) => (p.hidden = p.id !== `page-${name}`));
  requestAnimationFrame(() => {
    const s = state.specs[name];
    if (s && s.draw) { fitCanvas(s.canvas, s.canvas._cssH); s.draw(); }
  });
}

// ---------- CDXML 导出 ----------

$('cdxmlBtn').addEventListener('click', async () => {
  if (!state.smiles) return;
  const r = await fetch('/api/cdxml', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ smiles: state.smiles, name: state.result?.formula || 'structure' }),
  });
  if (!r.ok) return alert('CDXML 生成失败：' + (await r.json()).error);
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(state.result?.formula || 'structure').replace(/[^\w]/g, '')}.cdxml`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ============================ 模式二：谱图 → 结构 ============================

const specCanvas = $('specCanvas');
let specImage = null;        // 已加载的 Image 对象
let specImageData = null;    // 像素数据（用于拾峰）
let calibrating = false;
let dragRegion = null;       // 拖拽中的框选 {x1,y1,x2,y2}
state.scanRegion = null;     // 已确定的扫描区域（null = 整图）

$('specDropZone').addEventListener('click', () => $('specFileInput').click());
$('specFileInput').addEventListener('change', (e) => {
  if (e.target.files[0]) loadSpectrumImage(e.target.files[0]);
});

function loadSpectrumImage(file) {
  if (!file) return;
  state.lastSpecFile = file;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      specImage = img;
      // 适配到容器宽度（上限 900），避免横向滚动导致点击位置错位
      const maxW = Math.min(900, specCanvas.parentElement.clientWidth || 900);
      const scale = Math.min(1, maxW / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
      const dpr = window.devicePixelRatio || 1;
      specCanvas._cssW = w; specCanvas._cssH = h;
      specCanvas.width = Math.round(w * dpr);
      specCanvas.height = Math.round(h * dpr);
      specCanvas.style.width = w + 'px';
      specCanvas.style.height = h + 'px';
      const ctx = specCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(img, 0, 0, w, h);
      specImageData = ctx.getImageData(0, 0, specCanvas.width, specCanvas.height);
      state.calib = [];
      state.peaks = [];
      renderPeakTable();
      $('specStatus').className = 'status';
      $('specStatus').textContent = tp('已载入谱图（{w}×{h}）。请点「开始标定」并点选两个已知化学位移位置。', { w, h });
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// ---- 坐标轴标定 ----
$('calibBtn').addEventListener('click', () => {
  if (!specImage) {
    $('specStatus').className = 'status error';
    $('specStatus').textContent = t('请先上传谱图图片');
    return;
  }
  calibrating = true;
  state.calib = [];
  $('specStatus').className = 'status';
  $('specStatus').textContent = t('标定中：请点击第一个点（对应「点 A」的 ppm 值）');
  redrawSpecCanvas();
});

specCanvas.addEventListener('click', (e) => {
  if (!specImage) return;
  if (calibrating) {
    const rect = specCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    state.calib.push({ x, dpr: window.devicePixelRatio || 1 });
    if (state.calib.length === 1) {
      $('specStatus').className = 'status';
      $('specStatus').textContent = tp('已取点 A（x={x}px，δ={v}）。请点击第二个点。', { x: x.toFixed(0), v: $('calibA').value });
    } else if (state.calib.length >= 2) {
      calibrating = false;
      $('specStatus').className = 'status';
      $('specStatus').textContent = tp('标定完成：A={a} ppm，B={b} ppm。可点「自动拾峰」。', { a: $('calibA').value, b: $('calibB').value });
    }
    redrawSpecCanvas();
  } else if (state.scanRegion) {
    // 单击清除框选
    state.scanRegion = null;
    $('specStatus').className = 'status';
    $('specStatus').textContent = t('已恢复整图扫描');
    redrawSpecCanvas();
  }
});

// 框选扫描区域（排除标题、分子式等无关文字）：拖拽画出矩形
specCanvas.addEventListener('mousedown', (e) => {
  if (calibrating || !specImage) return;
  const rect = specCanvas.getBoundingClientRect();
  dragRegion = { x1: e.clientX - rect.left, y1: e.clientY - rect.top };
});
specCanvas.addEventListener('mousemove', (e) => {
  if (!dragRegion || calibrating) return;
  const rect = specCanvas.getBoundingClientRect();
  dragRegion.x2 = e.clientX - rect.left;
  dragRegion.y2 = e.clientY - rect.top;
  redrawSpecCanvas(dragRegion);
});
window.addEventListener('mouseup', (e) => {
  if (!dragRegion || calibrating) { dragRegion = null; return; }
  const rect = specCanvas.getBoundingClientRect();
  dragRegion.x2 = e.clientX - rect.left;
  dragRegion.y2 = e.clientY - rect.top;
  const w = Math.abs(dragRegion.x2 - dragRegion.x1), h = Math.abs(dragRegion.y2 - dragRegion.y1);
  if (w > 12 && h > 12) {
    state.scanRegion = {
      x1: Math.min(dragRegion.x1, dragRegion.x2), x2: Math.max(dragRegion.x1, dragRegion.x2),
      y1: Math.min(dragRegion.y1, dragRegion.y2), y2: Math.max(dragRegion.y1, dragRegion.y2),
    };
    $('specStatus').className = 'status';
    $('specStatus').textContent = tp('扫描区域已设为 ({x1},{y1})–({x2},{y2})，可点「自动拾峰」。再次单击画布可恢复整图。', { x1: state.scanRegion.x1.toFixed(0), y1: state.scanRegion.y1.toFixed(0), x2: state.scanRegion.x2.toFixed(0), y2: state.scanRegion.y2.toFixed(0) });
  }
  dragRegion = null;
  redrawSpecCanvas();
});

$('calibClear').addEventListener('click', () => {
  state.calib = [];
  calibrating = false;
  $('specStatus').className = 'status';
  $('specStatus').textContent = t('已清除标定');
  redrawSpecCanvas();
});

function redrawSpecCanvas(dragRect) {
  if (!specImage) return;
  const ctx = specCanvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, specCanvas._cssW, specCanvas._cssH);
  ctx.drawImage(specImage, 0, 0, specCanvas._cssW, specCanvas._cssH);

  // 框选区域
  const region = dragRect || state.scanRegion;
  if (region && region.x2 != null) {
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#1f6fb2'; ctx.lineWidth = 1.4;
    ctx.fillStyle = 'rgba(31,111,178,0.08)';
    const x = Math.min(region.x1, region.x2), y = Math.min(region.y1, region.y2);
    const w = Math.abs(region.x2 - region.x1), h = Math.abs(region.y2 - region.y1);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  state.calib.forEach((p, i) => {
    ctx.strokeStyle = '#1f6fb2'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(p.x, 0); ctx.lineTo(p.x, specCanvas._cssH); ctx.stroke();
    ctx.fillStyle = '#1f6fb2';
    ctx.beginPath(); ctx.arc(p.x, specCanvas._cssH - 6, 4, 0, Math.PI * 2); ctx.fill();
    ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(i === 0 ? $('calibA').value : $('calibB').value, p.x, specCanvas._cssH - 12);
  });

  const map = calibMap();
  const yBase = state.scanRegion ? state.scanRegion.y2 : specCanvas._cssH * 0.55;
  state.peaks.forEach((pk) => {
    const x = pk._x != null ? pk._x : (map ? ppmToX(map, pk.delta) : null);
    if (x == null) return;
    ctx.strokeStyle = '#b03030'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, yBase); ctx.stroke();
    ctx.fillStyle = '#b03030'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(pk.delta.toFixed(2), x, 14);
  });
}

/** 由两个标定点得到 x↔ppm 线性映射；未标定返回 null */
function calibMap() {
  if (state.calib.length < 2) return null;
  const x1 = state.calib[0].x, x2 = state.calib[1].x;
  const p1 = parseFloat($('calibA').value), p2 = parseFloat($('calibB').value);
  if (!isFinite(p1) || !isFinite(p2) || Math.abs(x2 - x1) < 1e-6) return null;
  return { x1, x2, p1, p2, dpr: state.calib[0].dpr || 1 };
}
function xToPpm(m, x) { return m.p1 + ((x - m.x1) / (m.x2 - m.x1)) * (m.p2 - m.p1); }
function ppmToX(m, ppm) { return m.x1 + ((ppm - m.p1) / (m.p2 - m.p1)) * (m.x2 - m.x1); }

// ---- 自动拾峰 ----
$('pickSens').addEventListener('input', (e) => { $('pickSensVal').textContent = e.target.value + '%'; });

$('pickBtn').addEventListener('click', () => {
  const m = calibMap();
  if (!m) {
    $('specStatus').className = 'status error';
    $('specStatus').textContent = t('请先完成坐标轴标定（点两个已知化学位移的位置）');
    return;
  }
  if (!specImageData) return;
  const peaks = detectPeaks(specImageData, specCanvas, +$('pickSens').value, m);
  if (!peaks.length) {
    $('specStatus').className = 'status warn';
    $('specStatus').textContent = t('未检测到峰 —— 可降低灵敏度重试、用鼠标框选谱图主体区域，或直接手工录入峰位');
    return;
  }
  state.peaks = peaks.map((p) => ({
    delta: +p.ppm.toFixed(2), integral: 1, _x: p.x,
    sub: p.sub || 1,
    range: p.sub > 1 ? [+p.ppmFrom.toFixed(2), +p.ppmTo.toFixed(2)] : null,
  }));
  renderPeakTable();
  redrawSpecCanvas();
  const multi = peaks.filter((p) => p.sub > 1).length;
  $('specStatus').className = 'status';
  $('specStatus').textContent = tp('拾到 {n} 个峰。请核对峰位并填写积分，然后点「匹配结构」。', { n: peaks.length })
    + (multi ? tp('（其中 {m} 组为多重峰，已按峰中心合并）', { m: multi }) : '');
});

$('pickClear').addEventListener('click', () => {
  state.peaks = [];
  renderPeakTable();
  redrawSpecCanvas();
});

/**
 * 自动拾峰：
 *  1) 限定在用户框选的扫描区域（默认整图）
 *  2) 屏蔽「整行/整列贯通」的框线、坐标轴线、积分曲线（覆盖率 >55% 视为线）
 *  3) 逐列找最顶端墨迹 → 峰高轮廓 → 阈值分段取极大值 → 合并近邻
 * @returns [{x, ppm, height}]
 */
function detectPeaks(imgData, canvas, sensPct, map) {
  const dpr = map.dpr;
  const W = imgData.width, H = imgData.height;
  const px = imgData.data;
  const cssW = canvas._cssW, cssH = canvas._cssH;

  // 扫描区域（CSS 像素）
  const r = state.scanRegion || { x1: 0, y1: 0, x2: cssW, y2: cssH };
  const x1 = Math.max(0, Math.floor(r.x1)), x2 = Math.min(cssW, Math.ceil(r.x2));
  const y1 = Math.max(0, Math.floor(r.y1)), y2 = Math.min(cssH, Math.ceil(r.y2));
  if (x2 - x1 < 8 || y2 - y1 < 8) return [];

  // 判断极性：整图偏暗说明是「浅色墨迹画在深色背景上」
  let sum = 0, n = 0;
  for (let i = 0; i < px.length; i += 4 * 37) { sum += (px[i] + px[i + 1] + px[i + 2]) / 3; n++; }
  const inverted = sum / Math.max(n, 1) < 128;
  const isInk = (r0, g, b) => {
    const lum = (r0 + g + b) / 3;
    return inverted ? lum > 110 : lum < 170;
  };

  const colW = x2 - x1, rowH = y2 - y1;
  const ink = new Uint8Array(colW * rowH);
  const rowCnt = new Int32Array(rowH);
  const colCnt = new Int32Array(colW);
  for (let cx = 0; cx < colW; cx++) {
    const sx = Math.min(W - 1, Math.round((x1 + cx) * dpr));
    for (let cy = 0; cy < rowH; cy++) {
      const sy = Math.min(H - 1, Math.round((y1 + cy) * dpr));
      const i = (sy * W + sx) * 4;
      if (isInk(px[i], px[i + 1], px[i + 2])) {
        ink[cy * colW + cx] = 1;
        rowCnt[cy]++; colCnt[cx]++;
      }
    }
  }

  // 线掩膜：横行覆盖率过高 → 框线/轴线/积分曲线（先剔除，避免把峰和边框连成一个域）
  const rowIsLine = new Uint8Array(rowH);
  const colIsLine = new Uint8Array(colW);
  for (let cy = 0; cy < rowH; cy++) if (rowCnt[cy] > colW * 0.55) rowIsLine[cy] = 1;
  for (let cx = 0; cx < colW; cx++) {
    if (colCnt[cx] > rowH * 0.85) { colIsLine[cx] = 1; continue; }
    if (ink[cx] && ink[colW + cx]) colIsLine[cx] = 1; // 触及区域顶部的竖线（边框/网格）
  }

  // ---- 局部放大图（inset）屏蔽 ----
  // 放大图是一个带边框的小方框：框线是长度占 12%–65% 宽、仅 1–3 px 厚的横线，
  // 上下两条平行、x 范围几乎重合。落在框内的墨迹属于放大谱，不参与主谱拾峰，
  // 否则它会顶替该列的最顶端墨迹，在曲线上造成一个假宽带。
  const runsByRow = [];
  for (let cy = 0; cy < rowH; cy++) {
    if (rowCnt[cy] < colW * 0.12) continue;
    let st = -1;
    for (let cx = 0; cx <= colW; cx++) {
      const on = cx < colW && ink[cy * colW + cx];
      if (on && st < 0) st = cx;
      if (!on && st >= 0) {
        const len = cx - st;
        if (len >= colW * 0.12 && len <= colW * 0.65) runsByRow.push({ row: cy, s: st, e: cx - 1, len });
        st = -1;
      }
    }
  }
  const boxOpen = [];
  const insetBoxes = [];
  for (const r of runsByRow) {
    const hit = boxOpen.findIndex((o) => r.row - o.row >= 18
      && Math.min(o.e, r.e) - Math.max(o.s, r.s) > Math.min(o.len, r.len) * 0.8);
    if (hit >= 0) {
      const o = boxOpen[hit];
      insetBoxes.push({ s: Math.max(o.s, r.s), e: Math.min(o.e, r.e), top: o.row, bot: r.row });
      boxOpen.splice(hit, 1);
    } else boxOpen.push(r);
  }
  for (const b of insetBoxes) {
    for (let cy = Math.max(0, b.top); cy <= Math.min(rowH - 1, b.bot); cy++) {
      for (let cx = b.s; cx <= b.e; cx++) ink[cy * colW + cx] = 0;
    }
    for (let cx = Math.max(0, b.s); cx <= Math.min(colW - 1, b.e); cx++) colIsLine[cx] = 1;
  }

  // 基线 = 最下方的「整行贯通线」（坐标轴），其下方的刻度数字、轴标题全部排除
  let baseline = -1;
  for (let cy = rowH - 1; cy >= 0; cy--) if (rowIsLine[cy]) { baseline = cy; break; }
  if (baseline < 0) {
    const tops = [];
    for (let cx = 0; cx < colW; cx++) {
      if (colIsLine[cx]) continue;
      for (let cy = 0; cy < rowH; cy++) if (ink[cy * colW + cx]) { tops.push(cy); break; }
    }
    if (tops.length < colW * 0.15) return [];
    tops.sort((a, b) => a - b);
    baseline = tops[Math.floor(tops.length * 0.9)];
  }

  // ---- 连通域分析：只保留「垂到基线附近」的曲线连通域，悬空文字自动剔除 ----
  const compId = new Int32Array(colW * rowH).fill(-1);
  const comps = [];
  const stack = [];
  for (let cy = 0; cy < baseline; cy++) {
    for (let cx = 0; cx < colW; cx++) {
      const idx = cy * colW + cx;
      if (!ink[idx] || rowIsLine[cy] || colIsLine[cx] || compId[idx] >= 0) continue;
      const id = comps.length;
      const comp = { minRow: cy, maxRow: cy, minCol: cx, maxCol: cx, size: 0 };
      comps.push(comp);
      compId[idx] = id;
      stack.push(idx);
      while (stack.length) {
        const cur = stack.pop();
        const r = (cur / colW) | 0, c = cur % colW;
        comp.size++;
        if (r < comp.minRow) comp.minRow = r;
        if (r > comp.maxRow) comp.maxRow = r;
        if (c < comp.minCol) comp.minCol = c;
        if (c > comp.maxCol) comp.maxCol = c;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= baseline || nc < 0 || nc >= colW) continue;
            const ni = nr * colW + nc;
            if (ink[ni] && !rowIsLine[nr] && !colIsLine[nc] && compId[ni] < 0) {
              compId[ni] = id;
              stack.push(ni);
            }
          }
        }
      }
    }
  }
  // 曲线连通域：最低点垂到基线附近（±15px）；悬空的 δ 标注、标题离基线远，被剔除
  const keep = comps.map((c) => baseline - c.maxRow <= 15);
  const top = new Array(colW).fill(NaN);
  for (let cy = 0; cy < baseline; cy++) {
    if (rowIsLine[cy]) continue;
    for (let cx = 0; cx < colW; cx++) {
      if (colIsLine[cx] || !Number.isNaN(top[cx])) continue;
      const idx = cy * colW + cx;
      if (ink[idx] && compId[idx] >= 0 && keep[compId[idx]]) top[cx] = cy;
    }
  }

  const height = top.map((v) => (Number.isNaN(v) ? 0 : Math.max(0, baseline - v)));
  const maxH = Math.max(...height, 1);
  const thr = Math.max(2, (sensPct / 100) * maxH);

  // 阈值分段：每段取极大值
  const out = [];
  let run = null;
  for (let cx = 0; cx < colW; cx++) {
    if (height[cx] > thr) {
      if (!run) run = { start: cx, best: cx, bestH: height[cx] };
      else if (height[cx] > run.bestH) { run.best = cx; run.bestH = height[cx]; }
    } else if (run) {
      if (cx - run.start >= 2) out.push({ x: x1 + run.best, height: run.bestH });
      run = null;
    }
  }
  if (run && colW - run.start >= 2) out.push({ x: x1 + run.best, height: run.bestH });

  // ---- 多重峰合并 ----
  // 同一天线内的多个子峰（三重峰、双二重峰）应记作一个峰位，取强度加权中心。
  // 合并窗口由标定换算：0.06 ppm 对应的像素数，夹在 3–10 px 之间；
  // 太小的窗口会把一个三重峰拆成三行，太大的窗口会把相邻的两个峰粘在一起。
  // 两个条件同时成立才合并：位移差 ≤ 0.05 ppm（真实 J 耦合的量级），像素差 ≤ 30 px
  // （防止放大到 1 ppm 满屏时把两个独立信号粘在一起）。只看像素会在不同缩放下误判。
  const MERGE_PPM = 0.05, MERGE_PX_MAX = 30;
  const groups = [];
  for (const p of out) {
    const last = groups[groups.length - 1];
    if (last) {
      const prev = last[last.length - 1];
      const dppm = Math.abs(xToPpm(map, p.x) - xToPpm(map, prev.x));
      if (p.x - prev.x <= MERGE_PX_MAX && dppm <= MERGE_PPM) { last.push(p); continue; }
    }
    groups.push([p]);
  }
  return groups.map((g) => {
    const wsum = g.reduce((a, p) => a + p.height, 0) || 1;
    const xc = g.reduce((a, p) => a + p.x * p.height, 0) / wsum;
    const ppm = xToPpm(map, xc);
    const hi = xToPpm(map, g[0].x);          // 位移大的一端（x 小）
    const lo = xToPpm(map, g[g.length - 1].x);
    return {
      x: Math.round(xc),
      height: Math.max(...g.map((p) => p.height)),
      ppm,
      sub: g.length,                          // 子峰数：>1 说明是多重峰
      ppmFrom: Math.max(hi, lo),
      ppmTo: Math.min(hi, lo),
    };
  })
    .filter((p) => isFinite(p.ppm))
    .sort((a, b) => b.ppm - a.ppm);
}

// ---- 峰列表编辑 ----

function renderPeakTable() {
  const tbl = $('peakTable');
  if (!state.peaks.length) {
    tbl.innerHTML = '<tr><th>δ (ppm)</th><th>积分</th><th>操作</th></tr>'
      + '<tr><td colspan="3" class="empty">尚无峰位 —— 自动拾峰，或点「+ 添加一行」手工录入</td></tr>';
    scan(tbl);
    return;
  }
  tbl.innerHTML = `
    <tr><th>δ (ppm)</th><th>积分</th><th>操作</th></tr>
    ${state.peaks.map((p, i) => `<tr>
      <td><input type="number" step="0.01" value="${p.delta}" data-i="${i}" class="pk-delta"></td>
      <td><input type="number" step="1" min="1" value="${p.integral}" data-i="${i}" class="pk-int"></td>
      <td><button class="linkbtn" data-del="${i}">删除</button></td>
    </tr>`).join('')}`;
  scan(tbl);
  tbl.querySelectorAll('.pk-delta').forEach((el) => el.addEventListener('change', (e) => {
    state.peaks[+e.target.dataset.i].delta = parseFloat(e.target.value) || 0;
    redrawSpecCanvas();
  }));
  tbl.querySelectorAll('.pk-int').forEach((el) => el.addEventListener('change', (e) => {
    state.peaks[+e.target.dataset.i].integral = Math.max(1, parseInt(e.target.value, 10) || 1);
  }));
  tbl.querySelectorAll('[data-del]').forEach((el) => el.addEventListener('click', (e) => {
    state.peaks.splice(+e.target.dataset.del, 1);
    renderPeakTable();
    redrawSpecCanvas();
  }));
}

$('addPeak').addEventListener('click', () => {
  state.peaks.push({ delta: 0, integral: 1 });
  renderPeakTable();
});

// ---- 匹配结构 ----

$('matchBtn').addEventListener('click', async () => {
  if (!state.peaks.length) return alert('请先拾峰或手工录入至少一个峰位');
  const btn = $('matchBtn');
  btn.disabled = true;
  btn.textContent = t('匹配中…');
  $('matchStatus').className = 'status';
  $('matchStatus').textContent = t('正在与化合物库比对…');
  try {
    const r = await fetch('/api/library/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        h1: state.peaks.map((p) => ({ delta: p.delta, integral: p.integral })),
        formula: $('matchFormula').value.trim(),
        topN: 6,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    state.lastMatch = d;
    renderMatchResult(d);
    $('matchStatus').textContent = tp('已在 {n} 个化合物中完成比对', { n: d.librarySize });
  } catch (e) {
    $('matchStatus').className = 'status error';
    $('matchStatus').textContent = t('匹配失败：') + e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = t('⑤ 匹配结构');
  }
});

function renderMatchResult(d) {
  const box = $('matchResult');
  const best = d.candidates[0]?.score || 0;
  const gap = d.candidates.length > 1 ? (d.candidates[0].score - d.candidates[1].score) : 99;
  box.innerHTML = `
    <div class="verdict ${best >= 85 ? 'ok' : best >= 60 ? 'mid' : 'low'}">
      <b>匹配结论：</b>${LZ(d.verdict, d.verdictEn)}
    </div>
    <p class="note">${tp('打分参数：¹H 容差 {a} ppm · ¹³C 容差 {b} ppm · 预测峰包络合并阈值 {c} ppm', { a: d.tolerance.h1, b: d.tolerance.c13, c: d.clusterThreshold.h1 })}</p>
    <div class="reliability">
      ${d.candidates.length > 1 ? `<span class="gap">${tp('得分差 #1 − #2：{g} 分', { g: gap.toFixed(1) })}</span>` : ''}
      ${best < 60 ? `<span class="verdict low">${t('无可靠匹配')}</span>` : ''}
      ${(best < 60 || gap < 5) ? `<span class="hint">${t('最高分不足或与第二名过于接近时，第一名不可采信：真实结构可能不在内置库中。')}</span>` : ''}
    </div>
    <div class="oom-bar">
      <button id="noneOfCandidates" class="secondary">${t('以上候选都不是')}</button>
      <span class="hint">${t('如果都不像，就不要硬选一个 —— 库检索只能给出“最像”的结构。')}</span>
    </div>
    <div id="oomPanel" class="oom-panel" hidden>
      <h3>${t('库外结构判定')}</h3>
      <p class="hint">${t('没有候选被接受。库内检索只能给出最像的结构；若真实化合物不在库中，第一名必然是错的。')}</p>
      <div class="oom-grid">
        <label>${t('分子式')}<input type="text" id="oomFormula" placeholder="C9H8O4" spellcheck="false"></label>
        <label>${t('红外特征峰 (cm⁻¹)')}<input type="text" id="oomIR" placeholder="${t('如 1715, 1600, 1250')}" spellcheck="false"></label>
        <label>${t('质谱 m/z')}<input type="text" id="oomMS" placeholder="${t('如 180, 138, 43')}" spellcheck="false"></label>
      </div>
      <label class="oom-note">${t('我的推断')}
        <textarea id="oomNote" rows="3" placeholder="${t('结合分子式、红外与质谱，说明你认为的结构或下一步实验')}"></textarea>
      </label>
      <div class="cand-actions">
        <button id="oomSave" class="primary small">${t('记录此结论')}</button>
        <span id="oomStatus" class="status"></span>
      </div>
    </div>
    <div class="candidates">
      ${d.candidates.map((c, i) => `
        <div class="candidate ${i === 0 ? 'first' : ''}">
          <div class="cand-head">
            <span class="rank">#${i + 1}</span>
            <span class="cname">${(window.I18N && window.I18N.lang === 'en') ? (c.name || c.cn) : (c.cn || c.name)}</span>
            <span class="cform">${c.formula}</span>
            <span class="score">${tp('{s} 分', { s: c.score })}</span>
            ${c.formulaMatch ? '<span class="badge ok">分子式一致</span>' : ''}
            ${c.score1H != null ? `<span class="subscore">¹H ${c.score1H}</span>` : ''}
            ${c.score13C != null ? `<span class="subscore">¹³C ${c.score13C}</span>` : ''}
          </div>
          <div class="cand-body">
            <div class="cand-svg">${c.svg || ''}</div>
            <div class="cand-detail">
              <code>${c.smiles}</code>
              <table class="mini">
                <tr><th>观测 δH</th><th>预测 δH</th><th>偏差</th><th>积分</th></tr>
                ${c.peakMatch.map((p) => `<tr>
                  <td>${p.observed.toFixed(2)}</td>
                  <td>${p.predicted != null ? p.predicted.toFixed(2) : '—'}</td>
                  <td class="${p.matched ? 'ok' : 'bad'}">${p.deviation != null ? p.deviation.toFixed(2) : '—'}</td>
                  <td>${p.integral ?? ''}H</td>
                </tr>`).join('')}
              </table>
              <p class="note">${tp('未匹配观测峰 {a} 个 · 未匹配预测包络 {b} 个', { a: c.unmatchedObserved, b: c.unmatchedPredicted })}</p>
              <div class="cand-actions">
                <button class="secondary small" data-use="${encodeURIComponent(c.smiles)}">载入此结构 → 预测谱图</button>
                <button class="primary small" data-cmp="${encodeURIComponent(c.smiles)}">与实测谱对比</button>
              </div>
            </div>
          </div>
        </div>`).join('')}
    </div>`;
  scan(box);

  // ---- 库外结构判定 ----
  const noneBtn = $('noneOfCandidates'), panel = $('oomPanel');
  if (noneBtn && panel) {
    noneBtn.addEventListener('click', () => {
      const open = panel.hidden;
      panel.hidden = !open;
      noneBtn.classList.toggle('active', open);
      const list = box.querySelector('.candidates');
      if (list) list.classList.toggle('rejected', open);
      if (open) {
        state.oom = state.oom || { accepted: false };
        const f = $('matchFormula');
        if (f && !$('oomFormula').value) $('oomFormula').value = f.value.trim();
      } else {
        state.oom = null;
      }
    });
  }
  const oomSave = $('oomSave');
  if (oomSave) {
    oomSave.addEventListener('click', () => {
      state.oom = {
        accepted: false,
        formula: $('oomFormula').value.trim(),
        ir: $('oomIR').value.trim(),
        ms: $('oomMS').value.trim(),
        note: $('oomNote').value.trim(),
        ts: new Date().toISOString(),
      };
      try { localStorage.setItem('spectra.oom.last', JSON.stringify(state.oom)); } catch { /* 忽略 */ }
      $('oomStatus').textContent = t('已记录在本机；保存到云端时会一并带上。');
    });
  }

  box.querySelectorAll('[data-cmp]').forEach((btn) => {
    btn.addEventListener('click', () => showCompare(decodeURIComponent(btn.dataset.cmp)));
  });
  box.querySelectorAll('[data-use]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('smilesInput').value = decodeURIComponent(btn.dataset.use);
      document.querySelector('.mode[data-mode="forward"]').click();
      $('predictBtn').click();
    });
  });
}

// ============================ 云端保存 ============================

/** 供云端记录「载入」时回填峰列表 */
window.__setPeaks = (peaks) => {
  state.peaks = peaks.map((p) => ({ delta: +p.delta, integral: p.integral || 1 }));
  renderPeakTable();
  if (specImage) redrawSpecCanvas();
};

$('saveForward').addEventListener('click', () => {
  const d = state.result;
  if (!d) return alert('请先预测一次，再保存到云端');
  const h1 = d.h1 || [], c13 = d.c13 || [];
  window.SpectraCloud?.saveRecord({
    kind: 'forward',
    title: d.formula || state.smiles || t('未命名结构'),
    smiles: state.smiles,
    formula: d.formula || null,
    source: 'predict',
    summary: tp('¹H {a} 组信号 · ¹³C {b} 组信号', { a: h1.length, b: c13.length }),
    payload: { smiles: state.smiles, formula: d.formula, h1, c13 },
    file: state.lastOcrFile,
  });
});

$('saveReverse').addEventListener('click', () => {
  if (!state.peaks.length) return alert('请先拾峰或手工录入峰位');
  const best = state.lastMatch?.candidates?.[0];
  window.SpectraCloud?.saveRecord({
    kind: 'reverse',
    title: state.oom ? tp('库外结构：{n} 个峰的谱图解析', { n: state.peaks.length })
      : best ? `${best.cn || best.name}（${best.formula}）` : tp('{n} 个峰的谱图解析', { n: state.peaks.length }),
    smiles: best?.smiles || null,
    formula: $('matchFormula').value.trim() || best?.formula || null,
    source: 'spectrum',
    summary: tp('{n} 个观测峰', { n: state.peaks.length }) + (best ? tp(' · 最佳匹配 {s} 分', { s: best.score }) : ''),
    payload: {
      peaks: state.peaks, formula: $('matchFormula').value.trim(),
      top: state.oom ? null : (state.lastMatch?.candidates?.[0] || null),
      oom: state.oom || null,
    },
    file: state.lastSpecFile,
  });
});

renderPeakTable();

/* 顶部在线状态：探测 /api/health */
(function pollOnline() {
  const chip = $('onlineChip'), txt = $('onlineText');
  if (!chip || !txt) return;
  fetch('/api/health').then((r) => r.json()).then(() => {
    chip.classList.remove('off');
    txt.textContent = t('在线');
  }).catch(() => {
    chip.classList.add('off');
    txt.textContent = t('离线');
  });
  setTimeout(pollOnline, 60000);
})();
