// NMR prediction core: SMILES -> 1H/13C shifts plus HSQC/HMBC/COSY cross-peaks
// Method: HOSE code lookup (nmr-predictor + NMRShiftDB2); 2D correlations come from the
// molecular connection table, not from a table lookup
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import OCL from 'openchemlib';
import predictor from 'nmr-predictor';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');

/** 优先读取 .gz 压缩库（体积约为原始 JSON 的 1/4），否则回退到明文 JSON */
function loadDb(name) {
  const gzPath = join(dataDir, `${name}.json.gz`);
  if (existsSync(gzPath)) return JSON.parse(gunzipSync(readFileSync(gzPath)).toString('utf8'));
  return JSON.parse(readFileSync(join(dataDir, `${name}.json`), 'utf8'));
}

const DB_META = {
  proton: { name: 'NMRShiftDB2 (¹H)', file: 'nmrshiftdb2-1h', hoseEntries: 0, spectra: 0, byLevel: {} },
  carbon: { name: 'NMRShiftDB2 (¹³C)', file: 'nmrshiftdb2-13c', hoseEntries: 0, spectra: 0, byLevel: {} },
};

/** 统计数据库规模：按 HOSE 层级归档，值为 { mean, std, ncs, min, max } */
function summarizeDb(db, meta) {
  let entries = 0, spectra = 0;
  for (const level of Object.keys(db)) {
    const bucket = db[level] || {};
    const n = Object.keys(bucket).length;
    entries += n;
    let s = 0;
    for (const k of Object.keys(bucket)) s += bucket[k].ncs || 0;
    spectra += s;
    meta.byLevel[level] = { hoseCodes: n, spectra: s };
  }
  meta.hoseEntries = entries;
  meta.spectra = spectra;
}

const protonDb = loadDb('nmrshiftdb2-1h');
const carbonDb = loadDb('nmrshiftdb2-13c');
predictor.setDb(protonDb, 'proton', 'proton');
predictor.setDb(carbonDb, 'carbon', 'carbon');
summarizeDb(protonDb, DB_META.proton);
summarizeDb(carbonDb, DB_META.carbon);

const MULTIPLET_NAMES = ['s', 'd', 't', 'q', 'quint', 'sext', 'sept'];

/** 二项式系数（Pascal 三角形第 n 行第 k 项） */
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return c;
}

/**
 * 估算 ¹H–¹H 耦合：³J（H–C–C–H）与 ⁴J（H–C–C–C–H），按耦合对象分组。
 * J 值是教学用的经验缺省：芳香邻位 8.0 Hz、脂肪邻位 7.5 Hz、芳香间位 2.0 Hz、
 * 脂肪 ⁴J 0.6 Hz（低于 1 Hz 的耦合不画）。界面允许逐条修改。
 */
function protonCouplings(groups, adj, isH, heavyParent, molFull) {
  const groupOfAtom = new Map();
  groups.forEach((g, gi) => (g.atomIDs || []).forEach((a) => groupOfAtom.set(a, gi)));
  const isAr = (i) => (typeof molFull.isAromaticAtom === 'function' ? molFull.isAromaticAtom(i) : false);

  return groups.map((g, gi) => {
    const found = new Map();
    const seen = new Set();
    for (const h of g.atomIDs || []) {
      const c = heavyParent(h);
      if (c === undefined) continue;
      for (const x of adj[c]) {
        if (isH(x) || x === h) continue;
        for (const hx of adj[x]) {              // ³J
          if (!isH(hx) || seen.has(hx)) continue;
          const gj = groupOfAtom.get(hx);
          if (gj === undefined || gj === gi) continue;
          seen.add(hx);
          const e = found.get(gj) || { n: 0, kind: '3J', J: 0 };
          e.n += 1;
          e.J = isAr(c) && isAr(x) ? 8.0 : 7.5;
          found.set(gj, e);
        }
        for (const y of adj[x]) {               // ⁴J
          if (isH(y) || y === c) continue;
          for (const hy of adj[y]) {
            if (!isH(hy) || seen.has(hy)) continue;
            const gj = groupOfAtom.get(hy);
            if (gj === undefined || gj === gi) continue;
            seen.add(hy);
            const e = found.get(gj) || { n: 0, kind: '4J', J: 0 };
            e.n += 1;
            e.J = isAr(c) && isAr(y) ? 2.0 : 0.6;
            found.set(gj, e);
          }
        }
      }
    }
    return [...found.entries()]
      .filter(([, e]) => e.J >= 1.0)
      .map(([partner, e]) => ({ partner, n: e.n, J: e.J, kind: e.kind }))
      .sort((a, b) => b.J - a.J);
  });
}

/** 由耦合表生成一阶裂分标注：dd、dt、td、ddd…；J 相同且 n 相同的两组并成更高阶多重峰 */
function multipletLabel(couplings) {
  if (!couplings || !couplings.length) return 's';
  const merged = [];
  for (const c of couplings) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.J - c.J) < 0.05 && last.n === c.n) last.n += c.n;
    else merged.push({ n: c.n, J: c.J });
  }
  if (merged.length > 3) return 'm';
  return merged.map((c) => (c.n < MULTIPLET_NAMES.length ? MULTIPLET_NAMES[c.n] : 'm')).join('');
}

/**
 * 置信度判据（三档）：
 *   高 —— HOSE 层级 ≥4（匹配到 4 层及以上球壳环境）且实验记录 ≥10 条
 *   中 —— HOSE 层级 ≥3 且实验记录 ≥3 条
 *   低 —— 其余（环境罕见 / 样本稀少），需结合文献人工核对
 */
function confidence(level, ncs) {
  if (level >= 4 && ncs >= 10) return '高';
  if (level >= 3 && ncs >= 3) return '中';
  return '低';
}

/** 生成一条信号的可追溯「匹配依据」说明 */
function evidenceOf(g, nucleus) {
  const unit = 'ppm';
  return {
    method: 'HOSE 码最近邻检索',
    db: DB_META[nucleus].name,
    hoseLevel: g.level,          // 匹配上的球壳层数，越大说明化学环境越相似
    ncs: g.ncs,                  // 命中的实验记录条数
    std: +(g.std || 0).toFixed(2),
    observedRange: [g.min, g.max].every((v) => typeof v === 'number')
      ? [+g.min.toFixed(2), +g.max.toFixed(2)] : null,
    diaID: g.diaIDs?.[0] || null, // 立体化学感知的原子环境唯一标识，可用于回查数据库
    text: `HOSE ${g.level} 层匹配 · 命中 ${g.ncs} 条实验记录 · σ=${(g.std || 0).toFixed(2)} ${unit}`
      + ([g.min, g.max].every((v) => typeof v === 'number')
        ? ` · 实测分布 ${g.min.toFixed(2)}–${g.max.toFixed(2)} ${unit}` : ''),
  };
}

/** 构建邻接表（含显式氢） */
function buildAdjacency(mol) {
  const n = mol.getAllAtoms();
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < mol.getConnAtoms(i); j++) {
      const k = mol.getConnAtom(i, j);
      if (!adj[i].includes(k)) adj[i].push(k);
      if (!adj[k].includes(i)) adj[k].push(i);
    }
  }
  return adj;
}

/** BFS 最短路径（键数） */
function bfsDistances(adj, src, maxDepth) {
  const dist = new Array(adj.length).fill(-1);
  dist[src] = 0;
  const queue = [src];
  while (queue.length) {
    const u = queue.shift();
    if (dist[u] >= maxDepth) continue;
    for (const v of adj[u]) {
      if (dist[v] === -1) {
        dist[v] = dist[u] + 1;
        queue.push(v);
      }
    }
  }
  return dist;
}

/**
 * 完整预测流程
 * @param {string} smiles
 * @param {object} [opts] { shiftsOnly: true 时跳过二维相关推导（库批量匹配用，快很多） }
 * @returns {Promise<object>} { h1, c13, hsqc, hmbc, cosy, formula }
 */
export async function predictNMR(smiles, opts = {}) {
  let mol;
  try {
    mol = OCL.Molecule.fromSmiles(smiles);
  } catch {
    throw new Error('SMILES 无法解析，请检查输入');
  }
  if (mol.getAllAtoms() === 0) throw new Error('分子为空');
  if (mol.getAllAtoms() > 150) throw new Error('原子数过多（>150），超出预测范围');

  const formula = mol.getMolecularFormula().formula;
  const molfile = mol.toMolfile();

  // 显式加氢 + 重新解析，保证连接表与 predictor 的原子索引一致
  const molH = OCL.Molecule.fromSmiles(smiles);
  molH.addImplicitHydrogens();
  const molFull = OCL.Molecule.fromMolfile(molH.toMolfile());
  const nAtoms = molFull.getAllAtoms();
  const adj = buildAdjacency(molFull);
  const isH = (i) => molFull.getAtomicNo(i) === 1;
  const heavyParent = (h) => adj[h].find((n) => !isH(n));

  // ---- 1H / 13C 预测 ----
  const [protonRaw, carbonRaw] = await Promise.all([
    predictor.proton(molfile, { frequency: 400, ignoreLabile: false }),
    predictor.carbon(molfile, {}),
  ]);

  // 按 diaID 合并等效核（丢弃查库失败 delta 为空的条目，如活泼氢）
  function groupByDiaID(raw) {
    const map = new Map();
    for (const s of raw) {
      if (typeof s.delta !== 'number' || Number.isNaN(s.delta)) continue;
      const key = s.diaIDs[0];
      if (!map.has(key)) {
        map.set(key, { ...s, atomIDs: [] });
      }
      map.get(key).atomIDs.push(...s.atomIDs);
    }
    return [...map.values()];
  }

  const h1Groups = groupByDiaID(protonRaw).map((g) => {
    const rep = g.atomIDs[0];
    const parent = heavyParent(rep);
    // 多重度：邻位重原子上的氢总数 n -> n+1
    let multiplet = 's';
    if (parent !== undefined) {
      const pNo = molFull.getAtomicNo(parent);
      if (pNo === 8 || pNo === 7) {
        multiplet = 's(br)';
      } else {
        let n = 0;
        for (const nb of adj[parent]) {
          if (isH(nb)) continue;
          for (const x of adj[nb]) if (isH(x)) n++;
        }
        multiplet = n <= 0 ? 's' : n < MULTIPLET_NAMES.length ? MULTIPLET_NAMES[n] : 'm';
      }
    }
    return {
      delta: +g.delta.toFixed(2),
      integral: g.atomIDs.length,
      atomIDs: g.atomIDs,
      parentAtom: parent,
      labile: parent !== undefined && [7, 8, 16].includes(molFull.getAtomicNo(parent)),
      multiplet,
      // ↓ 溯源字段
      level: g.level,
      ncs: g.ncs,
      std: +(g.std || 0).toFixed(2),
      observedRange: [g.min, g.max].every((v) => typeof v === 'number')
        ? [+g.min.toFixed(2), +g.max.toFixed(2)] : null,
      diaID: g.diaIDs?.[0] || null,
      evidence: evidenceOf(g, 'proton'),
      confidence: confidence(g.level, g.ncs),
    };
  }).sort((a, b) => b.delta - a.delta);

  // ¹H–¹H 耦合：按拓扑估算 J，并据此改写多重度标注（dd / dt / td …）
  const h1Couplings = protonCouplings(h1Groups, adj, isH, heavyParent, molFull);
  h1Groups.forEach((g, i) => {
    const cs = h1Couplings[i] || [];
    g.couplings = cs.map((c) => ({
      J: c.J, n: c.n, kind: c.kind, partnerDelta: h1Groups[c.partner] ? h1Groups[c.partner].delta : null,
    }));
    if (!g.labile) g.multiplet = multipletLabel(cs);
  });

  const c13Groups = groupByDiaID(carbonRaw).map((g) => {
    // 碳类型：按连接的氢数区分（用于 APT 式显示与归属）
    let cType = 'C';
    if (g.atomIDs.length && g.atomIDs[0] < nAtoms && molFull.getAtomicNo(g.atomIDs[0]) === 6) {
      const c0 = g.atomIDs[0];
      const nbH = adj[c0].filter((n) => isH(n)).length;
      cType = nbH === 0 ? 'C' : nbH === 1 ? 'CH' : nbH === 2 ? 'CH2' : nbH === 3 ? 'CH3' : 'C';
    }
    return {
      delta: +g.delta.toFixed(1),
      atomIDs: g.atomIDs,
      cType,
      // ↓ 溯源字段
      level: g.level,
      ncs: g.ncs,
      std: +(g.std || 0).toFixed(1),
      observedRange: [g.min, g.max].every((v) => typeof v === 'number')
        ? [+g.min.toFixed(1), +g.max.toFixed(1)] : null,
      diaID: g.diaIDs?.[0] || null,
      evidence: evidenceOf(g, 'carbon'),
      confidence: confidence(g.level, g.ncs),
    };
  }).sort((a, b) => b.delta - a.delta);

  // 原子索引 -> 化学位移映射
  const hDelta = new Map();
  for (const g of h1Groups) for (const a of g.atomIDs) hDelta.set(a, g.delta);
  const cDelta = new Map();
  for (const g of c13Groups) for (const a of g.atomIDs) cDelta.set(a, g.delta);

  // 轻量模式：库批量匹配只需位移表，跳过二维相关推导
  if (opts.shiftsOnly) {
    return {
      smiles, formula, atomCount: nAtoms,
      h1: h1Groups, c13: c13Groups, hsqc: [], hmbc: [], cosy: [],
      meta: { shiftsOnly: true },
    };
  }

  // ---- HSQC：一键 C-H 相关 ----
  const hsqc = [];
  for (let c = 0; c < nAtoms; c++) {
    if (molFull.getAtomicNo(c) !== 6 || !cDelta.has(c)) continue;
    const hs = adj[c].filter((n) => isH(n) && hDelta.has(n));
    if (hs.length) hsqc.push({ x: hDelta.get(hs[0]), y: cDelta.get(c), carbon: c, nbH: hs.length });
  }

  // ---- HMBC：2~3 键 C···H 远程相关 ----
  const hmbc = [];
  for (let c = 0; c < nAtoms; c++) {
    if (molFull.getAtomicNo(c) !== 6 || !cDelta.has(c)) continue;
    const dist = bfsDistances(adj, c, 3);
    const seen = new Set();
    for (let h = 0; h < nAtoms; h++) {
      if (!isH(h) || !hDelta.has(h)) continue;
      if (dist[h] !== 2 && dist[h] !== 3) continue;
      const key = `${cDelta.get(c)}|${hDelta.get(h)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hmbc.push({ x: hDelta.get(h), y: cDelta.get(c), carbon: c, bonds: dist[h] });
    }
  }

  // ---- COSY：3 键 H-C-C-H 相关 ----
  const cosy = [];
  const seenPair = new Set();
  for (let h1 = 0; h1 < nAtoms; h1++) {
    if (!isH(h1) || !hDelta.has(h1)) continue;
    const dist = bfsDistances(adj, h1, 3);
    for (let h2 = h1 + 1; h2 < nAtoms; h2++) {
      if (!isH(h2) || !hDelta.has(h2)) continue;
      if (dist[h2] !== 3) continue;
      const key = [hDelta.get(h1), hDelta.get(h2)].sort((a, b) => a - b).join('|');
      if (seenPair.has(key)) continue;
      seenPair.add(key);
      cosy.push({ x: hDelta.get(h1), y: hDelta.get(h2) });
      cosy.push({ x: hDelta.get(h2), y: hDelta.get(h1) });
    }
  }

  const stats = (arr) => ({
    count: arr.length,
    high: arr.filter((s) => s.confidence === '高').length,
    mid: arr.filter((s) => s.confidence === '中').length,
    low: arr.filter((s) => s.confidence === '低').length,
  });

  return {
    smiles,
    formula,
    atomCount: nAtoms,
    h1: h1Groups,
    c13: c13Groups,
    hsqc,
    hmbc,
    cosy,
    // ↓ 数据来源与匹配依据（可追溯性）
    meta: {
      method: 'HOSE (Hierarchically Ordered Spherical description of Environment) 码最近邻检索，按球壳层级由外向内逐级回退',
      methodEn: 'HOSE (Hierarchically Ordered Spherical description of Environment) nearest-neighbour retrieval, retracting shell by shell from the outside in',
      databases: [
        {
          nucleus: '¹H', name: DB_META.proton.name, file: DB_META.proton.file,
          hoseEntries: DB_META.proton.hoseEntries, spectra: DB_META.proton.spectra,
          byLevel: DB_META.proton.byLevel,
        },
        {
          nucleus: '¹³C', name: DB_META.carbon.name, file: DB_META.carbon.file,
          hoseEntries: DB_META.carbon.hoseEntries, spectra: DB_META.carbon.spectra,
          byLevel: DB_META.carbon.byLevel,
        },
      ],
      citation: 'NMRShiftDB2 — Steinbeck C. et al., J. Chem. Inf. Model. (https://nmrshiftdb.nmr.uni-koeln.de)；HOSE 方法 — Bremser W., Anal. Chim. Acta 1978',
      citationEn: 'NMRShiftDB2 — Steinbeck C. et al., J. Chem. Inf. Model. (https://nmrshiftdb.nmr.uni-koeln.de); HOSE method — Bremser W., Anal. Chim. Acta 1978',
      confidenceRule: '高：HOSE≥4 层且实验记录≥10；中：HOSE≥3 层且记录≥3；低：其余，需人工核对',
      confidenceRuleEn: 'High: HOSE ≥4 levels and ≥10 experimental records; Medium: HOSE ≥3 levels and ≥3 records; Low: everything else — check manually',
      twoDRule: 'HSQC = ¹J_CH（BFS 键距 1）；HMBC = ²J/³J_CH（键距 2–3）；COSY = ³J_HH（键距 3）；均由分子连接表拓扑推导，非数据库查表',
      twoDRuleEn: 'HSQC = ¹J_CH (BFS bond distance 1); HMBC = ²J/³J_CH (distance 2–3); COSY = ³J_HH (distance 3); all derived topologically from the connection table, not looked up in a database',
      confidenceSummary: { h1: stats(h1Groups), c13: stats(c13Groups) },
      predictedAt: new Date().toISOString(),
    },
  };
}
