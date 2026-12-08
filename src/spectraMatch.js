// Spectrum -> structure: compare an observed peak list against the compound library
//
// Flow: observed peaks (δ + integral) -> HOSE prediction for every library compound ->
//       peak-envelope clustering -> one-to-one optimal matching and scoring -> top-N
//       candidates with an evidence-strength reading
//
// Why peak-envelope clustering: HOSE prediction splits aromatic hydrogens with slightly
//   different environments into separate peaks (toluene gives three groups at 7.35, 7.14 and
//   7.06), whereas a measured spectrum usually shows one unresolved envelope. Without
//   clustering, compounds with dense predicted peaks collect spurious matches.
//   而虚高得分。故对预测谱先按 CLUSTER 阈值合并成包络（积分相加、位移取加权平均）。
//
// 打分说明（可追溯）：
//   1) 预测谱聚类成包络 ；2) 观测峰与包络做一对一贪心匹配（按 |Δδ| 升序取，双方均不可复用）
//   3) 未匹配上的观测峰罚 1.5·tol（说明有峰解释不了）；未匹配上的预测包络罚 0.8·tol（重叠/活泼氢常见，罚轻）
//   4) 每对积分差按 0.05/个附加小罚（上限 0.3）
//   5) score = 100 · max(0, 1 − 平均代价 / (2·tol))    →  0~100，越高越像
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import OCL from 'openchemlib';
import { LIBRARY } from './library.js';
import { predictNMR } from './nmr.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = join(__dirname, '..', 'data', 'library-cache.json');

/** 位移容差：超出此偏差视为不匹配 */
const TOL = { h1: 0.50, c13: 3.0 };
/** 预测峰包络合并阈值 */
const CLUSTER = { h1: 0.25, c13: 1.5 };
/** 未匹配惩罚系数（相对 tol） */
const PENALTY = { missObs: 1.5, missPred: 0.8 };

let cache = null;       // { version, builtAt, items: [{ name, cn, smiles, formula, h1:[{delta,integral}], c13:[{delta}] }] }
let building = null;    // 构建中的 Promise，避免并发重复计算

/** 对库中每个化合物预计算 ¹H / ¹³C 预测谱（结果缓存到 data/library-cache.json） */
export async function buildLibraryCache(force = false) {
  if (cache && !force) return cache;
  if (building && !force) return building;

  if (!force && existsSync(CACHE_FILE)) {
    try {
      cache = JSON.parse(readFileSync(CACHE_FILE, 'utf8'));
      if (cache && cache.items && cache.items.length) return cache;
    } catch { /* 缓存损坏时重建 */ }
  }

  building = (async () => {
    const items = [];
    for (const entry of LIBRARY) {
      try {
        const r = await predictNMR(entry.smiles, { shiftsOnly: true });
        items.push({
          name: entry.name,
          cn: entry.cn,
          smiles: entry.smiles,
          formula: r.formula,
          h1: r.h1.map((s) => ({ delta: s.delta, integral: s.integral, multiplet: s.multiplet, labile: s.labile })),
          c13: r.c13.map((s) => ({ delta: s.delta, cType: s.cType })),
        });
      } catch (e) {
        console.warn(`[library] 跳过 ${entry.name}: ${e.message}`);
      }
    }
    cache = { version: 1, builtAt: new Date().toISOString(), count: items.length, items };
    try {
      writeFileSync(CACHE_FILE, JSON.stringify(cache));
    } catch (e) {
      console.warn('[library] 缓存写入失败（不影响本次匹配）:', e.message);
    }
    building = null;
    return cache;
  })();

  return building;
}

/**
 * 把预测谱中相距过近的峰合并为一个「包络」：
 * 积分相加、位移取积分加权平均。解决 HOSE 对芳香氢的过度拆分问题。
 */
function clusterPeaks(peaks, threshold) {
  if (!peaks.length) return [];
  const sorted = [...peaks].sort((a, b) => a.delta - b.delta);
  const out = [];
  let cur = { delta: sorted[0].delta, integral: sorted[0].integral ?? 1, members: [sorted[0].delta] };
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i];
    if (p.delta - sorted[i - 1].delta <= threshold) {
      const w = cur.integral + (p.integral ?? 1);
      cur.delta = +((cur.delta * cur.integral + p.delta * (p.integral ?? 1)) / w).toFixed(2);
      cur.integral = w;
      cur.members.push(p.delta);
    } else {
      out.push(cur);
      cur = { delta: p.delta, integral: p.integral ?? 1, members: [p.delta] };
    }
  }
  out.push(cur);
  return out.map((e) => ({ ...e, delta: +e.delta.toFixed(2) }));
}

/**
 * 一对一贪心匹配：观测峰与预测包络按 |Δδ| 升序配对，双方均不可复用。
 * @returns { cost, pairs:[{o,p,dev,integralDiff}], unmatchedObs:[], unmatchedPred:[] }
 */
function assign1to1(obs, pred, tol) {
  const cand = [];
  for (let i = 0; i < obs.length; i++) {
    for (let j = 0; j < pred.length; j++) {
      const dev = Math.abs(obs[i].delta - pred[j].delta);
      if (dev <= tol * 3) cand.push({ i, j, dev });
    }
  }
  cand.sort((a, b) => a.dev - b.dev);
  const usedO = new Set(), usedP = new Set();
  const pairs = [];
  for (const c of cand) {
    if (usedO.has(c.i) || usedP.has(c.j)) continue;
    usedO.add(c.i); usedP.add(c.j);
    const o = obs[c.i], p = pred[c.j];
    const integralDiff = (o.integral != null && p.integral != null) ? Math.abs(o.integral - p.integral) : 0;
    pairs.push({ o, p, dev: +c.dev.toFixed(3), integralDiff });
  }
  return {
    pairs,
    unmatchedObs: obs.filter((_, i) => !usedO.has(i)),
    unmatchedPred: pred.filter((_, j) => !usedP.has(j)),
  };
}

/** 打分：观测峰 vs 预测谱（先聚类成包络），返回 0~100 */
function compareSpectra(obs, pred, nucleus) {
  if (!obs.length || !pred.length) return { score: 0, detail: [] };
  const tol = TOL[nucleus];
  const envelopes = clusterPeaks(pred, CLUSTER[nucleus]);
  const { pairs, unmatchedObs, unmatchedPred } = assign1to1(obs, envelopes, tol);

  let cost = 0;
  for (const pr of pairs) cost += pr.dev + Math.min(pr.integralDiff * 0.05, 0.3);
  cost += unmatchedObs.length * PENALTY.missObs * tol;
  cost += unmatchedPred.length * PENALTY.missPred * tol;

  const avg = cost / Math.max(obs.length, 1);
  const score = +Math.max(0, 100 * (1 - avg / (2 * tol))).toFixed(1);

  const detail = obs.map((o) => {
    const m = pairs.find((pr) => pr.o === o);
    return {
      observed: o.delta,
      integral: o.integral ?? null,
      predicted: m ? +m.p.delta.toFixed(2) : null,
      deviation: m ? +m.dev.toFixed(2) : null,
      matched: !!m && m.dev <= tol,
    };
  });
  return { score, detail, envelopes, unmatchedObs: unmatchedObs.length, unmatchedPred: unmatchedPred.length };
}

function scorePair(obs, pred, nucleus) {
  return compareSpectra(obs, pred, nucleus).score;
}

/** 解析分子式字符串（C9H8O4）为元素计数表 */
export function parseFormula(f) {
  if (!f) return null;
  const out = {};
  for (const m of String(f).replace(/\s/g, '').matchAll(/([A-Z][a-z]?)(\d*)/g)) {
    const el = m[1];
    if (!el) continue;
    out[el] = (out[el] || 0) + (m[2] ? +m[2] : 1);
  }
  return Object.keys(out).length ? out : null;
}

/** 分子式差异：exact 完全一致；dist 为各元素计数差绝对值之和 */
function formulaDistance(queryFormula, libFormula) {
  const a = parseFormula(queryFormula);
  const b = parseFormula(libFormula);
  if (!a || !b) return null;
  let dist = 0;
  for (const el of new Set([...Object.keys(a), ...Object.keys(b)])) {
    dist += Math.abs((a[el] || 0) - (b[el] || 0));
  }
  return { exact: dist === 0, dist, query: a, lib: b };
}

/**
 * 用观测峰列表在库中检索最可能的化合物
 * @param {Array} h1Peaks   [{ delta, integral }]
 * @param {Array} c13Peaks  [{ delta }] 可为空
 * @param {number} topN
 * @param {string} [queryFormula] 可选分子式（如 C9H8O4），提供后作为强校验条件
 */
export async function matchSpectrum(h1Peaks = [], c13Peaks = [], topN = 8, queryFormula = '') {
  const lib = await buildLibraryCache();
  const obs1 = (h1Peaks || []).filter((p) => typeof p.delta === 'number' && isFinite(p.delta));
  const obsC = (c13Peaks || []).filter((p) => typeof p.delta === 'number' && isFinite(p.delta));
  if (!obs1.length && !obsC.length) throw new Error('至少需要 1 个观测峰');

  const scored = lib.items.map((it) => {
    const r1 = obs1.length ? compareSpectra(obs1, it.h1, 'h1') : null;
    const rC = obsC.length ? compareSpectra(obsC, it.c13, 'c13') : null;
    const s1 = r1 ? r1.score : null;
    const sC = rC ? rC.score : null;
    // 综合分：仅 ¹H 时以 ¹H 为准；两者都有时 ¹H 权重 0.6 / ¹³C 0.4
    let combined = s1 !== null && sC !== null
      ? +(s1 * 0.6 + sC * 0.4).toFixed(1)
      : (s1 !== null ? s1 : sC);
    // 分子式校验（用户可选提供）：完全一致 +12 分，不一致按元素差扣分，最多 −25
    const fd = queryFormula ? formulaDistance(queryFormula, it.formula) : null;
    let formulaBonus = 0;
    if (fd) {
      if (fd.exact) formulaBonus = 12;
      else formulaBonus = -Math.min(25, fd.dist * 4);
      combined = +Math.max(0, Math.min(100, combined + formulaBonus)).toFixed(1);
    }
    return { ...it, score: combined, score1H: s1, score13C: sC, r1, rC, fd, formulaBonus };
  }).sort((a, b) => b.score - a.score);

  const top = scored.slice(0, topN).map((it) => ({
    name: it.name,
    cn: it.cn,
    smiles: it.smiles,
    formula: it.formula,
    score: it.score,
    score1H: it.score1H,
    score13C: it.score13C,
    predictedH1: it.h1,                                  // 原始预测（未聚类）
    predictedC13: it.c13,
    envelopes: it.r1 ? it.r1.envelopes : [],             // 聚类后的包络（打分实际使用的对象）
    peakMatch: it.r1 ? it.r1.detail : [],                // 逐峰匹配明细，供核对
    unmatchedObserved: it.r1 ? it.r1.unmatchedObs : 0,
    unmatchedPredicted: it.r1 ? it.r1.unmatchedPred : 0,
    formulaMatch: it.fd ? it.fd.exact : null,
    formulaDiff: it.fd ? it.fd.dist : null,
    formulaBonus: it.formulaBonus || 0,
  }));

  const vd = interpretVerdict(top, lib.count);
  return {
    query: { h1: obs1, c13: obsC, formula: queryFormula || null },
    librarySize: lib.count,
    builtAt: lib.builtAt,
    tolerance: TOL,
    clusterThreshold: CLUSTER,
    verdict: vd.zh,
    verdictEn: vd.en,
    candidates: top,
  };
}

/** 结果可信度解释（中英双语，避免用户把低分结果当定论） */
function interpretVerdict(top, libSize) {
  if (!top.length) return { zh: '无候选', en: 'No candidates' };
  const best = top[0].score;
  const gap = top.length > 1 ? +(best - top[1].score).toFixed(1) : 99;
  const caveatZh = `本模块只在内置 ${libSize} 个常见化合物中检索，若真实结构不在库内，排名第一的也必然是错的。`;
  const caveatEn = `This module searches only among the ${libSize} compounds of the built-in library; `
    + 'if the true structure is not among them, the top-ranked hit is necessarily wrong.';
  if (best >= 85 && gap >= 5) {
    return {
      zh: `高可信：首选 ${best} 分，领先第二名 ${gap} 分，可直接采用。${caveatZh}`,
      en: `High confidence: the top hit scores ${best}, ${gap} points ahead of the runner-up and can be used directly. ${caveatEn}`,
    };
  }
  if (best >= 60) {
    return {
      zh: `中等可信：首选 ${best} 分，与第二名差距 ${gap} 分 —— HOSE 预测在芳香区本身有 0.2~0.4 ppm 误差，建议补填分子式后重查。${caveatZh}`,
      en: `Medium confidence: the top hit scores ${best}, ${gap} points ahead of the runner-up — HOSE prediction itself carries 0.2–0.4 ppm error in the aromatic region, so add the molecular formula and re-check. ${caveatEn}`,
    };
  }
  if (best >= 40) {
    return {
      zh: `弱匹配：库中最接近的化合物仅 ${best} 分，真实结构很可能不在库内 —— 请补充峰位、核对峰数，或改用结构截图识别。${caveatZh}`,
      en: `Weak match: the closest library compound scores only ${best}; the true structure is probably absent — add peaks, check the peak count, or use structure-image recognition. ${caveatEn}`,
    };
  }
  return {
    zh: `基本不匹配（首选 ${best} 分）：库内无相似化合物，建议改用结构截图识别或手工输入 SMILES。${caveatZh}`,
    en: `Essentially no match (top hit ${best}): no similar compound in the library — use structure-image recognition or enter SMILES manually. ${caveatEn}`,
  };
}

/** 从 SMILES 取分子式（前端展示用） */
export function formulaOf(smiles) {
  try {
    return OCL.Molecule.fromSmiles(smiles).getMolecularFormula().formula;
  } catch {
    return '';
  }
}

export const LIBRARY_SIZE = LIBRARY.length;
