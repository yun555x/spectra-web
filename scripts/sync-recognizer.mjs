// ============================================================================
// Recognizer daemon with automatic address sync (no domain required)
//
// What it does: keeps DECIMER and a Cloudflare quick tunnel running on this machine. The
//       tunnel URL changes on every restart, so this script writes the new address back to
//       the shared cloud table (recognizer_endpoints, the row with owner_id='system').
//       Anyone opening the site then receives the current working address with no setup.
//
// Usage:  node scripts/sync-recognizer.mjs          run in the foreground (shows logs)
//   or    start-recognizer-auto.cmd                 double-click (also foreground)
//   Autostart: run install-autostart.cmd once
//
// Requires: config/sync-secret.txt  (sync secret; never commit it)
//           cloudflared.exe         (project root)
//           a Python environment with decimer (see start:decimer in package.json)
// ============================================================================
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, appendFileSync as fsAppend, statSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TUNNEL_LOG = join(ROOT, 'tunnel-daemon.log');

// 日志超过 2 MB 就重开，避免无限增长
try { if (existsSync(TUNNEL_LOG) && statSync(TUNNEL_LOG).size > 2_000_000) unlinkSync(TUNNEL_LOG); } catch { /* 忽略 */ }

const CLOUDFLARED = join(ROOT, 'cloudflared.exe');
const DECIMER_PY = process.env.DECIMER_PY
  || 'C:/Users/15023/.workbuddy/binaries/python/envs/decimer/Scripts/python.exe';
const SECRET_FILE = join(ROOT, 'config', 'sync-secret.txt');

const ENDPOINT = 'https://spectra-workbench.app.workbuddy.host';
const PUBLISHABLE_KEY = 'wbpk_VT6YGvN0T6jMra8w8o1xPy_23pGpXVRRWGtyWRSesuRK3IQheqUataU';
const LABEL = 'DECIMER 共享识别服务（自动同步）';
const LOCAL_DECIMER = 'http://127.0.0.1:5001';
const REPORT_INTERVAL_MS = 60_000;   // 每 1 分钟刷新一次 last_ok_at
const PROBE_TIMEOUT_MS = 20_000;

const log = (...a) => console.log(`[${new Date().toLocaleTimeString('zh-CN')}]`, ...a);

if (!existsSync(CLOUDFLARED)) { console.error('缺少 cloudflared.exe'); process.exit(1); }
if (!existsSync(SECRET_FILE)) { console.error('缺少 config/sync-secret.txt'); process.exit(1); }
const SECRET = readFileSync(SECRET_FILE, 'utf8').trim();

let decimerProc = null;
let tunnelProc = null;
let currentUrl = '';      // 已成功写回云端的地址
let capturedUrl = '';     // 隧道给出的最新地址（可能还没连通）
let stopping = false;

// 命名隧道模式：config/tunnel-name.txt + config/tunnel-url.txt 存在时，
// 用固定域名（ocr.你的域名.com）而不是每次都变的快速隧道地址。
const TUNNEL_NAME_FILE = join(ROOT, 'config', 'tunnel-name.txt');
const TUNNEL_URL_FILE = join(ROOT, 'config', 'tunnel-url.txt');
const NAMED = existsSync(TUNNEL_NAME_FILE) && existsSync(TUNNEL_URL_FILE);
const NAMED_NAME = NAMED ? readFileSync(TUNNEL_NAME_FILE, 'utf8').trim() : '';
const NAMED_URL = NAMED ? readFileSync(TUNNEL_URL_FILE, 'utf8').trim() : '';

/* ---------------- 1. 本机 DECIMER 服务 ---------------- */

async function isDecimerUp() {
  try {
    const r = await fetch(`${LOCAL_DECIMER}/health`, { signal: AbortSignal.timeout(4000) });
    return r.ok;
  } catch { return false; }
}

function startDecimer() {
  log('启动本机 DECIMER 服务（模型加载约 30–90 秒）…');
  decimerProc = spawn(DECIMER_PY, ['decimer_service.py'], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  decimerProc.on('exit', (code) => { if (!stopping) log(`DECIMER 进程退出（${code}），将在下轮重启`); });
}

/* ---------------- 2. Cloudflare 快速隧道 ---------------- */

function startTunnel() {
  if (NAMED) {
    log(`启动命名隧道「${NAMED_NAME}」（固定地址 ${NAMED_URL}）…`);
    tunnelProc = spawn(CLOUDFLARED, ['tunnel', '--protocol', 'http2', 'run', NAMED_NAME], {
      cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } else {
    log('启动 Cloudflare 快速隧道（http2 协议，校园网下比默认 QUIC 稳定）…');
    tunnelProc = spawn(CLOUDFLARED, ['tunnel', '--protocol', 'http2', '--url', LOCAL_DECIMER], {
      cwd: ROOT, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  if (NAMED) {
    // 固定地址，直接上报
    capturedUrl = NAMED_URL;
    onNewUrl(NAMED_URL);
    return;
  }
  const grab = (buf) => {
    const s = String(buf);
    fsAppend(TUNNEL_LOG, s);                       // 落盘便于排查
    const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && m[0] !== capturedUrl) { capturedUrl = m[0]; onNewUrl(m[0]); }
  };
  tunnelProc.stdout.on('data', grab);
  tunnelProc.stderr.on('data', grab);   // cloudflared 把地址打在 stderr
  tunnelProc.on('exit', (code) => {
    if (!stopping) {
      log(`隧道进程退出（${code}），60 秒后重启`);
      currentUrl = ''; capturedUrl = '';
      setTimeout(ensureTunnel, 60_000);
    }
  });
}

async function ensureTunnel() {
  if (stopping) return;
  if (tunnelProc && tunnelProc.exitCode === null) return;
  startTunnel();
}

/* ---------------- 3. 上报到云端共享表 ---------------- */

async function report(url) {
  const r = await fetch(`${ENDPOINT}/.cloud/database/rest/rpc/sync_system_recognizer`, {
    method: 'POST',
    headers: {
      'x-wb-webapp-access-key': PUBLISHABLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_secret: SECRET, p_url: url, p_label: LABEL }),
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`上报失败 HTTP ${r.status}: ${text.slice(0, 160)}`);
  return JSON.parse(text);
}

async function probe(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    return r.ok;
  } catch (e) {
    log(`  探测 ${url} 失败：${e.message}${e.cause?.message ? '（' + e.cause.message + '）' : ''}`);
    return false;
  }
}

async function onNewUrl(url) {
  log('拿到隧道地址：', url);
  await tryPublish(url);
}

async function tryPublish(url) {
  // 探测只是参考：地址由 Cloudflare 分配、隧道已注册即代表边缘可达；
  // 本机直连偶尔不通（代理/网络波动），不应卡住写回。
  const ok = await probe(`${url}/health`);
  if (!ok) log('本机探测未通，仍按 Cloudflare 分配地址上报');
  try {
    await report(url);
    currentUrl = url;
    log(`✓ 已写回云端共享表：${url}`);
  } catch (e) {
    log(e.message);
  }
}

/* ---------------- 4. 主循环 ---------------- */

async function tick() {
  if (stopping) return;
  try {
    if (!(await isDecimerUp())) { if (!decimerProc || decimerProc.exitCode !== null) startDecimer(); return; }
    if (!tunnelProc || tunnelProc.exitCode !== null) { startTunnel(); return; }
    // 隧道已给出地址但还没写回成功（例如 Cloudflare 冷启动）：持续重试
    if (capturedUrl && capturedUrl !== currentUrl) { await tryPublish(capturedUrl); return; }
    if (!currentUrl) return;
    const ok = await probe(`${currentUrl}/health`);
    await report(currentUrl);                                 // 刷新 last_ok_at
    log(`心跳 ${ok ? 'OK' : '本机探测未通（已照常上报）'}：${currentUrl}`);
  } catch (e) {
    log('tick 出错：', e.message);
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    log('正在退出…');
    try { tunnelProc?.kill(); decimerProc?.kill(); } catch { /* 忽略 */ }
    process.exit(0);
  });
}

log('=== 波谱分析工作台 · 识别服务守护启动 ===');
await tick();
setInterval(tick, REPORT_INTERVAL_MS);
