/* Spectra-Web 前端逻辑：输入 -> API -> Canvas 谱图渲染 */
'use strict';

const $ = (id) => document.getElementById(id);
const state = { result: null, smiles: '' };

const COLORS = {
  axis: '#8a7f70',
  grid: '#eee6d9',
  peakH: '#9c7355',
  peakC: '#7d9db5',
  hsqc: '#b08968',
  hmbc: '#7d9db5',
  cosy: '#7fa884',
  text: '#4a4238',
};

// ---------- 输入处理 ----------

// 启动时探测识别服务可用性
async function refreshRecognizerStatus() {
  const status = $('recogStatus');
  try {
    const r = await fetch('/api/health');
    const h = await r.json();
    if (h.recognizeAvailable) {
      status.className = 'status';
      status.textContent = '✓ 截屏识别服务已就绪，可直接粘贴结构式截图';
    } else {
      status.className = 'status warn';
      status.textContent = '提示：当前未连接图像识别服务 —— 可用下方 SMILES 输入，或在「识别服务设置」中填入自建识别服务地址；本机运行 npm run start:decimer 也可启用';
    }
  } catch {
    /* 忽略：探测失败不影响主流程 */
  }
}
refreshRecognizerStatus();

// 读取/保存远程识别服务地址
(async () => {
  try {
    const r = await fetch('/api/settings/recognizer');
    const d = await r.json();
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

$('dropZone').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', (e) => {
  if (e.target.files[0]) recognizeImage(e.target.files[0]);
});

// 全局 Ctrl+V 粘贴截图
document.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) recognizeImage(item.getAsFile());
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
    const base64 = reader.result.split(',')[1];
    try {
      const r = await fetch('/api/recognize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: base64 }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.fallback || data.error);
      $('smilesInput').value = data.smiles;
      status.textContent = `识别成功：${data.smiles}` +
        (data.confidence != null ? `（置信度 ${(data.confidence * 100).toFixed(0)}%）` : '') +
        '，正在自动预测…';
      $('predictBtn').click(); // 识别成功后直接出谱，无需再手工操作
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

// ---------- 预测 ----------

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

function renderAll(data) {
  $('emptyHint').hidden = true;
  $('cdxmlBtn').disabled = false;
  $('structurePreview').innerHTML = data.svg || '';
  $('formulaLine').textContent = `分子式 ${data.formula} · 共 ${data.atomCount} 个原子（含氢）`;

  draw1DSpectrum($('canvas-h1'), data.h1, { min: -0.5, max: 12, color: COLORS.peakH, isCarbon: false });
  draw1DSpectrum($('canvas-c13'), data.c13, { min: -10, max: 220, color: COLORS.peakC, isCarbon: true });
  draw2D($('canvas-hsqc'), data.hsqc, { color: COLORS.hsqc, xRange: [-0.5, 12], yRange: [-10, 220], xLabel: '¹H (ppm)', yLabel: '¹³C (ppm)' });
  draw2D($('canvas-hmbc'), data.hmbc, { color: COLORS.hmbc, xRange: [-0.5, 12], yRange: [-10, 220], xLabel: '¹H (ppm)', yLabel: '¹³C (ppm)' });
  draw2D($('canvas-cosy'), data.cosy, { color: COLORS.cosy, xRange: [-0.5, 12], yRange: [-0.5, 12], xLabel: '¹H (ppm)', yLabel: '¹H (ppm)', diagonal: true });

  renderH1Table(data.h1);
  renderC13Table(data.c13);
  switchTab('h1');
}

// ---------- 一维谱（Lorentzian 叠加 / 棒状图） ----------

function draw1DSpectrum(canvas, signals, { min, max, color, isCarbon }) {
  const ctx = setupHiDPI(canvas);
  const W = canvas._w, H = canvas._h;
  const mL = 60, mR = 20, mT = 24, mB = 44;
  const pw = W - mL - mR, ph = H - mT - mB;
  const x2px = (ppm) => mL + ((max - ppm) / (max - min)) * pw; // ppm 轴反向

  // 网格与坐标轴
  ctx.strokeStyle = COLORS.grid;
  ctx.fillStyle = COLORS.text;
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  const step = isCarbon ? 20 : 1;
  for (let p = Math.ceil(min / step) * step; p <= max; p += step) {
    const x = x2px(p);
    ctx.beginPath(); ctx.moveTo(x, mT); ctx.lineTo(x, mT + ph); ctx.stroke();
    ctx.fillText(String(p), x, H - mB + 18);
  }
  ctx.fillText('δ (ppm)', mL + pw / 2, H - 8);
  ctx.strokeStyle = COLORS.axis;
  ctx.strokeRect(mL, mT, pw, ph);

  if (!signals.length) {
    ctx.fillText('无信号', W / 2, H / 2);
    return;
  }

  if (isCarbon) {
    // 棒状谱（标注错峰防重叠）
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.font = '11px sans-serif';
    const sortedC = [...signals].sort((a, b) => b.delta - a.delta);
    let lastX = -Infinity, lastTier = 0;
    for (const s of sortedC) {
      const x = x2px(s.delta);
      ctx.beginPath(); ctx.moveTo(x, mT + ph); ctx.lineTo(x, mT + ph * 0.2); ctx.stroke();
      let tier = 0;
      if (x - lastX < 45) tier = (lastTier + 1) % 3;
      lastX = x; lastTier = tier;
      ctx.fillStyle = color;
      ctx.fillText(s.delta.toFixed(1), x, mT + ph * 0.16 - tier * 13);
    }
  } else {
    // Lorentzian 峰形叠加 + 标注
    const lw = 0.025; // 半峰宽 ppm
    const N = 1600;
    const curve = new Float64Array(N);
    signals.forEach((s, i) => {
      const amp = (s.integral || 1) * 100;
      for (let k = 0; k < N; k++) {
        const ppm = max - (k / (N - 1)) * (max - min);
        curve[k] += amp * lw * lw / ((ppm - s.delta) ** 2 + lw * lw);
      }
    });
    const cmax = Math.max(...curve);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let k = 0; k < N; k++) {
      const ppm = max - (k / (N - 1)) * (max - min);
      const y = mT + ph - (curve[k] / cmax) * ph * 0.82;
      k === 0 ? ctx.moveTo(x2px(ppm), y) : ctx.lineTo(x2px(ppm), y);
    }
    ctx.stroke();
    // 峰标注：δ + 多重度（相邻标注自动上下错峰，避免重叠）
    ctx.font = '11px sans-serif';
    const sorted = [...signals].sort((a, b) => b.delta - a.delta);
    let lastX = -Infinity, lastTier = 0;
    for (const s of sorted) {
      const x = x2px(s.delta);
      let tier = 0;
      if (x - lastX < 55) tier = (lastTier + 1) % 3;
      lastX = x; lastTier = tier;
      const y = mT + 14 + tier * 14;
      ctx.fillStyle = color;
      ctx.fillText(`${s.delta.toFixed(2)} ${s.multiplet}`, x, y);
      ctx.strokeStyle = color + '55';
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(x, y + 3); ctx.lineTo(x, mT + ph * 0.2); ctx.stroke();
    }
  }
}

// ---------- 二维谱（等高线风格散点） ----------

function draw2D(canvas, points, { color, xRange, yRange, xLabel, yLabel, diagonal }) {
  const ctx = setupHiDPI(canvas);
  const W = canvas._w, H = canvas._h;
  const mL = 70, mR = 20, mT = 20, mB = 48;
  const pw = W - mL - mR, ph = H - mT - mB;
  const x2px = (v) => mL + ((xRange[1] - v) / (xRange[1] - xRange[0])) * pw;
  const y2px = (v) => mT + (v - yRange[0]) / (yRange[1] - yRange[0]) * ph;

  ctx.strokeStyle = COLORS.grid;
  ctx.fillStyle = COLORS.text;
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  const xStep = xRange[1] > 50 ? 20 : 1;
  const yStep = yRange[1] > 50 ? 20 : 1;
  for (let p = Math.ceil(xRange[0] / xStep) * xStep; p <= xRange[1]; p += xStep) {
    const x = x2px(p);
    ctx.beginPath(); ctx.moveTo(x, mT); ctx.lineTo(x, mT + ph); ctx.stroke();
    ctx.fillText(String(p), x, H - mB + 18);
  }
  ctx.textAlign = 'right';
  for (let p = Math.ceil(yRange[0] / yStep) * yStep; p <= yRange[1]; p += yStep) {
    const y = y2px(p);
    ctx.beginPath(); ctx.moveTo(mL, y); ctx.lineTo(mL + pw, y); ctx.stroke();
    ctx.fillText(String(p), mL - 8, y + 4);
  }
  ctx.strokeStyle = COLORS.axis;
  ctx.strokeRect(mL, mT, pw, ph);
  ctx.textAlign = 'center';
  ctx.fillText(xLabel, mL + pw / 2, H - 8);
  ctx.save();
  ctx.translate(16, mT + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();

  if (diagonal) {
    ctx.strokeStyle = '#ddd2c2';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x2px(xRange[1]), y2px(xRange[1]));
    ctx.lineTo(x2px(xRange[0]), y2px(xRange[0]));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 等高线风格：多层同心圆晕
  for (const pt of points) {
    const x = x2px(pt.x), y = y2px(pt.y);
    if (x < mL || x > mL + pw || y < mT || y > mT + ph) continue;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 12);
    g.addColorStop(0, color + 'ee');
    g.addColorStop(0.45, color + '66');
    g.addColorStop(1, color + '00');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.text;
  ctx.fillText(`相关峰数：${points.length}`, mL + 8, mT + 16);
}

// ---------- 归属表 ----------

function renderH1Table(h1) {
  $('table-h1').innerHTML = `
    <tr><th>编号</th><th>δ (ppm)</th><th>积分</th><th>多重度</th><th>标准差</th><th>库匹配数</th><th>置信度</th></tr>
    ${h1.map((s, i) => `<tr>
      <td>H-${i + 1}</td><td><b>${s.delta.toFixed(2)}</b></td><td>${s.integral}H</td>
      <td>${s.multiplet}</td><td>±${s.std}</td><td>${s.ncs}</td>
      <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td>
    </tr>`).join('')}`;
}

function renderC13Table(c13) {
  $('table-c13').innerHTML = `
    <tr><th>编号</th><th>δ (ppm)</th><th>碳原子数</th><th>标准差</th><th>库匹配数</th><th>置信度</th></tr>
    ${c13.map((s, i) => `<tr>
      <td>C-${i + 1}</td><td><b>${s.delta.toFixed(1)}</b></td><td>${s.atomIDs.length}</td>
      <td>±${s.std}</td><td>${s.ncs}</td>
      <td><span class="conf conf-${s.confidence}">${s.confidence}</span></td>
    </tr>`).join('')}`;
}

// ---------- CDXML 下载 ----------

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
  a.download = `${state.result?.formula || 'structure'}.cdxml`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------- 工具 ----------

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-page').forEach((p) => (p.hidden = p.id !== `page-${name}`));
}

function setupHiDPI(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.width, h = canvas.height;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.aspectRatio = `${w} / ${h}`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  canvas._w = w;
  canvas._h = h;
  return ctx;
}
