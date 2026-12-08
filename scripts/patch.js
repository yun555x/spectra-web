// Compatibility patch: nmr-predictor's dependency openchemlib-extended is incompatible with
// recent ml-floyd-warshall
// 1) require('ml-floyd-warshall') returns { default: fn }, so take .default
// 2) the return value is a Matrix object, so call to2DArray()
// Runs automatically after npm install (postinstall)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const target = 'node_modules/openchemlib-extended/lib/extend/getAllPaths.js';
if (!existsSync(target)) {
  console.log('[patch] not found:', target, '- skipped');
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
console.log('[patch] openchemlib-extended compatibility patch applied');
