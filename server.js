// Spectra-Web 后端服务（可单端口部署：监听 PORT 环境变量，绑定 0.0.0.0）
// 路由：
//   GET  /api/health                服务状态与各识别通道连通性
//   GET  /api/settings/recognizer   读取当前识别服务地址
//   POST /api/settings/recognizer   运行时设置远程识别服务地址（写入 config/recognizer.json 持久化）
//   POST /api/recognize             截图(base64) -> SMILES（本机服务 → 远程服务 → 降级提示）
//   POST /api/predict               SMILES -> 1H/13C/2D 预测 + 结构 SVG
//   POST /api/cdxml                 SMILES -> ChemDraw CDXML 文件下载
import express from 'express';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { predictNMR } from './src/nmr.js';
import { smilesToCdxml, smilesToSvg } from './src/cdxml.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json({ limit: '20mb' }));
app.use(express.static('public'));

// 识别通道一：本机 DECIMER 微服务
const DECIMER_LOCAL = process.env.DECIMER_URL || 'http://127.0.0.1:5001/predict';
const HTTP_TIMEOUT = Number(process.env.DECIMER_TIMEOUT_MS || 180000);

// 识别通道二：远程识别服务（自建服务器 / 内网穿透地址），可在页面上随时改，写入 config 持久化
const CONFIG_DIR = join(__dirname, 'config');
const CONFIG_FILE = join(CONFIG_DIR, 'recognizer.json');

function readRemoteUrl() {
  if (process.env.DECIMER_REMOTE_URL) return process.env.DECIMER_REMOTE_URL;
  try {
    if (existsSync(CONFIG_FILE)) return JSON.parse(readFileSync(CONFIG_FILE, 'utf8')).url || '';
  } catch { /* 配置损坏时忽略 */ }
  return '';
}

let remoteUrl = readRemoteUrl();

function saveRemoteUrl(url) {
  try {
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(CONFIG_FILE, JSON.stringify({ url }, null, 2));
  } catch (e) {
    console.warn('识别服务地址保存失败（不影响本次会话）:', e.message);
  }
}

function normalizeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) throw new Error('地址需以 http:// 或 https:// 开头');
  return /\/predict\/?$/.test(s) ? s : s.replace(/\/+$/, '') + '/predict';
}

async function probe(url) {
  const base = url.replace(/\/predict\/?$/, '');
  try {
    const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2500) });
    return r.ok;
  } catch {
    return false;
  }
}

function channels() {
  // 去重：远程地址与本机地址相同时只保留一个
  return [...new Set([DECIMER_LOCAL, remoteUrl].filter(Boolean))];
}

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

// ---- 服务状态 ----
app.get('/api/health', async (_req, res) => {
  const list = channels();
  const results = await Promise.all(list.map(async (url) => ({ url, online: await probe(url) })));
  res.json({
    status: 'ok',
    recognizers: results,
    recognizeAvailable: results.some((r) => r.online),
    note: '截屏识别需可访问的 DECIMER 服务；在线版可在「识别服务设置」中填入自建服务地址',
  });
});

// ---- 识别服务地址设置 ----
app.get('/api/settings/recognizer', (_req, res) => {
  res.json({ url: remoteUrl });
});

app.post('/api/settings/recognizer', async (req, res) => {
  try {
    // 传空字符串表示清除远程通道
    if (req.body && req.body.url === '') {
      remoteUrl = '';
      saveRemoteUrl('');
      return res.json({ url: '', online: false });
    }
    const url = normalizeUrl(req.body && req.body.url);
    if (!url) return res.status(400).json({ error: '请填写识别服务地址' });
    remoteUrl = url;
    saveRemoteUrl(url);
    res.json({ url, online: await probe(url) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---- 图像识别 ----
app.post('/api/recognize', async (req, res) => {
  const { image } = req.body || {};
  if (!image) return res.status(400).json({ error: '缺少 image 字段（base64 PNG）' });
  const list = channels();
  const errors = [];
  for (const url of list) {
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
    fallback: '当前未连接图像识别服务。① 可直接用 SMILES 输入；② 本机运行 npm run start:decimer 后可识别；'
      + '③ 若已有公网识别服务地址，展开下方「识别服务设置」填入地址即可启用截屏识别。',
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
  if (remoteUrl) console.log(`远程识别服务: ${remoteUrl}`);
});
