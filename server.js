// Spectra-Web backend (single-port deployment: listens on PORT, binds 0.0.0.0)
// Routes:
//   GET  /api/health                service status and reachability of each recognizer channel
//   GET  /api/settings/recognizer   read the current recognizer address
//   POST /api/settings/recognizer   set a remote recognizer at run time (persisted to config/recognizer.json)
//   POST /api/recognize             screenshot (base64) -> SMILES (local, then remote, then a clear message)
//   POST /api/predict               SMILES -> 1H/13C/2D prediction plus a structure SVG
//   POST /api/cdxml                 SMILES -> ChemDraw CDXML download
import express from 'express';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { predictNMR } from './src/nmr.js';
import { smilesToCdxml, smilesToSvg } from './src/cdxml.js';
import { buildLibraryCache, matchSpectrum, LIBRARY_SIZE } from './src/spectraMatch.js';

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
    librarySize: LIBRARY_SIZE,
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
// 允许前端指定一次性的识别服务地址（云端共享列表里的地址）：服务端代为转发，
// 这样即使对方的服务没有开 CORS、或浏览器被跨域策略拦住，也能识别成功。
// 只接受公网 http(s) 地址，拒绝内网/本机地址，避免把部署环境的内部网络暴露出去。
function isSafePublicUrl(u) {
  try {
    const p = new URL(u);
    if (p.protocol !== 'https:' && p.protocol !== 'http:') return false;
    const h = p.hostname.toLowerCase();
    if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h)) {
      const [a, b] = h.split('.').map(Number);
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 192 && b === 168) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 169 && b === 254) return false;
    }
    return true;
  } catch {
    return false;
  }
}

app.post('/api/recognize', async (req, res) => {
  const { image } = req.body || {};
  if (!image) return res.status(400).json({ error: '缺少 image 字段（base64 PNG）' });

  let list = channels();
  const wanted = String((req.body && req.body.url) || '').trim();
  if (wanted) {
    if (!isSafePublicUrl(wanted)) {
      return res.status(400).json({ error: '该识别服务地址不是可访问的公网 http(s) 地址，已拒绝转发' });
    }
    list = [...new Set([wanted, ...list])];
  }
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

// ---- 化合物名称 -> SMILES（名称/CAS 号/IUPAC 名） ----
// 中文常用名映射（CACTUS/PubChem 只认英文名）
const CN_NAME_MAP = {
  阿司匹林: 'aspirin', 乙酰水杨酸: 'acetylsalicylic acid',
  对乙酰氨基酚: 'paracetamol', 扑热息痛: 'paracetamol', 布洛芬: 'ibuprofen',
  萘普生: 'naproxen', 咖啡因: 'caffeine', 葡萄糖: 'glucose', 果糖: 'fructose',
  蔗糖: 'sucrose', 乙醇: 'ethanol', 甲醇: 'methanol', 乙酸乙酯: 'ethyl acetate',
  苯甲酸: 'benzoic acid', 水杨酸: 'salicylic acid', 肉桂酸: 'cinnamic acid',
  烟酸: 'nicotinic acid', 苯酚: 'phenol', 苯胺: 'aniline', 甲苯: 'toluene',
  联苯: 'biphenyl', 蒽: 'anthracene', 萘: 'naphthalene', 甘氨酸: 'glycine',
  丙氨酸: 'alanine', 柠檬酸: 'citric acid', 抗坏血酸: 'ascorbic acid',
  维生素C: 'ascorbic acid', 胆固醇: 'cholesterol', 尿素: 'urea',
  阿莫西林: 'amoxicillin', 青霉素: 'penicillin G', 奥美拉唑: 'omeprazole',
  二甲双胍: 'metformin', 布洛芬钠: 'ibuprofen sodium', 樟脑: 'camphor',
};

const OCL_MODULE = await import('openchemlib');

function isValidSmiles(s) {
  try {
    const m = OCL_MODULE.default.Molecule.fromSmiles(s);
    return m && m.getAllAtoms() > 0;
  } catch {
    return false;
  }
}

app.post('/api/name2smiles', async (req, res) => {
  const raw = String((req.body && req.body.name) || '').trim();
  if (!raw) return res.status(400).json({ error: '请输入化合物名称（英文名 / 中文常用名 / CAS 号）' });
  const query = CN_NAME_MAP[raw.replace(/\s+/g, '')] || raw;

  // 1) PubChem（名称最全，部分网络不可达时快速跳过）
  try {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(query)}/property/CanonicalSMILES/JSON`;
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const d = await r.json();
      const s = d?.PropertyTable?.Properties?.[0]?.CanonicalSMILES || d?.PropertyTable?.Properties?.[0]?.SMILES;
      if (s && isValidSmiles(s)) return res.json({ smiles: s, source: 'PubChem', query });
    }
  } catch { /* 换下一个来源 */ }

  // 2) CACTUS（支持名称 / CAS 号 / IUPAC 名 / InChI）
  try {
    const r = await fetch(`https://cactus.nci.nih.gov/chemical/structure/${encodeURIComponent(query)}/smiles`, {
      signal: AbortSignal.timeout(15000),
    });
    if (r.ok) {
      const t = (await r.text()).trim().split('\n')[0];
      if (t && !t.startsWith('<') && t.length < 1000 && isValidSmiles(t)) {
        return res.json({ smiles: t, source: 'CACTUS', query });
      }
    }
  } catch { /* 结束 */ }

  res.status(404).json({
    error: `未找到「${raw}」对应的结构`,
    hint: '可尝试：英文名（aspirin）、IUPAC 名（2-methoxynaphthalene）、CAS 号（50-78-2），或直接输入 SMILES',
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

// ---- 谱图 -> 结构反推（化合物库比对） ----
// GET  /api/library/list           列出库中化合物（供对照/自查）
// POST /api/library/rebuild        重建预测缓存（修改 library.js 后调用）
// POST /api/library/match          观测峰列表 -> Top-N 候选结构

app.get('/api/library/list', async (_req, res) => {
  try {
    const lib = await buildLibraryCache();
    res.json({
      count: lib.count,
      builtAt: lib.builtAt,
      items: lib.items.map((i) => ({ name: i.name, cn: i.cn, smiles: i.smiles, formula: i.formula })),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/library/rebuild', async (_req, res) => {
  try {
    const lib = await buildLibraryCache(true);
    res.json({ count: lib.count, builtAt: lib.builtAt });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/library/match', async (req, res) => {
  const { h1, c13, formula, topN } = req.body || {};
  try {
    const r = await matchSpectrum(h1 || [], c13 || [], Math.min(Number(topN) || 8, 20), String(formula || ''));
    // 候选结构附 SVG 预览
    const svgs = await Promise.all(r.candidates.map(async (c) => {
      try { return await smilesToSvg(c.smiles); } catch { return ''; }
    }));
    r.candidates.forEach((c, i) => { c.svg = svgs[i]; });
    res.json(r);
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
  // 后台预热「谱图→结构」化合物库预测缓存（首次匹配即可秒出）
  buildLibraryCache().then((lib) => console.log(`[library] 预测缓存就绪：${lib.count} 个化合物`))
    .catch((e) => console.warn('[library] 预热失败:', e.message));
});
