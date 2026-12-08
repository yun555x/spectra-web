/* ============================================================================
 * Cloud services (WorkBuddy Cloud Service)
 *   Auth: phone one-time code / WeChat login via OAuth relay
 *   Database: predictions (analysis and recognition records), user_settings (preferences),
 *            recognizer_endpoints (shared recognizer addresses, public read)
 *   Storage: the runtime bucket holds spectrum and structure screenshots
 *
 * The client initialises from publicConfig (endpoint, oauthRelayBaseUrl, publishableKey),
 * 不硬编码、不从 location 推导。owner_id 一律不上传，由数据库 DEFAULT auth.uid() 填充。
 * ==========================================================================*/
'use strict';
var t = (s) => (window.I18N ? window.I18N.t(s) : s);
var tb = (s) => (window.I18N ? window.I18N.block(s) : s);
var scan = (el) => { if (window.I18N && el) window.I18N.scan(el); };
var tp = (p, v) => (window.I18N ? window.I18N.tp(p, v) : p);


/* ---- 1. 初始化（唯一一次） ---- */

const CLOUD_PUBLIC_CONFIG = {
  endpoint: 'https://spectra-workbench.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_VT6YGvN0T6jMra8w8o1xPy_23pGpXVRRWGtyWRSesuRK3IQheqUataU',
};

const cloud = (typeof WorkBuddyCloud !== 'undefined' && WorkBuddyCloud.createWorkBuddyCloud)
  ? WorkBuddyCloud.createWorkBuddyCloud(CLOUD_PUBLIC_CONFIG)
  : null;

const Cloud = {
  ready: false,          // SDK 是否可用
  session: null,         // 当前会话
  user: null,            // 当前用户
  pending: null,         // 登录后要执行的动作
  sharedRecognizers: [], // 云端共享识别服务列表
};

const $$ = (id) => document.getElementById(id);

/* ---- 2. 轻提示 ---- */

let toastTimer = null;
function toast(msg, kind) {
  let el = $$('cloudToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'cloudToast';
    document.body.appendChild(el);
  }
  el.className = 'cloud-toast' + (kind ? ' ' + kind : '');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'error' ? 5000 : 2600);
}

/* ---- 3. 认证：会话 / 登录 / 登出 ---- */

async function restoreSession() {
  if (!cloud) return null;
  const { data: session, error } = await cloud.auth.getSession();
  if (error || !session) { Cloud.session = null; Cloud.user = null; return null; }
  Cloud.session = session;
  Cloud.user = session.user || null;
  return session;
}

/** 统一的登录闸门：没有会话就弹登录框，登录后自动继续 */
async function requireSession() {
  if (!cloud) {
    toast('云服务未加载：请检查网络后刷新页面', 'error');
    return null;
  }
  if (!Cloud.session) await restoreSession();
  if (Cloud.session) return Cloud.session;
  return await new Promise((resolve) => {
    Cloud.pending = resolve;
    openAuthModal();
  });
}

function openAuthModal() {
  const m = $$('authModal');
  if (!m) return;
  m.hidden = false;
  $$('authMsg').className = 'status';
  $$('authMsg').textContent = '';
}

function closeAuthModal() {
  $$('authModal').hidden = true;
  if (Cloud.pending) { const p = Cloud.pending; Cloud.pending = null; p(null); }
}

async function finishLogin(session) {
  Cloud.session = session;
  Cloud.user = session.user || null;
  renderUserBar();
  closeAuthModal();
  if (Cloud.pending) { const p = Cloud.pending; Cloud.pending = null; p(session); }
  toast('已登录' + (Cloud.user?.name ? '：' + Cloud.user.name : ''));
  refreshHistory();
  loadCloudRecognizers();
}

function showLoginError(msg) {
  const el = $$('authMsg');
  if (el) { el.className = 'status error'; el.textContent = msg || t('登录失败，请重试'); }
}

/* ---------- 手机号验证码 ---------- */

let pendingOtp = null;

function onPhoneInput() { $$('authPhoneError').textContent = ''; }

async function sendPhoneCode() {
  const phone = $$('authPhone').value.trim();
  const err = $$('authPhoneError');
  if (!/^1\d{10}$/.test(phone)) {
    err.textContent = t('请输入正确的 11 位手机号');
    return;
  }
  err.textContent = '';
  $$('authMsg').className = 'status';
  $$('authMsg').textContent = t('正在发送验证码…');
  const sent = await cloud.auth.sendOtp({ phone });
  if (sent.error) { showLoginError(sent.error.message); return; }
  pendingOtp = { phone, verificationId: sent.data.verificationId, isExistingUser: sent.data.isExistingUser };
  $$('authMsg').className = 'status';
  $$('authMsg').textContent = t('验证码已发送，请查收短信');
}

async function submitPhoneLogin() {
  const phone = $$('authPhone').value.trim();
  const code = $$('authCode').value.trim();
  if (!pendingOtp || pendingOtp.phone !== phone) {
    showLoginError(t('请先为当前手机号获取验证码'));
    return;
  }
  $$('authMsg').className = 'status';
  $$('authMsg').textContent = t('正在校验…');
  const done = await cloud.auth.verifyOtp({
    phone: pendingOtp.phone,
    verificationId: pendingOtp.verificationId,
    isExistingUser: pendingOtp.isExistingUser,
    token: code,
  });
  if (done.error) { showLoginError(done.error.message); return; }   // 验证码错误时不发新码
  pendingOtp = null;
  await finishLogin(done.data.session || (await restoreSession()));
}

/* ---------- 微信登录（OAuth Relay） ---------- */

async function startWechatLogin() {
  const back = new URL(location.href);
  back.pathname = '/';
  for (const k of ['code', 'state', 'provider']) back.searchParams.delete(k);
  const { data, error } = await cloud.auth.signInWithOAuth({
    provider: 'wechat',
    redirectTo: back.toString(),
  });
  if (error) { showLoginError(error.message); return; }
  location.assign(data.url);   // 同标签页跳转，PKCE/state 存在当前会话里
}

/* ---------- OAuth 回调分发（必须在任何路由守卫之前） ---------- */

async function handleOAuthCallbackIfAny() {
  const url = new URL(location.href);
  if (!url.searchParams.has('code') && !url.searchParams.has('error')) return false;
  const provider = url.searchParams.get('provider');
  if (provider !== 'workbuddy' && provider !== 'wechat') {
    showLoginError(t('授权回调缺少有效的登录方式，请重新登录。'));
    openAuthModal();
    return true;
  }
  const handler = provider === 'workbuddy'
    ? cloud.auth.handleWorkBuddyCallback
    : cloud.auth.handleWechatWebCallback;
  if (typeof handler !== 'function') {
    showLoginError('当前 SDK 不支持该登录方式的回调，请改用手机号登录。');
    openAuthModal();
    return true;
  }
  const { data: session, error } = await handler.call(cloud.auth);
  if (error) { showLoginError(error.message); openAuthModal(); return true; }
  if (session) {
    for (const k of ['code', 'state', 'provider']) url.searchParams.delete(k);
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    Cloud.session = session;
    Cloud.user = session.user || null;
    renderUserBar();
    toast('已登录' + (Cloud.user?.name ? '：' + Cloud.user.name : ''));
    return true;
  }
  return false;
}

/* ---- 4. 云数据库 ---- */

async function dbSaveRecord(rec) {
  const { data, error } = await cloud.database.from('predictions').insert({
    kind: rec.kind,
    title: rec.title,
    smiles: rec.smiles || null,
    formula: rec.formula || null,
    source: rec.source || null,
    summary: rec.summary || null,
    image_path: rec.image_path || null,
    payload: rec.payload || null,
    owner_name: Cloud.user?.name ?? null,
  }).select('id');
  if (error) throw error;
  if (!data || !data.length) throw new Error('没有写入任何记录 —— 请确认已登录（未登录时云端会拒绝写入）');
  return data[0];
}

async function dbListRecords(limit = 60) {
  const { data, error } = await cloud.database.from('predictions')
    .select('id,kind,title,smiles,formula,source,summary,image_path,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

async function dbDeleteRecord(id) {
  const { data, error } = await cloud.database.from('predictions').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data || !data.length) throw new Error('没有删除任何记录 —— 该记录可能不存在，或不属于当前账号');
  return true;
}

async function dbGetSetting(key) {
  const { data, error } = await cloud.database.from('user_settings')
    .select('value').eq('key', key).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

async function dbSetSetting(key, value) {
  const { data: existing, error: e0 } = await cloud.database.from('user_settings')
    .select('id').eq('key', key).maybeSingle();
  if (e0) throw e0;
  if (existing) {
    const { data, error } = await cloud.database.from('user_settings')
      .update({ value, updated_at: new Date().toISOString() }).eq('id', existing.id).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('设置未保存 —— 请确认已登录');
  } else {
    const { error } = await cloud.database.from('user_settings').insert({ key, value }).select('id');
    if (error) throw error;
  }
}

async function dbListRecognizers() {
  const { data, error } = await cloud.database.from('recognizer_endpoints')
    .select('id,label,url,note,owner_name,last_ok_at,created_at')
    .eq('enabled', true)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return data || [];
}

async function dbShareRecognizer(label, url, note) {
  const { data, error } = await cloud.database.from('recognizer_endpoints')
    .insert({
      label, url, note: note || null,
      owner_name: Cloud.user?.name ?? null,
      last_ok_at: new Date().toISOString(),
    })
    .select('id');
  if (error) throw error;
  if (!data || !data.length) throw new Error('共享失败 —— 请先登录再共享识别服务');
  return data[0];
}

/* ---- 5. 云存储 ---- */

async function uploadImage(file, session) {
  const ext = file.type === 'image/png' ? 'png' : (file.type === 'image/gif' ? 'gif' : 'jpg');
  const path = cloud.storage.userPath(
    session.user.id,
    `spectra/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`,
  );
  const up = await cloud.storage.upload(path, file, {
    contentType: file.type || 'image/png',
    upsert: false,
  });
  if (up.error) throw up.error;
  return path;
}

async function signedUrlOf(path, ttl = 3600) {
  const res = await cloud.storage.createSignedUrl(path, ttl);
  if (res.error) throw res.error;
  const d = res.data;
  return d?.signedUrl || d?.url || (typeof d === 'string' ? d : null);
}

/* ---- 6. 业务动作：保存 / 读取记录 ---- */

/** 保存一条分析记录（未登录自动弹登录框） */
async function saveRecord(rec) {
  try {
    const session = await requireSession();
    if (!session) return false;                       // 用户关闭了登录框
    let imagePath = null;
    if (rec.file) {
      try { imagePath = await uploadImage(rec.file, session); }
      catch (e) { toast('原图未能上传到云存储，已只保存数据：' + (e.message || e), 'error'); }
    }
    await dbSaveRecord({ ...rec, image_path: imagePath });
    toast('已保存到云端');
    refreshHistory();
    return true;
  } catch (e) {
    toast('保存失败：' + (e.message || e), 'error');
    return false;
  }
}

/* ---- 7. UI：用户条 / 历史 / 共享识别服务 ---- */

function renderUserBar() {
  const bar = $$('userBar');
  if (!bar) return;
  if (!cloud) {
    bar.innerHTML = '<span class="status warn">云服务未加载</span>';
    scan(bar);
    return;
  }
  if (Cloud.user) {
    const name = Cloud.user.name || Cloud.user.phone || Cloud.user.email || t('已登录用户');
    bar.innerHTML = `<span class="who">👤 ${escapeHtml(String(name))}</span>`
      + '<button id="logoutBtn" class="secondary small">退出</button>';
    $$('logoutBtn').addEventListener('click', async () => {
      await cloud.auth.signOut();
      Cloud.session = null; Cloud.user = null;
      renderUserBar(); renderHistory([]); toast('已退出登录');
    });
  } else {
    bar.innerHTML = '<button id="loginBtn" class="secondary small">登录 / 注册</button>';
    scan(bar);
    $$('loginBtn').addEventListener('click', () => { Cloud.pending = null; openAuthModal(); });
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const KIND_LABEL = { forward: '结构 → 谱图', reverse: '谱图 → 结构', ocr: t('结构截图识别') };

async function refreshHistory() {
  const box = $$('historyList');
  const st = $$('historyStatus');
  if (!box) return;
  if (!cloud) { box.innerHTML = '<p class="empty">云服务未加载，无法读取云端记录。</p>'; scan(box); return; }
  if (!Cloud.user) {
    box.innerHTML = '<p class="empty">登录后即可把预测结果、谱图解析与识别记录保存到云端，换设备也能继续。</p>';
    scan(box);
    if (st) { st.className = 'status'; st.textContent = ''; }
    return;
  }
  if (st) { st.className = 'status'; st.textContent = t('读取中…'); }
  try {
    const rows = await dbListRecords();
    renderHistory(rows);
    if (st) { st.className = 'status'; st.textContent = tp('共 {n} 条云端记录', { n: rows.length }); }
  } catch (e) {
    if (st) { st.className = 'status error'; st.textContent = t('读取失败：') + (e.message || e); }
  }
}

async function renderHistory(rows) {
  const box = $$('historyList');
  if (!box) return;
  if (!rows.length) {
    box.innerHTML = '<p class="empty">还没有云端记录 —— 在「结构 → 谱图」或「谱图 → 结构」里点「☁ 保存」试试。</p>';
    scan(box);
    return;
  }
  // 有原图的记录取签名 URL（短时效，不落库）
  const urls = {};
  await Promise.all(rows.map(async (r) => {
    if (!r.image_path) return;
    try { urls[r.id] = await signedUrlOf(r.image_path, 3600); } catch { urls[r.id] = null; }
  }));

  box.innerHTML = rows.map((r) => `
    <div class="hist-item">
      <div class="hist-main">
        <div class="hist-title">
          <span class="badge">${KIND_LABEL[r.kind] || r.kind}</span>
          <b>${escapeHtml(r.title || t('（无标题）'))}</b>
          ${r.formula ? `<span class="cform">${escapeHtml(r.formula)}</span>` : ''}
        </div>
        <div class="hist-meta">
          ${r.smiles ? `<code>${escapeHtml(r.smiles)}</code>` : ''}
          ${r.summary ? `<span class="note">${escapeHtml(r.summary)}</span>` : ''}
          <span class="time">${new Date(r.created_at).toLocaleString('zh-CN')}</span>
        </div>
      </div>
      ${urls[r.id] ? `<img class="hist-thumb" src="${urls[r.id]}" alt="原图">` : ''}
      <div class="hist-actions">
        <button class="secondary small" data-load="${r.id}">载入</button>
        <button class="linkbtn" data-del="${r.id}">删除</button>
      </div>
    </div>`).join('');

  box.querySelectorAll('[data-load]').forEach((b) => b.addEventListener('click', () => loadRecord(+b.dataset.load, rows)));
  box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(t('确定删除这条云端记录？此操作不可恢复。'))) return;
    try { await dbDeleteRecord(+b.dataset.del); toast('已删除'); refreshHistory(); }
    catch (e) { toast('删除失败：' + (e.message || e), 'error'); }
  }));
}

async function loadRecord(id, rows) {
  const r = rows.find((x) => x.id === id);
  if (!r) return;
  try {
    const { data, error } = await cloud.database.from('predictions')
      .select('payload').eq('id', id).single();
    if (error) throw error;
    const p = data?.payload || {};
    if (r.kind === 'reverse') {
      // 谱图 → 结构：恢复峰列表与分子式后自动匹配
      document.querySelector('.mode[data-mode="reverse"]').click();
      if (Array.isArray(p.peaks)) { window.__setPeaks(p.peaks); }
      if (p.formula) $$('matchFormula').value = p.formula;
      toast('已载入峰列表，可点「⑤ 匹配结构」重跑');
      if (Array.isArray(p.peaks) && p.peaks.length) $$('matchBtn')?.click();
    } else {
      // 结构 → 谱图：用 SMILES 重新预测（服务端始终可得，保证结果新鲜）
      document.querySelector('.mode[data-mode="forward"]').click();
      if (r.smiles) {
        $$('smilesInput').value = r.smiles;
        toast('已载入结构，正在重新预测…');
        $$('predictBtn').click();
      }
    }
  } catch (e) {
    toast('载入失败：' + (e.message || e), 'error');
  }
}

/* ---- 8. 共享识别服务（让所有人免配置截图识别） ---- */

const LS_RECOG = 'spectra.recognizerUrl';

async function probeRecognizer(url, timeoutMs = 4000) {
  try {
    const base = url.replace(/\/+$/, '').replace(/\/predict$/, '');
    const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch { return false; }
}

/** 逐个探测共享地址是否真的可达（浏览器直连），返回带 online 标记的列表 */
async function probeRecognizers(list) {
  await Promise.all(list.map(async (r) => { r.online = await probeRecognizer(r.url); }));
  // 在线的排前面，其余按时间倒序
  return list.slice().sort((a, b) => (b.online - a.online));
}

/**
 * 云端常驻识别服务（内置兜底）。
 * 部署在 ModelScope 创空间，7×24 在线，不依赖任何人的电脑开机。
 * 放在列表末尾：都在线时优先用共享者自己的地址（通常更快），
 * 其它地址全离线时它会兜底接管。
 */
const BUILTIN_RECOGNIZER = {
  id: 'builtin-modelscope',
  label: '云端常驻识别服务（魔搭）',
  url: 'https://ocr-cloud.chemspectra.top.chemspectra.top/predict',
  note: 'ModelScope 创空间，7×24 常驻',
  owner_name: 'Spectra-Web',
  builtin: true,
};

async function loadCloudRecognizers() {
  if (!cloud) return;
  const sel = $$('cloudRecognizer');
  const st = $$('cloudRecogStatus');
  try {
    Cloud.sharedRecognizers = (await dbListRecognizers()).concat([BUILTIN_RECOGNIZER]);
  } catch (e) {
    Cloud.sharedRecognizers = [BUILTIN_RECOGNIZER];
    if (st) { st.className = 'status warn'; st.textContent = t('云端共享列表读取失败：') + (e.message || e); }
  }
  if (Cloud.sharedRecognizers.length) {
    if (st) { st.className = 'status'; st.textContent = tp('正在探测 {n} 个共享地址…', { n: Cloud.sharedRecognizers.length }); }
    Cloud.sharedRecognizers = await probeRecognizers(Cloud.sharedRecognizers);
  }
  if (sel) {
    sel.innerHTML = Cloud.sharedRecognizers.length
      ? Cloud.sharedRecognizers.map((r, i) =>
        `<option value="${i}">${r.online ? t('● 在线') : t('○ 未连通')} ｜ ${escapeHtml(t((r.label || '').trim()))}${(window.I18N && I18N.lang==='en') ? ' (' : '（'}${escapeHtml(t((r.owner_name || '').trim()) || t('匿名用户'))}${(window.I18N && I18N.lang==='en') ? ')' : '）'}</option>`).join('')
      : '<option value="">（暂无共享地址）</option>';
  }
  // 自动接入：本地没配过就挑第一个「探测在线」的；全都不在线时提示但不占用
  if (Cloud.sharedRecognizers.length && !(window.state?.recognizerUrl)) {
    const first = Cloud.sharedRecognizers.find((r) => r.online);
    if (first) {
      adoptRecognizer(first, true);
      const n = Cloud.sharedRecognizers.filter((r) => r.online).length;
      if (st) { st.className = 'status'; st.textContent = tp('云端共 {n} 个共享地址，{m} 个在线，已自动接入「{label}」', { n: Cloud.sharedRecognizers.length, m: n, label: first.label }); }
    } else if (st) {
      st.className = 'status warn';
      st.textContent = t('共享地址当前都无法直连（提供者可能没开机，或你的网络无法直连其地址）。可在下方填入自己的地址。');
    }
  }
  if (st && Cloud.sharedRecognizers.length && !st.textContent) {
    const n = Cloud.sharedRecognizers.filter((r) => r.online).length;
    st.className = n ? 'status' : 'status warn';
    st.textContent = tp('云端共 {n} 个共享地址，其中 {m} 个当前可直连', { n: Cloud.sharedRecognizers.length, m: n });
  }
}

function adoptRecognizer(r, silent) {
  if (!r) return;
  window.state.recognizerUrl = r.url;
  try { localStorage.setItem(LS_RECOG, r.url); } catch { /* 忽略 */ }
  const el = $$('recogStatus');
  if (el) {
    el.className = 'status';
    el.textContent = tp('✓ 已接入共享识别服务「{label}」（由 {owner} 提供），可直接粘贴结构式截图', { label: t(r.label), owner: r.owner_name || '匿名用户' });
  }
  if (!silent) toast('已切换到该共享识别服务');
}

/** 上次记住的地址可能已经失效（隧道重启换了地址）：探测不通就清掉，让云端共享接管 */
async function validateStoredRecognizer() {
  const u = window.state?.recognizerUrl;
  if (!u) return;
  const ok = await probeRecognizer(u, 4000);
  if (!ok) {
    try { localStorage.removeItem(LS_RECOG); } catch { /* 忽略 */ }
    window.state.recognizerUrl = '';
    const el = $$('recogStatus');
    if (el) { el.className = 'status'; el.textContent = ''; }
  }
}

/* ---- 9. 启动 ---- */

async function initCloud() {
  if (!cloud) { renderUserBar(); return; }
  Cloud.ready = true;

  // 登录框事件
  $$('authSendCode')?.addEventListener('click', sendPhoneCode);
  $$('authSubmit')?.addEventListener('click', submitPhoneLogin);
  $$('authPhone')?.addEventListener('input', onPhoneInput);
  $$('authWechat')?.addEventListener('click', startWechatLogin);
  $$('authClose')?.addEventListener('click', closeAuthModal);
  $$('refreshHistory')?.addEventListener('click', () => refreshHistory());

  const handled = await handleOAuthCallbackIfAny();
  if (!handled) await restoreSession();
  renderUserBar();

  cloud.auth.onAuthStateChange((_event, session) => {
    Cloud.session = session || null;
    Cloud.user = session?.user ?? null;
    renderUserBar();
  });

  await validateStoredRecognizer();
  await loadCloudRecognizers();
  refreshHistory();
}

document.addEventListener('DOMContentLoaded', initCloud);

// 暴露给 app.js
window.SpectraCloud = {
  cloud, Cloud, toast, renderUserBar,
  requireSession, saveRecord, refreshHistory, loadCloudRecognizers, dbShareRecognizer,
  dbGetSetting, dbSetSetting, adoptRecognizer, LS_RECOG,
};

/* ---- 语言切换后重绘云端相关界面 ---- */
if (window.I18N) {
  window.I18N.onChange(() => {
    try { renderUserBar(); } catch { /* 忽略 */ }
    try { refreshHistory(); } catch { /* 忽略 */ }
  });
}
