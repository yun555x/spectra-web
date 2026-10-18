/* Spectra-Web 专业谱图渲染引擎
 * 参考格式：UOCHB NMR Challenge 风格 —— 白底红峰、竖排化学位移标注、
 * 积分数字、二维谱带 ¹H/¹³C 一维投影与右侧 C 轴刻度。
 * 交互：滚轮缩放 · 拖拽平移 · 双击复位 · 悬停数值提示 · 与峰列表双向联动。
 *
 * 依赖：调用前请设置 canvas._cssW / canvas._cssH（CSS 像素尺寸），
 *      引擎据此处理 HiDPI。
 */
'use strict';

const SV = (() => {
  const INK = '#333';
  const PEAK = '#b03030';
  const PEAK_DIM = 'rgba(176,48,48,0.35)';
  const GRID = '#e6e1d8';
  const AXIS = '#666';
  const HILITE = '#1f6fb2';
  const INTEGRAL = '#2c6e49';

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

    /** 定位并聚焦到某个信号（峰表点击） */
    focusOn(delta) {
      const target = this.opts.isCarbon ? 30 : 1.2;
      this.activePeak = this.all.find((s) => Math.abs(s.delta - delta) < 1e-6) || null;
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
        const found = this.all.find((s) => Math.abs(s.delta - ppm) < tol) || null;
        const changed = found !== this.hoverPeak;
        this.hoverPeak = found;
        this._mouse = { px, py };
        if (changed && this.opts.onHover) this.opts.onHover(found);
        this.draw();
      });
      c.addEventListener('mouseleave', () => {
        this.hoverPeak = null; this._mouse = null;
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
      const mL = 46, mR = 18, mT = this.opts.isCarbon ? 46 : 62, mB = 40;
      this._mL = mL; this._plotW = Math.max(W - mL - mR, 10);
      const [lo, hi] = this.xRange;
      const x2px = (ppm) => mL + ((hi - ppm) / (hi - lo)) * this._plotW;
      const plotH = H - mT - mB;
      const baseY = mT + plotH;

      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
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
      ctx.fillText(this.opts.isCarbon ? 'δC (ppm)' : 'δH (ppm)', mL + this._plotW / 2, H - 8);
      if (this.opts.title) {
        ctx.textAlign = 'left'; ctx.font = 'bold 12px sans-serif';
        ctx.fillText(this.opts.title, mL, 16);
        ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
      }

      if (!this.all.length) {
        ctx.fillStyle = INK; ctx.fillText('无信号', W / 2, mT + plotH / 2);
        return;
      }

      const inView = this.all.filter((s) => s.delta >= lo && s.delta <= hi);

      if (this.opts.isCarbon) {
        // ---------- ¹³C 棒状谱 ----------
        const stickTop = mT + 30;
        ctx.strokeStyle = PEAK; ctx.lineWidth = 1.8;
        for (const s of inView) {
          const x = x2px(s.delta);
          ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x, stickTop); ctx.stroke();
        }
        // δ 标注分三层错峰（tier 0/1/2），碳类型标在 δ 下方
        ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
        const sorted = [...inView].sort((a, b) => a.delta - b.delta);
        let lastX = -Infinity, lastTier = 0;
        for (const s of sorted) {
          const x = x2px(s.delta);
          let tier = 0;
          if (x - lastX < 30) tier = (lastTier + 1) % 3;
          lastX = x; lastTier = tier;
          const y = stickTop - 6 - tier * 22;
          ctx.fillStyle = PEAK; ctx.fillText(s.delta.toFixed(1), x, y);
          if (s.cType) {
            ctx.fillStyle = '#8a7f70'; ctx.font = '10px sans-serif';
            ctx.fillText(s.cType, x, y + 11);
            ctx.font = '11px sans-serif';
          }
          ctx.strokeStyle = PEAK_DIM; ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(x, y + (s.cType ? 14 : 3)); ctx.lineTo(x, stickTop - 2); ctx.stroke();
        }
      } else {
        // ---------- ¹H 洛伦兹峰形 ----------
        const lw = Math.max((hi - lo) / 900, 0.004);
        const N = 1400;
        const curve = new Float64Array(N);
        for (const s of inView) {
          const amp = (s.integral || 1) * 100;
          for (let k = 0; k < N; k++) {
            const ppm = lo + (k / (N - 1)) * (hi - lo);
            curve[k] += amp * lw * lw / ((ppm - s.delta) ** 2 + lw * lw);
          }
        }
        const cmax = Math.max(...curve, 1);
        const specH = plotH - 30;
        ctx.strokeStyle = PEAK; ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < N; k++) {
          const ppm = lo + (k / (N - 1)) * (hi - lo);
          const y = baseY - (curve[k] / cmax) * specH;
          k === 0 ? ctx.moveTo(x2px(ppm), y) : ctx.lineTo(x2px(ppm), y);
        }
        ctx.stroke();
        // δ 标注分三层错峰，置于谱图顶部
        ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
        const sorted = [...inView].sort((a, b) => a.delta - b.delta);
        let lastX = -Infinity, lastTier = 0;
        for (const s of sorted) {
          const x = x2px(s.delta);
          let tier = 0;
          if (x - lastX < 32) tier = (lastTier + 1) % 3;
          lastX = x; lastTier = tier;
          const y = mT + 30 + tier * 14;
          ctx.fillStyle = PEAK;
          ctx.fillText(s.delta.toFixed(2) + (s.labile ? '*' : ''), x, y);
          ctx.strokeStyle = PEAK_DIM; ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 10); ctx.stroke();
        }
        // 积分数字标于基线下方
        ctx.fillStyle = INTEGRAL; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
        for (const s of inView) {
          if (s.integral > 0) ctx.fillText(String(s.integral), x2px(s.delta), baseY + 18);
        }
      }

      // 联动高亮竖线
      const mark = this.hoverPeak || this.activePeak;
      if (mark) {
        const x = x2px(mark.delta);
        ctx.strokeStyle = HILITE; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x, mT); ctx.lineTo(x, baseY); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = HILITE;
        ctx.beginPath(); ctx.arc(x, baseY, 3, 0, Math.PI * 2); ctx.fill();
      }

      if (this._mouse && this.hoverPeak) {
        const s = this.hoverPeak;
        const lines = this.opts.isCarbon
          ? [`δC ${s.delta.toFixed(1)} ppm`,
             `${s.cType || ''} · 库匹配 ${s.ncs} 条 · 置信度 ${s.confidence}`,
             `σ=±${s.std} · HOSE ${s.level} 层`]
          : [`δH ${s.delta.toFixed(2)} ppm`,
             `${s.integral}H · ${s.multiplet}${s.labile ? ' · 活泼氢*' : ''}`,
             `库匹配 ${s.ncs} 条 · 置信度 ${s.confidence} · σ=±${s.std}`];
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
      this._bind();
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
    }

    draw() {
      const c = this.canvas;
      const ctx = setup(c);
      const W = c._w, H = c._h;
      const mL = 64, mR = 48, mT = 100, mB = 46;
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

      // 计数
      ctx.fillStyle = INK; ctx.font = '12px sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(`${this.opts.mode || ''} 相关峰：${this.all.length}`, mL + 4, 16);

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
