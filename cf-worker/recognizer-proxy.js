/**
 * Cloudflare Worker：Spectra-Web 识别服务代理
 *
 * 作用：魔搭创空间的 API 必须带 ModelScope 令牌才能访问（否则 401），
 *       令牌不能暴露给访客，所以在 Worker 里统一注入，对外只暴露自己的域名。
 *
 * 部署：Cloudflare 控制台 → Workers 和 Pages → 创建 Worker → 粘贴本文件 →
 *       设置 → 变量和机密 → 添加 MS_TOKEN（加密）→
 *       触发器 → 自定义域 → 例如 ocr-cloud.chemspectra.top
 */
export default {
  async fetch(request, env) {
    const CORS = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);
    const UPSTREAM = 'https://studio-zhouyun5-spectra-recognizer.api-inference.modelscope.net';
    const target = UPSTREAM + (url.pathname || '/health') + (url.search || '');

    const headers = new Headers(request.headers);
    headers.set('Authorization', `Bearer ${env.MS_TOKEN}`);
    headers.delete('host');

    const init = { method: request.method, headers, redirect: 'follow' };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }

    const resp = await fetch(target, init);
    const body = await resp.arrayBuffer();
    const out = new Headers(resp.headers);
    for (const [k, v] of Object.entries(CORS)) out.set(k, v);
    return new Response(body, { status: resp.status, headers: out });
  },

  /**
   * 保活：魔搭免费容器长时间无访问会休眠，唤醒（加载 664 MB 权重）要约 80 秒。
   * 每 10 分钟轻点一次 /health，让它一直保持热状态。
   * 需在 Worker 的「触发器 → Cron 触发器」里添加 */10 * * * *
   */
  async scheduled(_event, env) {
    await fetch('https://studio-zhouyun5-spectra-recognizer.api-inference.modelscope.net/health', {
      headers: { Authorization: `Bearer ${env.MS_TOKEN}` },
    });
  },
};
