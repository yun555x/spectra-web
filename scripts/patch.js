// 兼容性补丁：nmr-predictor 的依赖 openchemlib-extended 与新版 ml-floyd-warshall 不兼容
// 1) require('ml-floyd-warshall') 返回 { default: fn }，需取 default
// 2) 返回值为 Matrix 对象，需 to2DArray()
// npm install 后自动执行（postinstall）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const target = 'node_modules/openchemlib-extended/lib/extend/getAllPaths.js';
if (!existsSync(target)) {
  console.log('[patch] 未找到', target, '跳过');
  process.exit(0);
}
let src = readFileSync(target, 'utf8');

if (src.includes('var floydWarshall = require(\'ml-floyd-warshall\');')) {
  src = src.replace(
    "var floydWarshall = require('ml-floyd-warshall');",
    "var _floydWarshall = require('ml-floyd-warshall');\nvar floydWarshall = _floydWarshall.default || _floydWarshall;",
  );
}
if (!src.includes('to2DArray')) {
  src = src.replace(
    'var pathLengthMatrix = floydWarshall(new Matrix(connectivityMatrix));',
    `var pathLengthMatrix = floydWarshall(new Matrix(connectivityMatrix));
  if (pathLengthMatrix && typeof pathLengthMatrix.to2DArray === 'function') {
    pathLengthMatrix = pathLengthMatrix.to2DArray();
  }`,
  );
}
writeFileSync(target, src);
console.log('[patch] openchemlib-extended 兼容性补丁已应用');
