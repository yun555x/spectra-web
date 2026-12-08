// SMILES -> ChemDraw CDXML converter
// Pipeline: RDKit.js distance geometry gives 2D coordinates -> V2000 molfile -> CDXML
// (ChemDraw page coordinates, 14.4 pt bond length, Y axis flipped)
import initRDKit from '@rdkit/rdkit';

let rdkitPromise = null;
function getRDKit() {
  if (!rdkitPromise) rdkitPromise = initRDKit();
  return rdkitPromise;
}

const ATOMIC_NUMBERS = {
  H: 1, B: 5, C: 6, N: 7, O: 8, F: 9, Si: 14, P: 15, S: 16, Cl: 17,
  Br: 35, I: 53, Se: 34, As: 33,
};

const BOND_DISPLAY = {
  1: 'WedgeBegin',       // solid wedge, pointing up
  6: 'WedgedHashBegin',  // hashed wedge, pointing down
  4: 'Wavy',             // wavy bond, unknown configuration
};

/** Parse the V2000 atom block and bond block */
function parseMolfile(molblock) {
  const lines = molblock.split('\n');
  const counts = lines[3];
  const nAtoms = parseInt(counts.slice(0, 3));
  const nBonds = parseInt(counts.slice(3, 6));
  const atoms = [];
  for (let i = 0; i < nAtoms; i++) {
    const l = lines[4 + i];
    atoms.push({
      x: parseFloat(l.slice(0, 10)),
      y: parseFloat(l.slice(10, 20)),
      symbol: l.slice(31, 34).trim(),
    });
  }
  const bonds = [];
  for (let i = 0; i < nBonds; i++) {
    const l = lines[4 + nAtoms + i];
    bonds.push({
      a1: parseInt(l.slice(0, 3)) - 1,
      a2: parseInt(l.slice(3, 6)) - 1,
      order: parseInt(l.slice(6, 9)),
      stereo: parseInt(l.slice(9, 12)),
    });
  }
  return { atoms, bonds };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/**
 * @param {string} smiles
 * @param {string} [name] 文件名（写入 CDXML Name 属性）
 * @returns {Promise<string>} CDXML 文本
 */
export async function smilesToCdxml(smiles, name = 'structure') {
  const RDKit = await getRDKit();
  const mol = RDKit.get_mol(smiles);
  if (!mol) throw new Error('SMILES 无法解析');
  mol.get_new_coords(true);
  const molblock = mol.get_molblock();
  mol.delete();

  const { atoms, bonds } = parseMolfile(molblock);
  if (!atoms.length) throw new Error('分子为空');

  // 以平均键长为基准缩放到 ChemDraw 标准键长 14.4 pt
  let total = 0;
  for (const b of bonds) {
    const dx = atoms[b.a1].x - atoms[b.a2].x;
    const dy = atoms[b.a1].y - atoms[b.a2].y;
    total += Math.hypot(dx, dy);
  }
  const avgBond = bonds.length ? total / bonds.length : 1.5;
  const scale = 14.4 / (avgBond || 1.5);

  // 居中 + Y 翻转（molfile Y 向上, CDXML Y 向下）
  const xs = atoms.map((a) => a.x);
  const ys = atoms.map((a) => a.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const pts = atoms.map((a) => ({
    x: +((a.x - cx) * scale + 200).toFixed(2),
    y: +((cy - a.y) * scale + 150).toFixed(2),
  }));

  const f = (n) => n.toFixed(2);
  const nodeXml = atoms.map((a, i) => {
    const el = ATOMIC_NUMBERS[a.symbol] || 6;
    const attrs = [`id="${i + 1}"`, `p="${f(pts[i].x)} ${f(pts[i].y)}"`, `Z="${i + 1}"`];
    if (a.symbol !== 'C') {
      attrs.push(`Element="${el}"`);
      // 杂原子上的氢由 ChemDraw 根据 NumHydrogens 显示为 OH/NH2 等标签
      const hCount = countImplicitH(a, bonds, atoms, i);
      if (hCount > 0) attrs.push(`NumHydrogens="${hCount}"`);
    }
    return `      <n ${attrs.join(' ')}/>`;
  });

  const bondXml = bonds.map((b, i) => {
    const attrs = [`id="${atoms.length + i + 1}"`, `B="${b.a1 + 1}"`, `E="${b.a2 + 1}"`, `Z="${atoms.length + i + 1}"`];
    attrs.push(b.order === 4 ? 'Order="1.5"' : `Order="${b.order}"`);
    if (BOND_DISPLAY[b.stereo]) attrs.push(`Display="${BOND_DISPLAY[b.stereo]}"`);
    return `      <b ${attrs.join(' ')}/>`;
  });

  const minX = Math.min(...pts.map((p) => p.x)) - 12;
  const minY = Math.min(...pts.map((p) => p.y)) - 12;
  const maxX = Math.max(...pts.map((p) => p.x)) + 12;
  const maxY = Math.max(...pts.map((p) => p.y)) + 12;
  const bb = `${f(minX)} ${f(minY)} ${f(maxX)} ${f(maxY)}`;

  return `<?xml version="1.0" encoding="UTF-8" ?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd" >
<CDXML CreationProgram="Spectra-Web 1.0" Name="${esc(name)}.cdxml" BoundingBox="0 0 ${f(maxX + 20)} ${f(maxY + 20)}" WindowPosition="0 0" WindowSize="0 0" FractionalWidths="yes" InterpretChemically="yes" ShowAtomQuery="yes" ShowAtomStereo="no" ShowAtomEnhancedStereo="yes" ShowAtomNumber="no" ShowBondQuery="yes" ShowBondStereo="no" ShowTerminalCarbonLabels="no" ShowNonTerminalCarbonLabels="no" HideImplicitHydrogens="no" Magnification="666" LabelFont="24" LabelSize="10" LabelFace="96" CaptionFont="24" CaptionSize="10" CaptionFace="96" HashSpacing="2.50" MarginWidth="2" LineWidth="1" BoldWidth="2.75" BondLength="14.40" BondSpacing="18" ChainAngle="120" LabelJustification="Auto" CaptionJustification="Left" ChemDrawVersion="18.0">
  <page id="1" BoundingBox="0 0 540 720" HeaderPosition="36" FooterPosition="36" PrintTrimMarks="yes" HeightPages="1" WidthPages="1">
    <fragment id="${atoms.length + bonds.length + 1}" BoundingBox="${bb}">
${nodeXml.join('\n')}
${bondXml.join('\n')}
    </fragment>
  </page>
</CDXML>
`;
}

/** 估算杂原子上的隐式氢数（用于 OH/NH 标签显示） */
function countImplicitH(atom, bonds, atoms, idx) {
  const VALENCE = { N: 3, O: 2, S: 2, P: 3, F: 1, Cl: 1, Br: 1, I: 1 };
  const v = VALENCE[atom.symbol];
  if (v === undefined) return 0;
  let used = 0;
  for (const b of bonds) {
    if (b.a1 === idx || b.a2 === idx) used += Math.min(b.order, 3);
  }
  const h = v - used;
  return h > 0 ? h : 0;
}

/**
 * 生成结构预览 SVG（前端展示用）
 */
export async function smilesToSvg(smiles) {
  const RDKit = await getRDKit();
  const mol = RDKit.get_mol(smiles);
  if (!mol) throw new Error('SMILES 无法解析');
  mol.get_new_coords(true);
  const svg = mol.get_svg(360, 280);
  mol.delete();
  return svg;
}
