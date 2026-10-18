/* Spectra-Web 前端逻辑
 * 模式一（结构 → 谱图）：截图识别 / 名称查询 / SMILES → 预测 → 专业谱图渲染 + 峰表联动
 * 模式二（谱图 → 结构）：谱图图片 → 坐标轴标定 → 自动拾峰 → 峰列表 → 库匹配
 */
'use strict';

const $ = (id) => document.getElementById(id);
const state = { result: null, smiles: '', specs: {}, peaks: [], calib: [] };

// ============================ 模式切换 ============================
document.querySelectorAll('.mode').forEach((btn) => {
  btn.addEventListener('click', () => {
    const name = btn.dataset.mode;
    document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === name));
    document.querySelectorAll('.mode-page').forEach((p) => (p.hidden = p.id !== `mode-${name}`));
    if (name === 'about') renderAbout();
    if (name === 'forward') requestAnimationFrame(redrawAll);
  });
});

// ============================ 模式一：输入 ============================

// 探测识别服务可用性
async function refreshRecognizerStatus() {
  const status = $('recogStatus');
  try {
    const h = await (await fetch('/api/health')).json();
    if (h.recognizeAvailable) {
      status.className = 'status';
      status.textContent = '✓ 截屏识别服务已就绪，可直接粘贴结构式截图';
    } else {
      status.className = 'status warn';
      status.textContent = '提示：当前未连接图像识别服务 —— 可用 SMILES 输入，或在「识别服务设置」中填入自建识别服务地址；本机运行 npm run start:decimer 也可启用';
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
  result.textContent = '测试中…';
  try {
    const r = await fetch('/api/settings/recognizer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: $('recognizerUrl').value.trim() }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    if (!d.url) {
      result.textContent = '已清除远程识别地址';
    } else {
      result.className = d.online ? 'status' : 'status error';
      result.textContent = d.online ? '✓ 连接成功，截屏识别已启用' : '✗ 无法连接该地址（请确认服务已启动且可公网访问）';
    }
    refreshRecognizerStatus();
  } catch (e) {
    result.className = 'status error';
    result.textContent = '保存失败：' + e.message;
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
  status.textContent = '识别中…（DECIMER 深度学习模型）';
  const preview = $('pastePreview');
  const reader = new FileReader();
  reader.onload = async () => {
    preview.src = reader.result;
    preview.hidden = false;
    try {
      const r = await fetch('/api/recognize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: reader.result.split(',')[1] }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.fallback || data.error);
      $('smilesInput').value = data.smiles;
      status.textContent = `识别成功：${data.smiles}` +
        (data.confidence != null ? `（置信度 ${(data.confidence * 100).toFixed(0)}%）` : '') + '，正在自动预测…';
      $('predictBtn').click();
    } catch (err) {
      status.className = 'status error';
      status.textContent = err.message;
    }
  };
  reader.readAsDataURL(file);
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
  status.textContent = '查询中…';
  try {
    const r = await fetch('/api/name2smiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error + (d.hint ? '（' + d.hint + '）' : ''));
    $('smilesInput').value = d.smiles;
    status.textContent = `已从 ${d.source} 获取：${d.smiles}`;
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
  const smiles = $('smilesInput').value.trim();
  if (!smiles) return alert('请先输入 SMILES 或粘贴结构式截图');
  const btn = $('predictBtn');
  btn.disabled = true;
  btn.textContent = '预测中…';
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
    btn.textContent = '② 预测 NMR 谱';
  }
});

/** 按容器宽度设置画布 CSS 尺寸（引擎内部处理 HiDPI） */
function fitCanvas(canvas, h) {
  const w = Math.max(660, Math.min(canvas.parentElement.clientWidth || 900, 1200));
  canvas._cssW = w;
  canvas._cssH = h;
  return canvas;
}

function renderAll(data) {
  $('emptyHint').hidden = true;
  $('cdxmlBtn').disabled = false;
  $('structurePreview').innerHTML = data.svg || '';
  $('formulaLine').textContent = `分子式 ${data.formula} · 共 ${data.atomCount} 个原子（含氢）`;

  const h1 = data.h1 || [], c13 = data.c13 || [];
  const hRange = h1.length
    ? [Math.min(...h1.map((s) => s.delta)) - 0.6, Math.max(...h1.map((s) => s.delta)) + 0.6]
    : [-0.3, 9.5];
  const cRange = c13.length
    ? [Math.min(...c13.map((s) => s.delta)) - 8, Math.max(...c13.map((s) => s.delta)) + 8]
    : [-5, 225];

  state.specs.h1 = new SV.Spec1D(fitCanvas($('canvas-h1'), 380), {
    signals: h1, isCarbon: false, title: `¹H NMR 预测谱（${data.formula}）`,
    onHover: (s) => highlightRow('table-h1', s && s.delta),
  });
  state.specs.c13 = new SV.Spec1D(fitCanvas($('canvas-c13'), 360), {
    signals: c13, isCarbon: true, title: `¹³C NMR 预测谱（${data.formula}）`,
    onHover: (s) => highlightRow('table-c13', s && s.delta),
  });
  state.specs.hsqc = new SV.Spec2D(fitCanvas($('canvas-hsqc'), 520), {
    points: data.hsqc, h1, c13, mode: 'HSQC', hRange, cRange, color: '#b03030',
  });
  state.specs.hmbc = new SV.Spec2D(fitCanvas($('canvas-hmbc'), 520), {
    points: data.hmbc, h1, c13, mode: 'HMBC', hRange, cRange, color: '#7d9db5',
  });
  state.specs.cosy = new SV.Spec2D(fitCanvas($('canvas-cosy'), 520), {
    points: data.cosy, h1, c13, mode: 'COSY',
    hRange: hRange.slice(), cRange: hRange.slice(), color: '#7fa884',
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

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(redrawAll, 180);
});

// ---------- 归属表（含溯源） ----------

function renderH1Table(h1) {
  $('table-h1').innerHTML = `
    <tr><th>编号</th><th>δH (ppm)</th><th>积分</th><th>多重度</th><th>归属原子</th>
        <th>匹配依据（HOSE 层 / 命中 / σ）</th><th>实测分布</th><th>置信度</th></tr>
    ${h1.map((s, i) => `<tr data-delta="${s.delta}">
      <td>H-${i + 1}</td><td><b>${s.delta.toFixed(2)}</b>${s.labile ? ' *' : ''}</td>
      <td>${s.integral}H</td><td>${s.multiplet}</td>
      <td>${s.atomIDs.join(', ')}</td>
      <td class="evi">${s.level} 层 / ${s.ncs} 条 / ±${s.std}</td>
      <td>${s.observedRange ? `${s.observedRange[0]}–${s.observedRange[1]}` : '—'}</td>
      <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td>
    </tr>`).join('')}`;
  bindRows('table-h1', state.specs.h1);
}

function renderC13Table(c13) {
  $('table-c13').innerHTML = `
    <tr><th>编号</th><th>δC (ppm)</th><th>碳类型</th><th>归属原子</th>
        <th>匹配依据（HOSE 层 / 命中 / σ）</th><th>实测分布</th><th>置信度</th></tr>
    ${c13.map((s, i) => `<tr data-delta="${s.delta}">
      <td>C-${i + 1}</td><td><b>${s.delta.toFixed(1)}</b></td><td>${s.cType || '—'}</td>
      <td>${s.atomIDs.join(', ')}</td>
      <td class="evi">${s.level} 层 / ${s.ncs} 条 / ±${s.std}</td>
      <td>${s.observedRange ? `${s.observedRange[0]}–${s.observedRange[1]}` : '—'}</td>
      <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td>
    </tr>`).join('')}`;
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
    <h3>置信度总览</h3>
    <p class="note">判据：${m.confidenceRule || '—'}</p>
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
    <p class="note">${m.method || ''}</p>
    <p class="note">二维谱规则：${m.twoDRule || ''}</p>
    <h3>引用</h3>
    <p class="note">${m.citation || ''}</p>
    <h3>逐条信号匹配依据</h3>
    <table>
      <tr><th>信号</th><th>δ (ppm)</th><th>HOSE 层</th><th>命中记录</th><th>σ</th><th>实测分布</th><th>置信度</th></tr>
      ${(data.h1 || []).map((s, i) => `<tr><td>H-${i + 1}</td><td>${s.delta.toFixed(2)}</td>
        <td>${s.level}</td><td>${s.ncs}</td><td>±${s.std}</td>
        <td>${s.observedRange ? s.observedRange.join('–') : '—'}</td>
        <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td></tr>`).join('')}
      ${(data.c13 || []).map((s, i) => `<tr><td>C-${i + 1}</td><td>${s.delta.toFixed(1)}</td>
        <td>${s.level}</td><td>${s.ncs}</td><td>±${s.std}</td>
        <td>${s.observedRange ? s.observedRange.join('–') : '—'}</td>
        <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td></tr>`).join('')}
    </table>
    <p class="footnote">预测时间：${m.predictedAt || '—'}。低置信度表示数据库中相似化学环境样本稀少，需结合文献核对。</p>`;
}

// ---------- 数据来源总览（模式三） ----------

async function renderAbout() {
  const m = state.result?.meta;
  let libInfo = '';
  try {
    const h = await (await fetch('/api/health')).json();
    libInfo = `<p class="note">内置化合物库：<b>${h.librarySize}</b> 个常见化合物（用于「谱图 → 结构」匹配）。</p>`;
  } catch { /* 忽略 */ }

  const dbRows = m ? (m.databases || []).map((d) => `
    <tr><td>${d.nucleus}</td><td>${d.name}</td><td>${d.hoseEntries.toLocaleString()}</td>
        <td>${d.spectra.toLocaleString()}</td><td>${d.file}</td></tr>`).join('') : '';

  $('aboutPanel').innerHTML = `
    <h3>1. 化学位移预测：HOSE 码 + NMRShiftDB2</h3>
    <p class="note">
      HOSE（Hierarchically Ordered Spherical description of Environment）把每个原子的化学环境
      按「由近及远的球壳」编码成字符串，数据库中每个 HOSE 码对应一批实测化学位移的统计量
      （均值 mean、标准差 std、样本数 ncs、分布区间 min–max）。
      预测时先查最完整的 HOSE 码，查不到就逐层剥掉最外壳再查，直到命中。
      命中层数越深、样本越多，结果越可靠 —— 这正是「置信度」三档判据的来源。
    </p>
    <table>
      <tr><th>核</th><th>数据库</th><th>HOSE 码条目</th><th>统计谱图数</th><th>库文件</th></tr>
      ${dbRows || '<tr><td colspan="5">（预测一次后显示实际库规模）</td></tr>'}
    </table>
    <p class="note">
      引用：NMRShiftDB2 — Steinbeck C. et al., <i>J. Chem. Inf. Model.</i>
      （https://nmrshiftdb.nmr.uni-koeln.de）；HOSE 方法 — Bremser W., <i>Anal. Chim. Acta</i> 1978。
      置信度判据：高 = HOSE≥4 层且命中记录≥10；中 = HOSE≥3 层且记录≥3；低 = 其余。
    </p>
    ${libInfo}

    <h3>2. 二维谱：由分子连接表拓扑推导（非查表）</h3>
    <p class="note">
      HSQC = 一键 ¹J<sub>CH</sub>（键距 1）；HMBC = ²J/³J<sub>CH</sub>（键距 2–3）；
      COSY = ³J<sub>HH</sub>（键距 3）。做法是在显式加氢后的分子图上做 BFS 求最短键距。
      这是<b>拓扑规则</b>而非强度预测，因此只保证「可能出现的相关」，不保证实际一定能观测到
      （例如 HMBC 中 ²J 常常很弱、COSY 中某些二面角下 ³J≈0）。
    </p>

    <h3>3. 结构式图像识别：DECIMER Image Transformer</h3>
    <p class="note">
      DECIMER 是 CNN/ViT 编码器 + Transformer 解码器的端到端模型，直接把结构式图片「翻译」成 SMILES。
      典型准确率：清晰排版的结构式 85–95%；手绘、低分辨率、含 Markush 结构或电荷/同位素标注的图会明显下降。
      因此识别后<b>务必核对 SMILES</b> —— 本站会自动把识别结果填入输入框并出谱，方便你目视校验。
    </p>

    <h3>4. 结构 → ChemDraw：CDXML 导出</h3>
    <p class="note">
      用 RDKit.js（WebAssembly）生成 2D 坐标，解析 molfile V2000 后按 ACS 标准键长 14.4 pt 缩放，
      输出 ChemDraw XML（.cdxml），可直接用 ChemDraw 打开；需要 .cdx 时用 ChemDraw 另存即可。
    </p>

    <h3>5. 谱图 → 结构：库检索（不是从头解析）</h3>
    <p class="note">
      流程：谱图图片 → 坐标轴标定 → 逐列像素拾峰 → 峰列表 → 与内置化合物库的 HOSE 预测谱逐一比对 → 排序。
      打分：预测谱先按 0.25 ppm 合并成「峰包络」（避免 HOSE 把芳香氢过度拆分导致虚高），
      再做一对一最优匹配；未匹配的观测峰罚 1.5×tol，未匹配的预测包络罚 0.8×tol；
      分数 = 100·max(0, 1 − 平均代价/(2·tol))，¹H tol=0.50 ppm、¹³C tol=3.0 ppm。
      <b>局限：若真实化合物不在库中，排名第一的也必然是错的。</b>
    </p>`;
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
      $('specStatus').textContent = `已载入谱图（${w}×${h}）。请点「开始标定」并点选两个已知化学位移位置。`;
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// ---- 坐标轴标定 ----
$('calibBtn').addEventListener('click', () => {
  if (!specImage) {
    $('specStatus').className = 'status error';
    $('specStatus').textContent = '请先上传谱图图片';
    return;
  }
  calibrating = true;
  state.calib = [];
  $('specStatus').className = 'status';
  $('specStatus').textContent = '标定中：请点击第一个点（对应「点 A」的 ppm 值）';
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
      $('specStatus').textContent = `已取点 A（x=${x.toFixed(0)}px，δ=${$('calibA').value}）。请点击第二个点。`;
    } else if (state.calib.length >= 2) {
      calibrating = false;
      $('specStatus').className = 'status';
      $('specStatus').textContent = `标定完成：A=${$('calibA').value} ppm，B=${$('calibB').value} ppm。可点「自动拾峰」。`;
    }
    redrawSpecCanvas();
  } else if (state.scanRegion) {
    // 单击清除框选
    state.scanRegion = null;
    $('specStatus').className = 'status';
    $('specStatus').textContent = '已恢复整图扫描';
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
    $('specStatus').textContent = `扫描区域已设为 (${state.scanRegion.x1.toFixed(0)},${state.scanRegion.y1.toFixed(0)})–(${state.scanRegion.x2.toFixed(0)},${state.scanRegion.y2.toFixed(0)})，可点「自动拾峰」。再次单击画布可恢复整图。`;
  }
  dragRegion = null;
  redrawSpecCanvas();
});

$('calibClear').addEventListener('click', () => {
  state.calib = [];
  calibrating = false;
  $('specStatus').className = 'status';
  $('specStatus').textContent = '已清除标定';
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
    $('specStatus').textContent = '请先完成坐标轴标定（点两个已知化学位移的位置）';
    return;
  }
  if (!specImageData) return;
  const peaks = detectPeaks(specImageData, specCanvas, +$('pickSens').value, m);
  if (!peaks.length) {
    $('specStatus').className = 'status warn';
    $('specStatus').textContent = '未检测到峰 —— 可降低灵敏度重试、用鼠标框选谱图主体区域，或直接手工录入峰位';
    return;
  }
  state.peaks = peaks.map((p) => ({ delta: +p.ppm.toFixed(2), integral: 1, _x: p.x }));
  renderPeakTable();
  redrawSpecCanvas();
  $('specStatus').className = 'status';
  $('specStatus').textContent = `拾到 ${peaks.length} 个峰。请核对峰位并填写积分，然后点「匹配结构」。`;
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

  // 合并过近的峰（<3 px）
  const merged = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && p.x - last.x < 3) { if (p.height > last.height) merged[merged.length - 1] = p; }
    else merged.push(p);
  }

  return merged
    .map((p) => ({ x: p.x, height: p.height, ppm: xToPpm(map, p.x) }))
    .filter((p) => isFinite(p.ppm))
    .sort((a, b) => b.ppm - a.ppm);
}

// ---- 峰列表编辑 ----

function renderPeakTable() {
  const t = $('peakTable');
  if (!state.peaks.length) {
    t.innerHTML = '<tr><th>δ (ppm)</th><th>积分</th><th>操作</th></tr>'
      + '<tr><td colspan="3" class="empty">尚无峰位 —— 自动拾峰，或点「+ 添加一行」手工录入</td></tr>';
    return;
  }
  t.innerHTML = `
    <tr><th>δ (ppm)</th><th>积分</th><th>操作</th></tr>
    ${state.peaks.map((p, i) => `<tr>
      <td><input type="number" step="0.01" value="${p.delta}" data-i="${i}" class="pk-delta"></td>
      <td><input type="number" step="1" min="1" value="${p.integral}" data-i="${i}" class="pk-int"></td>
      <td><button class="linkbtn" data-del="${i}">删除</button></td>
    </tr>`).join('')}`;
  t.querySelectorAll('.pk-delta').forEach((el) => el.addEventListener('change', (e) => {
    state.peaks[+e.target.dataset.i].delta = parseFloat(e.target.value) || 0;
    redrawSpecCanvas();
  }));
  t.querySelectorAll('.pk-int').forEach((el) => el.addEventListener('change', (e) => {
    state.peaks[+e.target.dataset.i].integral = Math.max(1, parseInt(e.target.value, 10) || 1);
  }));
  t.querySelectorAll('[data-del]').forEach((el) => el.addEventListener('click', (e) => {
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
  btn.textContent = '匹配中…';
  $('matchStatus').className = 'status';
  $('matchStatus').textContent = '正在与化合物库比对…';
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
    renderMatchResult(d);
    $('matchStatus').textContent = `已在 ${d.librarySize} 个化合物中完成比对`;
  } catch (e) {
    $('matchStatus').className = 'status error';
    $('matchStatus').textContent = '匹配失败：' + e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '⑤ 匹配结构';
  }
});

function renderMatchResult(d) {
  const box = $('matchResult');
  const best = d.candidates[0]?.score || 0;
  box.innerHTML = `
    <div class="verdict ${best >= 85 ? 'ok' : best >= 60 ? 'mid' : 'low'}">
      <b>匹配结论：</b>${d.verdict}
    </div>
    <p class="note">打分参数：¹H 容差 ${d.tolerance.h1} ppm · ¹³C 容差 ${d.tolerance.c13} ppm ·
       预测峰包络合并阈值 ${d.clusterThreshold.h1} ppm</p>
    <div class="candidates">
      ${d.candidates.map((c, i) => `
        <div class="candidate ${i === 0 ? 'first' : ''}">
          <div class="cand-head">
            <span class="rank">#${i + 1}</span>
            <span class="cname">${c.cn || c.name}</span>
            <span class="cform">${c.formula}</span>
            <span class="score">${c.score} 分</span>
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
              <p class="note">未匹配观测峰 ${c.unmatchedObserved} 个 · 未匹配预测包络 ${c.unmatchedPredicted} 个</p>
              <button class="secondary small" data-use="${encodeURIComponent(c.smiles)}">载入此结构 → 预测谱图</button>
            </div>
          </div>
        </div>`).join('')}
    </div>`;

  box.querySelectorAll('[data-use]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('smilesInput').value = decodeURIComponent(btn.dataset.use);
      document.querySelector('.mode[data-mode="forward"]').click();
      $('predictBtn').click();
    });
  });
}

renderPeakTable();
