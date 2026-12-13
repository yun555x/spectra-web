/* Spectra-Web spectrum renderer
 * 参考格式：UOCHB NMR Challenge 风格 —— 白底红峰、竖排化学位移标注、
 * 积分数字、二维谱带 ¹H/¹³C 一维投影与右侧 C 轴刻度。
 * Interaction: wheel zoom, drag pan, double-click reset, hover readout, and two-way
* linking with the peak table.
 *
 * 依赖：调用前请设置 canvas._cssW / canvas._cssH（CSS 像素尺寸），
 *      引擎据此处理 HiDPI。
 */
'use strict';

const SV = (() => {
  const INK = '#1f2937';
  const PEAK = '#d0342c';
  const PEAK_DIM = 'rgba(208,52,44,0.32)';
  const GRID = '#eef2f7';
  const AXIS = '#9aa7b8';
  const HILITE = '#2563eb';
  const INTEGRAL = '#0d9488';
  const INTNUM = '#0e7490';
  const MUTED = '#64748b';

  function setup(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas._cssW || canvas.width;
    const h = canvas._cssH || canvas.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    canvas._w = w; canvas._h = h;
    return ctx;
  }

  /** 二项式系数（Pascal 三角形） */
  function binom(n, k) {
    if (k < 0 || k > n) return 0;
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    return c;
  }

  /** 合并重合子峰（位置差 < 1e-4 ppm 视为同一条） */
  function mergeLines(lines) {
    const map = new Map();
    for (const l of lines) {
      const key = Math.round(l.off * 1e4);
      const e = map.get(key);
      if (e) {
        e.w += l.w;
        for (const j of l.js) if (!e.js.includes(j)) e.js.push(j);
      } else {
        map.set(key, { off: l.off, w: l.w, js: l.js.slice() });
      }
    }
    return [...map.values()];
  }

  /**
   * 一阶裂分展开：按耦合列表依次劈裂，子峰强度取 Pascal 三角形系数。
   * 返回 [{ delta, weight, js, parent }]，weight 之和为 1（面积守恒）。
   */
  function expandSignal(sig, freq) {
    const cs = (sig.couplings || []).filter((c) => c && c.J > 0 && c.n > 0);
    let lines = [{ off: 0, w: 1, js: [] }];
    for (const c of cs) {
      const dj = c.J / freq;
      const next = [];
      for (const l of lines) {
        for (let k = 0; k <= c.n; k++) {
          next.push({
            off: l.off + (k - c.n / 2) * dj,
            w: l.w * binom(c.n, k),
            js: l.js.concat(c.J),
          });
        }
      }
      lines = mergeLines(next);
    }
    const total = lines.reduce((a, l) => a + l.w, 0) || 1;
    return lines.map((l) => ({
      delta: sig.delta + l.off, weight: l.w / total, js: l.js, parent: sig,
    }));
  }

  function niceTicks(min, max, target = 10) {
    const span = max - min;
    if (!(span > 0)) return { ticks: [min], decimals: 1 };
    const step0 = span / target;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((c) => span / c <= target) || 10 * mag;
    const first = Math.ceil(min / step) * step;
    const ticks = [];
    for (let v = first; v <= max + step * 1e-9; v += step) ticks.push(+v.toFixed(6));
    return { ticks, decimals: Math.max(0, -Math.floor(Math.log10(step)) + (step % 1 ? 1 : 0)) };
  }

  function tooltip(ctx, W, px, py, lines) {
    ctx.font = '11px sans-serif';
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
    const h = lines.length * 15 + 10;
    const x = Math.max(2, Math.min(px + 12, W - w - 4));
    const y = Math.max(2, py - h - 8);
    ctx.fillStyle = 'rgba(255,255,255,0.97)';
    ctx.strokeStyle = '#bbb';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = 'left';
    lines.forEach((l, i) => ctx.fillText(l, x + 8, y + 17 + i * 15));
  }

  /** 规范谱图标注，如 "¹H NMR (600 MHz, CDCl₃)" */
  function nucleusCaption(isCarbon, frequency, solvent) {
    const nuc = isCarbon ? '¹³C NMR' : '¹H NMR';
    const parts = [];
    if (frequency) parts.push(`${frequency} MHz`);
    if (solvent) parts.push(solvent);
    return parts.length ? `${nuc} (${parts.join(', ')})` : nuc;
  }

  /**
   * 标注防重叠：按真实文字宽度做「区间打包」，
   * 同一行内只允许互不重叠的标注，装不下就换到上一行。
   * 返回每个标注的 tier（行号）与总行数。
   */
  function layoutLabels(ctx, items, gap = 6) {
    const rowRight = [];
    const out = [];
    for (const it of items) {
      const w = ctx.measureText(it.text).width + gap;
      let r = 0;
      while (r < rowRight.length && rowRight[r] > it.x - w / 2) r++;
      rowRight[r] = it.x + w / 2;
      out.push({ x: it.x, text: it.text, tier: r, s: it.s });
    }
    return { items: out, rows: rowRight.length };
  }

  /** 画两行图头：分子式（粗） / 核磁条件；右上角灰色备注 */
  function drawHeader(ctx, o, mL, W, mR, isCarbon) {
    ctx.textAlign = 'left';
    let y = 15;
    if (o.formula) {
      ctx.font = 'bold 14px sans-serif'; ctx.fillStyle = INK;
      ctx.fillText(o.formula, mL, y); y += 17;
    } else if (o.title) {
      ctx.font = 'bold 13px sans-serif'; ctx.fillStyle = INK;
      ctx.fillText(o.title, mL, y); y += 17;
    }
    ctx.font = '12px sans-serif'; ctx.fillStyle = '#5b6b7f';
    ctx.fillText(nucleusCaption(isCarbon, o.frequency, o.solvent), mL, y);
    if (o.note !== false) {
      ctx.textAlign = 'right'; ctx.font = '11px sans-serif'; ctx.fillStyle = '#94a3b8';
      ctx.fillText(o.note || '预测谱（经验库推算，非实测）', W - mR, 15);
    }
  }

  // ============================ 一维谱 ============================
  class Spec1D {
    /**
     * @param opts { signals, isCarbon, title, onHover(signal|null), onClick(signal) }
     */
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.opts = opts;
      this.all = (opts.signals || []).slice();
      this.view = null;
      this.hoverPeak = null;
      this.activePeak = null;
      this._mouse = null;
      this._bind();
    }

    get xRange() {
      if (this.view) return this.view;
      const ds = this.all.map((s) => s.delta);
      let lo = Math.min(...ds), hi = Math.max(...ds);
      if (!isFinite(lo)) { lo = 0; hi = 10; }
      const pad = Math.max((hi - lo) * 0.12, this.opts.isCarbon ? 5 : 0.5);
      return [
        Math.min(lo - pad, this.opts.isCarbon ? -5 : -0.5),
        Math.max(hi + pad, this.opts.isCarbon ? 225 : 10),
      ];
    }

    setView(min, max) { this.view = [min, max]; this.draw(); }
    reset() { this.view = null; this.activePeak = null; this.draw(); }

    /** 以 ppm 位置为轴心缩放 */
    zoomAt(px, factor) {
      const [lo, hi] = this.xRange;
      const pivot = lo + (px / this._plotW) * (hi - lo);
      this.setView(pivot - (pivot - lo) * factor, pivot + (hi - pivot) * factor);
    }

    /** 当前全部子峰（含一阶裂分）；无耦合的信号退化为单峰 */
    linesNow() {
      const f = Number(this.opts.frequency) || 400;
      const out = [];
      for (const s of this.all) {
        if (this.opts.isCarbon || !s.couplings || !s.couplings.length) {
          out.push({ delta: s.delta, weight: 1, js: [], parent: s });
        } else {
          for (const l of expandSignal(s, f)) out.push(l);
        }
      }
      return out;
    }

    /** 定位并聚焦到某个信号（峰表点击）；窗口宽度按该信号的裂分总宽自适应 */
    focusOn(delta) {
      const sig = this.all.find((s) => Math.abs(s.delta - delta) < 1e-6) || null;
      let target = this.opts.isCarbon ? 30 : 1.2;
      if (sig && !this.opts.isCarbon) {
        const ls = this.linesNow().filter((l) => l.parent === sig);
        if (ls.length > 1) {
          const span = Math.max(...ls.map((l) => l.delta)) - Math.min(...ls.map((l) => l.delta));
          target = Math.max(0.2, Math.min(1.2, span * 4 + 0.08));
        }
      }
      this.activePeak = sig;
      this.activeLine = null;
      this.view = [delta - target, delta + target];
      this.draw();
    }

    /** 仅高亮（峰表悬停），不改变视野 */
    highlight(delta) {
      this.activePeak = delta == null ? null : this.all.find((s) => Math.abs(s.delta - delta) < 1e-6) || null;
      this.draw();
    }

    _bind() {
      const c = this.canvas;
      c.style.cursor = 'crosshair';
      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = c.getBoundingClientRect();
        this.zoomAt(e.clientX - rect.left - this._mL, e.deltaY > 0 ? 1.15 : 1 / 1.15);
      }, { passive: false });

      let drag = null;
      c.addEventListener('mousedown', (e) => {
        const [lo, hi] = this.xRange;
        drag = { x: e.clientX, lo, span: hi - lo, moved: false };
      });
      window.addEventListener('mouseup', () => { drag = null; });
      c.addEventListener('mousemove', (e) => {
        const rect = c.getBoundingClientRect();
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        if (drag && (e.buttons & 1)) {
          const dppm = ((drag.x - e.clientX) / this._plotW) * drag.span;
          drag.moved = true;
          this.setView(drag.lo + dppm, drag.lo + dppm + drag.span);
          return;
        }
        const [lo, hi] = this.xRange;
        const ppm = lo + ((px - this._mL) / this._plotW) * (hi - lo);
        const tol = (hi - lo) * 0.02;
        let best = null, bestD = tol;
        for (const l of this.linesNow()) {
          const d = Math.abs(l.delta - ppm);
          if (d < bestD) { bestD = d; best = l; }
        }
        const found = best ? best.parent : null;
        const changed = found !== this.hoverPeak;
        this.hoverPeak = found;
        this.hoverLine = best;
        this._mouse = { px, py };
        if (changed && this.opts.onHover) this.opts.onHover(found);
        this.draw();
      });
      c.addEventListener('mouseleave', () => {
        this.hoverPeak = null; this.hoverLine = null; this._mouse = null;
        if (this.opts.onHover) this.opts.onHover(null);
        this.draw();
      });
      c.addEventListener('dblclick', () => this.reset());
      c.addEventListener('click', () => {
        if (drag && drag.moved) return;
        if (this.hoverPeak && this.opts.onClick) this.opts.onClick(this.hoverPeak);
      });
    }

    draw() {
      const c = this.canvas;
      const ctx = setup(c);
      const W = c._w, H = c._h;
      const o = this.opts;
      const isC = !!o.isCarbon;
      const showLabels = !!o.showDeltaLabels;
      const hasInt = !isC && o.showIntegral !== false && this.all.some((s) => (s.integral || 0) > 0);

      const mL = 46, mR = 18, mT = isC ? 60 : 68, mB = 40;
      const intBand = hasInt ? 56 : 0;
      this._mL = mL; this._plotW = Math.max(W - mL - mR, 10);
      const [lo, hi] = this.xRange;
      const x2px = (ppm) => mL + ((hi - ppm) / (hi - lo)) * this._plotW;
      const plotH = H - mT - mB;
      const baseY = mT + plotH;        // 绘图区底（坐标轴所在）
      const specBaseY = baseY - intBand; // 谱图基线（积分带之上）

      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);

      // ---------- 图头：分子式 / 核磁条件 ----------
      drawHeader(ctx, o, mL, W, mR, isC);

      // ---------- 坐标框与刻度 ----------
      ctx.strokeStyle = AXIS; ctx.lineWidth = 1;
      ctx.strokeRect(mL, mT, this._plotW, plotH);
      const { ticks, decimals } = niceTicks(lo, hi, 11);
      ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
      for (const t of ticks) {
        const x = x2px(t);
        if (x < mL - 1 || x > W - mR + 1) continue;
        ctx.strokeStyle = GRID;
        ctx.beginPath(); ctx.moveTo(x, mT); ctx.lineTo(x, baseY); ctx.stroke();
        ctx.strokeStyle = AXIS; ctx.fillStyle = INK;
        ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x, baseY + 4); ctx.stroke();
        ctx.fillText(t.toFixed(decimals), x, baseY + 18);
      }
      ctx.fillStyle = INK; ctx.font = '12px sans-serif';
      ctx.fillText(isC ? 'δC (ppm)' : 'δH (ppm)', mL + this._plotW / 2, H - 8);

      if (!this.all.length) {
        ctx.fillStyle = INK; ctx.textAlign = 'center';
        ctx.fillText('无信号', W / 2, mT + plotH / 2);
        return;
      }

      const inView = this.all.filter((s) => s.delta >= lo && s.delta <= hi);
      const sorted = [...inView].sort((a, b) => a.delta - b.delta);

      // ---------- 峰位标注布局（默认关闭；开启时用区间打包保证不重叠） ----------
      let labelH = 0, labels = null;
      if (showLabels && sorted.length) {
        ctx.font = '11px sans-serif';
        labels = layoutLabels(ctx, sorted.map((s) => ({
          x: x2px(s.delta),
          text: isC ? s.delta.toFixed(1) : s.delta.toFixed(2) + (s.labile ? '*' : ''),
          s,
        })), 8);
        labelH = labels.rows * 13 + 10;
      }

      if (isC) {
        // ---------- ¹³C 棒状谱 ----------
        const stickTop = mT + labelH + 10;
        ctx.strokeStyle = PEAK; ctx.lineWidth = 1.8;
        for (const s of sorted) {
          const x = x2px(s.delta);
          ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x, stickTop); ctx.stroke();
        }
        if (labels) {
          ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
          const withType = labels.rows === 1;
          for (const it of labels.items) {
            const y = mT + 13 + it.tier * 13;
            ctx.fillStyle = PEAK; ctx.fillText(it.text, it.x, y);
            if (withType && it.s.cType) {
              ctx.fillStyle = MUTED; ctx.font = '10px sans-serif';
              ctx.fillText(it.s.cType, it.x, y + 11);
              ctx.font = '11px sans-serif';
            }
            ctx.strokeStyle = PEAK_DIM; ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(it.x, y + (withType && it.s.cType ? 14 : 3));
            ctx.lineTo(it.x, stickTop - 2);
            ctx.stroke();
          }
        }
      } else {
        // ---------- ¹H 洛伦兹峰形 ----------
        const lw = Math.max((hi - lo) / 900, 0.0016);
        const N = 1400;
        const dx = (hi - lo) / (N - 1);
        const curve = new Float64Array(N);
        const lines = this.linesNow();
        for (const l of lines) {
          if (l.delta < lo - 0.6 || l.delta > hi + 0.6) continue;
          const amp = (l.parent.integral || 1) * 100 * l.weight;
          for (let k = 0; k < N; k++) {
            const ppm = lo + k * dx;
            curve[k] += amp * lw * lw / ((ppm - l.delta) ** 2 + lw * lw);
          }
        }
        const cmax = Math.max(...curve, 1);
        const specH = Math.max(plotH - intBand - labelH - 14, 30);
        ctx.strokeStyle = PEAK; ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < N; k++) {
          const ppm = lo + k * dx;
          const y = specBaseY - (curve[k] / cmax) * specH;
          k === 0 ? ctx.moveTo(x2px(ppm), y) : ctx.lineTo(x2px(ppm), y);
        }
        ctx.stroke();

        // ---------- 实测峰叠加（预测 vs 实测对比） ----------
        if (o.observed && o.observed.length) {
          const maxInt = Math.max(...o.observed.map((p) => p.integral || 1), 1);
          const idxOf = (ppm) => Math.max(0, Math.min(N - 1, Math.round((ppm - lo) / dx)));
          const topY = (ppm) => specBaseY - (curve[idxOf(ppm)] / cmax) * specH;

          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = 2;
          for (const ob of o.observed) {
            const x = x2px(ob.delta);
            if (x < mL || x > W - mR) continue;
            const h = specH * 0.82 * ((ob.integral || 1) / maxInt);
            ctx.beginPath(); ctx.moveTo(x, specBaseY); ctx.lineTo(x, specBaseY - h); ctx.stroke();
            if (ob.status === 'obs-only') {              // ▲ 仅实测
              ctx.fillStyle = '#2563eb';
              ctx.beginPath();
              ctx.moveTo(x, specBaseY - h - 12); ctx.lineTo(x - 5, specBaseY - h - 4); ctx.lineTo(x + 5, specBaseY - h - 4);
              ctx.closePath(); ctx.fill();
            }
          }
          ctx.fillStyle = PEAK;
          for (const sg of sorted) {                     // ▼ 仅预测
            if (sg._cmp !== 'pred-only') continue;
            const x = x2px(sg.delta);
            if (x < mL || x > W - mR) continue;
            const y = topY(sg.delta);
            ctx.beginPath();
            ctx.moveTo(x, y + 14); ctx.lineTo(x - 5, y + 6); ctx.lineTo(x + 5, y + 6);
            ctx.closePath(); ctx.fill();
          }
        }

        // 峰位标注（按需）
        if (labels) {
          ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
          for (const it of labels.items) {
            const y = mT + 13 + it.tier * 13;
            ctx.fillStyle = PEAK; ctx.fillText(it.text, it.x, y);
            ctx.strokeStyle = PEAK_DIM; ctx.lineWidth = 0.8;
            ctx.beginPath(); ctx.moveTo(it.x, y + 3); ctx.lineTo(it.x, mT + labelH + 6); ctx.stroke();
          }
        }

        // ---------- 积分曲线（阶梯式）与积分数字 ----------
        if (hasInt) {
          const cum = new Float64Array(N);
          let acc = 0;
          for (let k = 0; k < N; k++) {
            if (k > 0) acc += ((curve[k] + curve[k - 1]) / 2) * dx;
            cum[k] = acc;
          }
          const tot = cum[N - 1] || 1;
          const ih = intBand - 22;
          const yOf = (v) => baseY - 3 - (v / tot) * ih;
          const hOf = (ppm) => (cum[Math.max(0, Math.min(N - 1, Math.round((ppm - lo) / dx)))] / tot) * ih;

          ctx.strokeStyle = INTEGRAL; ctx.lineWidth = 1.3;
          ctx.beginPath();
          for (let k = 0; k < N; k++) {
            const ppm = lo + k * dx;
            const y = yOf(cum[k]);
            k === 0 ? ctx.moveTo(x2px(ppm), y) : ctx.lineTo(x2px(ppm), y);
          }
          ctx.stroke();

          ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
          let lastN = null;
          for (let i = 0; i < sorted.length; i++) {
            const s = sorted[i];
            if (!(s.integral > 0)) continue;
            const after = sorted[i + 1] ? (s.delta + sorted[i + 1].delta) / 2 : s.delta + 0.08;
            let px = x2px(s.delta);
            let py = baseY - 3 - hOf(after) - 4;
            if (lastN && Math.abs(px - lastN.x) < 15 && Math.abs(py - lastN.y) < 11) px += 13;
            ctx.fillStyle = INTNUM;
            ctx.fillText(String(s.integral), px, py);
            lastN = { x: px, y: py };
          }
        }
      }

      // 联动高亮竖线
      const mark = this.hoverLine
        ? { delta: this.hoverLine.delta }
        : (this.hoverPeak || this.activePeak);
      if (mark) {
        const x = x2px(mark.delta);
        ctx.strokeStyle = HILITE; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x, mT); ctx.lineTo(x, baseY); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = HILITE;
        ctx.beginPath(); ctx.arc(x, specBaseY, 3, 0, Math.PI * 2); ctx.fill();
      }

      if (this._mouse && this.hoverPeak) {
        const s = this.hoverPeak;
        const I = window.I18N;
        const tp = (k, v) => (I ? I.tp(k, v) : k.replace(/\{(\w+)\}/g, (m, x) => (v && v[x] != null ? v[x] : m)));
        const lines = this.opts.isCarbon
          ? [`δC ${s.delta.toFixed(1)} ppm`,
             tp('{c} · 库匹配 {n} 条 · 证据强度 {cf}', { c: s.cType || '', n: s.ncs, cf: (I ? I.t(s.confidence) : s.confidence) }),
             tp('σ=±{s} · HOSE {l} 层', { s: s.std, l: s.level })]
          : [`δH ${(this.hoverLine ? this.hoverLine.delta : s.delta).toFixed(3)} ppm`,
             `${s.integral}H · ${s.multiplet}${s.labile ? (I ? I.t(' · 活泼氢*') : ' · 活泼氢*') : ''}`,
             this.hoverLine && this.hoverLine.js.length
               ? `J = ${this.hoverLine.js.map((j) => j.toFixed(1)).join(', ')} Hz`
               : tp('无裂分', {}),
             tp('库匹配 {n} 条 · 证据强度 {c} · σ=±{s}', { n: s.ncs, c: (I ? I.t(s.confidence) : s.confidence), s: s.std })];
        tooltip(ctx, W, this._mouse.px, this._mouse.py, lines);
      }
    }
  }

  // ============================ 二维谱 ============================
  class Spec2D {
    /**
     * @param opts { points:[{x,y}], h1, c13, color, mode 'HSQC'|'HMBC'|'COSY', hRange, cRange }
     */
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.opts = opts;
      this.all = (opts.points || []).slice();
      this.view = null;
      this._mouse = null;
      this.hoverPoint = null;
      this.activePoint = null;
      this._bind();
      // 每次重绘后补画选中标记
      const draw0 = this.draw.bind(this);
      this.draw = () => { draw0(); this._markers(); };
    }

    _m() { return { mL: this._mL || 46, mT: this._mT || 60, W: this._plotW || 100, H: this._plotH || 100 }; }
    _h2px(v) { const r = this.ranges, m = this._m(); return m.mL + ((r.h[1] - v) / (r.h[1] - r.h[0])) * m.W; }
    _c2px(v) { const r = this.ranges, m = this._m(); return m.mT + ((v - r.c[0]) / (r.c[1] - r.c[0])) * m.H; }

    /** 屏幕坐标附近最近的交叉峰 */
    nearest(px, py, radius = 12) {
      let best = null, bd = radius * radius;
      for (const p of this.all) {
        const dx = this._h2px(p.x) - px, dy = this._c2px(p.y) - py;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = p; }
      }
      return best;
    }

    /** 外部高亮某个交叉峰（峰表或归属面板联动用） */
    highlight(point) { this.activePoint = point || null; this.draw(); }

    _markers() {
      if (!this.canvas) return;
      const ctx = this.canvas.getContext('2d');
      const ring = (p, color, r) => {
        const x = this._h2px(p.x), y = this._c2px(p.y);
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      };
      if (this.activePoint) ring(this.activePoint, HILITE, 9);
      if (this.hoverPoint) ring(this.hoverPoint, PEAK, 7);
    }

    get ranges() {
      if (this.view) return this.view;
      return {
        h: (this.opts.hRange || [-0.3, 9.5]).slice(),
        c: (this.opts.cRange || [-5, 225]).slice(),
      };
    }

    reset() { this.view = null; this.draw(); }

    _bind() {
      const c = this.canvas;
      c.style.cursor = 'crosshair';
      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        const f = e.deltaY > 0 ? 1.18 : 1 / 1.18;
        const r = this.ranges;
        const rect = c.getBoundingClientRect();
        const fx = Math.min(Math.max((e.clientX - rect.left - this._mL) / this._plotW, 0), 1);
        const fy = Math.min(Math.max((e.clientY - rect.top - this._mT) / this._plotH, 0), 1);
        const hPivot = r.h[1] - fx * (r.h[1] - r.h[0]);
        const cPivot = r.c[1] - fy * (r.c[1] - r.c[0]);
        const nh = (r.h[1] - r.h[0]) * f, nc = (r.c[1] - r.c[0]) * f;
        this.view = {
          h: [hPivot - fx * nh, hPivot + (1 - fx) * nh],
          c: [cPivot - (1 - fy) * nc, cPivot + fy * nc],
        };
        this.draw();
      }, { passive: false });

      let drag = null;
      c.addEventListener('mousedown', (e) => {
        const r = this.ranges;
        drag = { x: e.clientX, y: e.clientY, h0: r.h[0], c0: r.c[0], hw: r.h[1] - r.h[0], cw: r.c[1] - r.c[0] };
      });
      window.addEventListener('mouseup', () => { drag = null; });
      c.addEventListener('mousemove', (e) => {
        const rect = c.getBoundingClientRect();
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        if (drag && (e.buttons & 1)) {
          const dh = ((drag.x - e.clientX) / this._plotW) * drag.hw;
          const dc = ((e.clientY - drag.y) / this._plotH) * drag.cw;
          this.view = { h: [drag.h0 + dh, drag.h0 + dh + drag.hw], c: [drag.c0 + dc, drag.c0 + dc + drag.cw] };
          this.draw();
          return;
        }
        this._mouse = { px, py };
        this.draw();
      });
      c.addEventListener('mouseleave', () => { this._mouse = null; this.draw(); });
      c.addEventListener('dblclick', () => this.reset());

      c.addEventListener('mousemove', (e) => {
        const rect = c.getBoundingClientRect();
        const p = this.nearest(e.clientX - rect.left, e.clientY - rect.top);
        if (p !== this.hoverPoint) {
          this.hoverPoint = p;
          if (this.opts.onHover) this.opts.onHover(p);
          this.draw();
        }
      });
      c.addEventListener('mouseleave', () => {
        if (this.hoverPoint) {
          this.hoverPoint = null;
          if (this.opts.onHover) this.opts.onHover(null);
          this.draw();
        }
      });
      c.addEventListener('click', (e) => {
        const rect = c.getBoundingClientRect();
        const p = this.nearest(e.clientX - rect.left, e.clientY - rect.top);
        if (p) {
          this.activePoint = p;
          if (this.opts.onClick) this.opts.onClick(p);
          this.draw();
        }
      });
    }

    draw() {
      const c = this.canvas;
      const ctx = setup(c);
      const W = c._w, H = c._h;
      const o = this.opts;
      const mL = 64, mR = 48, mT = 108, mB = 46;
      this._mL = mL; this._mT = mT;
      this._plotW = Math.max(W - mL - mR, 10);
      this._plotH = Math.max(H - mT - mB, 10);
      const r = this.ranges;
      const h2px = (v) => mL + ((r.h[1] - v) / (r.h[1] - r.h[0])) * this._plotW;
      const c2px = (v) => mT + ((v - r.c[0]) / (r.c[1] - r.c[0])) * this._plotH;
      const px2h = (p) => r.h[0] + ((p - mL) / this._plotW) * (r.h[1] - r.h[0]);
      const px2c = (p) => r.c[0] + ((p - mT) / this._plotH) * (r.c[1] - r.c[0]);
      const isCosy = this.opts.mode === 'COSY';

      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = AXIS; ctx.lineWidth = 1;
      ctx.strokeRect(mL, mT, this._plotW, this._plotH);

      // ¹H 轴（底）
      const ht = niceTicks(r.h[0], r.h[1], 10);
      ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
      for (const t of ht.ticks) {
        const x = h2px(t);
        if (x < mL - 1 || x > mL + this._plotW + 1) continue;
        ctx.strokeStyle = GRID;
        ctx.beginPath(); ctx.moveTo(x, mT); ctx.lineTo(x, mT + this._plotH); ctx.stroke();
        ctx.fillStyle = INK; ctx.fillText(t.toFixed(ht.decimals), x, mT + this._plotH + 16);
      }
      ctx.fillStyle = INK; ctx.font = '12px sans-serif';
      ctx.fillText('¹H (ppm)', mL + this._plotW / 2, H - 8);

      // C 轴（右侧，参考图样式）
      const ct = niceTicks(r.c[0], r.c[1], 8);
      ctx.textAlign = 'left';
      for (const t of ct.ticks) {
        const y = c2px(t);
        if (y < mT - 1 || y > mT + this._plotH + 1) continue;
        ctx.strokeStyle = GRID;
        ctx.beginPath(); ctx.moveTo(mL, y); ctx.lineTo(mL + this._plotW, y); ctx.stroke();
        ctx.fillStyle = INK; ctx.fillText(String(+t.toFixed(1)), mL + this._plotW + 6, y + 4);
      }
      ctx.save(); ctx.translate(W - 12, mT + this._plotH / 2); ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.font = '12px sans-serif';
      ctx.fillText(isCosy ? '¹H (ppm)' : '¹³C (ppm)', 0, 0);
      ctx.restore();

      // 顶部 ¹H 投影
      const projH = 62, hTop = mT - projH - 6;
      ctx.strokeStyle = AXIS; ctx.lineWidth = 1;
      ctx.strokeRect(mL, hTop, this._plotW, projH);
      if (this.opts.h1 && this.opts.h1.length) {
        const h1v = this.opts.h1.filter((s) => s.delta >= r.h[0] && s.delta <= r.h[1]);
        const maxI = Math.max(...h1v.map((s) => s.integral || 1), 1);
        ctx.strokeStyle = PEAK; ctx.lineWidth = 1.2;
        for (const s of h1v) {
          const x = h2px(s.delta);
          const hh = (projH - 14) * ((s.integral || 1) / maxI);
          ctx.beginPath(); ctx.moveTo(x, hTop + projH); ctx.lineTo(x, hTop + projH - hh - 4); ctx.stroke();
        }
        ctx.fillStyle = '#8a7f70'; ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
        ctx.fillText('¹H', mL + 6, hTop + 13);
      }

      // 左侧 ¹³C 投影（COSY 时两侧同为 ¹H，省略）
      if (!isCosy && this.opts.c13 && this.opts.c13.length) {
        const projW = 56, lLeft = mL - projW - 6;
        ctx.strokeStyle = AXIS; ctx.strokeRect(lLeft, mT, projW, this._plotH);
        const c13v = this.opts.c13.filter((s) => s.delta >= r.c[0] && s.delta <= r.c[1]);
        ctx.strokeStyle = PEAK; ctx.lineWidth = 1.2;
        for (const s of c13v) {
          const y = c2px(s.delta);
          ctx.beginPath(); ctx.moveTo(lLeft, y); ctx.lineTo(lLeft + projW - 4, y); ctx.stroke();
        }
        ctx.fillStyle = '#8a7f70'; ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
        ctx.fillText('¹³C', lLeft + 4, mT + 13);
      }

      // 相关峰：椭圆双圈
      const color = this.opts.color || PEAK;
      for (const p of this.all) {
        if (p.x < r.h[0] || p.x > r.h[1] || p.y < r.c[0] || p.y > r.c[1]) continue;
        const x = h2px(p.x), y = c2px(p.y);
        const rw = Math.min(11, this._plotW * 0.02), rh = Math.min(6.5, this._plotH * 0.015);
        ctx.strokeStyle = color; ctx.fillStyle = 'rgba(176,48,48,0.20)'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(x, y, rw * 0.45, rh * 0.45, 0, 0, Math.PI * 2); ctx.stroke();
      }

      // ---------- 图头：分子式 / 二维实验条件 ----------
      ctx.textAlign = 'left';
      let hy = 15;
      if (o.formula) {
        ctx.font = 'bold 14px sans-serif'; ctx.fillStyle = INK;
        ctx.fillText(o.formula, mL, hy); hy += 17;
      }
      const cond = [];
      if (o.frequency) cond.push(`${o.frequency} MHz`);
      if (o.solvent) cond.push(o.solvent);
      ctx.font = '12px sans-serif'; ctx.fillStyle = '#5a5a5a';
      ctx.fillText(`${o.mode || '2D'}${cond.length ? ` (${cond.join(', ')})` : ''}`, mL, hy);
      ctx.fillStyle = MUTED; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(window.I18N ? window.I18N.tp('相关峰 {n} 个', { n: this.all.length }) : `相关峰 ${this.all.length} 个`, W - mR, 15);

      // 悬停十字线 + 实时读数
      const m = this._mouse;
      if (m && m.px > mL && m.px < mL + this._plotW && m.py > mT && m.py < mT + this._plotH) {
        ctx.strokeStyle = HILITE; ctx.setLineDash([3, 3]); ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(m.px, mT); ctx.lineTo(m.px, mT + this._plotH); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(mL, m.py); ctx.lineTo(mL + this._plotW, m.py); ctx.stroke();
        ctx.setLineDash([]);
        const hv = px2h(m.px), cv = px2c(m.py);
        const txt = isCosy ? `δH ${hv.toFixed(2)} / ${cv.toFixed(2)} ppm`
          : `δH ${hv.toFixed(2)} | δC ${cv.toFixed(1)} ppm`;
        ctx.font = '11px sans-serif';
        const tw = ctx.measureText(txt).width + 14;
        const bx = Math.min(m.px + 10, mL + this._plotW - tw - 4), by = Math.max(m.py - 26, mT + 4);
        ctx.fillStyle = 'rgba(255,255,255,0.96)'; ctx.strokeStyle = '#bbb'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(bx, by, tw, 20, 4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(txt, bx + 7, by + 14);
      }
    }
  }

  return { Spec1D, Spec2D };
})();
