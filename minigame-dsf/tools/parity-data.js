// Data parity gate: compare the JS damage matrix against the Java DsfRuleset source.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { UNIT_TYPES } = require('../js/data.js');

const root = path.join(__dirname, '..', '..');
const java = fs.readFileSync(path.join(root, 'src', 'com', 'desertstormfront', 'map', 'DsfRuleset.java'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '..', 'js', 'data.js'), 'utf8');

function parseJavaMatrix(src) {
  const matrix = Array.from({ length: 22 }, () => new Array(22).fill(0));
  const rowVars = new Map();
  let match;
  const rowAssign = /nArrayArray\[(\d+)\] = (\w+);/g;
  while ((match = rowAssign.exec(src))) rowVars.set(match[2], Number(match[1]));

  const cell = /(\w+)\[(\d+)\] = (\d+);/g;
  while ((match = cell.exec(src))) {
    const row = rowVars.get(match[1]);
    if (row === undefined) continue;
    const col = Number(match[2]);
    if (row < 22 && col < 22) matrix[row][col] = Number(match[3]);
  }

  const direct = /nArray23\[(\d+)\]\[(\d+)\] = (\d+);/g;
  while ((match = direct.exec(src))) {
    const row = Number(match[1]);
    const col = Number(match[2]);
    if (row < 22 && col < 22) matrix[row][col] = Number(match[3]);
  }
  return matrix;
}

function parseJsMatrix(src) {
  const matrix = Array.from({ length: 22 }, () => new Array(22).fill(0));
  const block = src.match(/const _m = \[([\s\S]*?)\n\];/);
  assert.ok(block, 'js/data.js must define const _m = [...]');
  const rowRe = /\{\s*([^}]*)\}/g;
  let rowMatch;
  let rowIndex = 0;
  while ((rowMatch = rowRe.exec(block[1]))) {
    assert.ok(rowIndex < 22, 'JS damage matrix has too many rows');
    const pairs = rowMatch[1].split(',').map(s => s.trim()).filter(Boolean);
    for (const pair of pairs) {
      const kv = pair.split(':').map(s => s.trim());
      matrix[rowIndex][Number(kv[0])] = Number(kv[1]);
    }
    rowIndex++;
  }
  assert.strictEqual(rowIndex, 22, 'JS damage matrix must have 22 rows');
  return matrix;
}

const javaMatrix = parseJavaMatrix(java);
const jsMatrix = parseJsMatrix(js);
let mismatches = 0;
for (let r = 0; r < 22; r++) {
  for (let c = 0; c < 22; c++) {
    if (javaMatrix[r][c] !== jsMatrix[r][c]) {
      if (mismatches < 10) console.error(`damage mismatch [${r}][${c}] java=${javaMatrix[r][c]} js=${jsMatrix[r][c]}`);
      mismatches++;
    }
  }
}
assert.strictEqual(mismatches, 0, `damage matrix mismatches: ${mismatches}`);
assert.strictEqual(UNIT_TYPES.length, 22, 'DSF unit table must contain 22 units');
console.log('PARITY_OK damage 22x22 units 22');
