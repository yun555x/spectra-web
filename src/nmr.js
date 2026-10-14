// NMR 预测核心模块：SMILES -> 1H/13C 化学位移 + HSQC/HMBC/COSY 相关峰
// 方法：HOSE 码查库（nmr-predictor + NMRShiftDB2），二维相关由分子连接表推导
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

predictor.setDb(loadDb('nmrshiftdb2-1h'), 'proton', 'proton');
predictor.setDb(loadDb('nmrshiftdb2-13c'), 'carbon', 'carbon');

const MULTIPLET_NAMES = ['s', 'd', 't', 'q', 'quint', 'sext', 'sept'];

function confidence(level, ncs) {
  if (level >= 4 && ncs >= 10) return '高';
  if (level >= 3 && ncs >= 3) return '中';
  return '低';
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
 * @returns {Promise<object>} { h1, c13, hsqc, hmbc, cosy, formula }
 */
export async function predictNMR(smiles) {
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
      multiplet,
      level: g.level,
      ncs: g.ncs,
      std: +(g.std || 0).toFixed(2),
      confidence: confidence(g.level, g.ncs),
    };
  }).sort((a, b) => b.delta - a.delta);

  const c13Groups = groupByDiaID(carbonRaw).map((g) => ({
    delta: +g.delta.toFixed(1),
    atomIDs: g.atomIDs,
    level: g.level,
    ncs: g.ncs,
    std: +(g.std || 0).toFixed(1),
    confidence: confidence(g.level, g.ncs),
  })).sort((a, b) => b.delta - a.delta);

  // 原子索引 -> 化学位移映射
  const hDelta = new Map();
  for (const g of h1Groups) for (const a of g.atomIDs) hDelta.set(a, g.delta);
  const cDelta = new Map();
  for (const g of c13Groups) for (const a of g.atomIDs) cDelta.set(a, g.delta);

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

  return {
    smiles,
    formula,
    atomCount: nAtoms,
    h1: h1Groups,
    c13: c13Groups,
    hsqc,
    hmbc,
    cosy,
  };
}
