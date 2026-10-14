// Spectra-Web 后端服务（可单端口部署：监听 PORT 环境变量，绑定 0.0.0.0）
// 路由：
//   GET  /api/health     服务状态与可用的识别通道
//   POST /api/recognize  截图(base64) -> SMILES（本机 DECIMER 服务 → 可选远程通道 → 降级提示）
//   POST /api/predict    SMILES -> 1H/13C/2D 预测 + 结构 SVG
//   POST /api/cdxml      SMILES -> ChemDraw CDXML 文件下载
import express from 'express';
import { predictNMR } from './src/nmr.js';
import { smilesToCdxml, smilesToSvg } from './src/cdxml.js';

const app = express();
app.use(express.json({ limit: '20mb' }));
app.use(express.static('public'));

// 识别通道：本机 DECIMER 微服务（默认）与可选远程通道（如自建服务器上的同一服务）
const DECIMER_LOCAL = process.env.DECIMER_URL || 'http://127.0.0.1:5001/predict';
const DECIMER_REMOTE = process.env.DECIMER_REMOTE_URL || '';
const HTTP_TIMEOUT = Number(process.env.DECIMER_TIMEOUT_MS || 180000);

async function callRecognizer(url, image) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image }),
    signal: AbortSignal.timeout(HTTP_TIMEOUT),
  });
  if (!r.ok) throw new Error(`识别服务返回 ${r.status}`);
  const data = await r.json();
  if (!data.smiles) throw new Error('识别服务未返回 SMILES');
  return data;
}

// ---- 服务状态（含识别通道连通性探测） ----
app.get('/api/health', async (_req, res) => {
  const channels = [DECIMER_LOCAL, DECIMER_REMOTE].filter(Boolean);
  const results = await Promise.all(channels.map(async (url) => {
    const base = url.replace(/\/predict\/?$/, '');
    try {
      const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) });
      return { url, online: r.ok };
    } catch {
      return { url, online: false };
    }
  }));
  res.json({
    status: 'ok',
    recognizers: results,
    recognizeAvailable: results.some((r) => r.online),
    note: '截屏识别需本机运行 decimer_service.py；未启动时请用 SMILES 输入，其余功能不受影响',
  });
});

// ---- 图像识别 ----
app.post('/api/recognize', async (req, res) => {
  const { image } = req.body || {};
  if (!image) return res.status(400).json({ error: '缺少 image 字段（base64 PNG）' });
  const channels = [DECIMER_LOCAL, DECIMER_REMOTE].filter(Boolean);
  const errors = [];
  for (const url of channels) {
    try {
      const data = await callRecognizer(url, image);
      return res.json({ smiles: data.smiles, confidence: data.confidence ?? null, source: 'DECIMER' });
    } catch (e) {
      errors.push(`${url}: ${e.message}`);
    }
  }
  res.status(503).json({
    error: '图像识别服务不可用',
    detail: errors.join('; ') || '未配置识别通道',
    fallback: '当前部署未连接图像识别服务。请改用 SMILES 输入（可从 ChemDraw「Copy As SMILES」或 PubChem 获取）；如需截屏识别，请在本机运行 npm run start:decimer 后再试。',
  });
});

// ---- NMR 预测 ----
app.post('/api/predict', async (req, res) => {
  const { smiles } = req.body || {};
  if (!smiles || typeof smiles !== 'string') return res.status(400).json({ error: '缺少 smiles 字段' });
  try {
    const [result, svg] = await Promise.all([predictNMR(smiles.trim()), smilesToSvg(smiles.trim())]);
    res.json({ ...result, svg });
  } catch (e) {
    res.status(422).json({ error: e.message });
  }
});

// ---- CDXML 导出 ----
app.post('/api/cdxml', async (req, res) => {
  const { smiles, name } = req.body || {};
  if (!smiles) return res.status(400).json({ error: '缺少 smiles 字段' });
  try {
    const cdxml = await smilesToCdxml(smiles.trim(), (name || 'structure').replace(/[^\w一-龥-]/g, '_'));
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(name || 'structure')}.cdxml"`);
    res.send(cdxml);
  } catch (e) {
    res.status(422).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Spectra-Web 已启动: http://0.0.0.0:${PORT}`);
});
