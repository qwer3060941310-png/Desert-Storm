// Golden parity gate: JS direction field vs Java DirectionFieldPathFinder.
// Golden is produced by tools/PathFieldGolden.java against dist/DesertStormfront.jar.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Domain } = require('../js/data.js');
const { TerrainGrid } = require('../js/terrain.js');
const { DirectionFieldPathFinder } = require('../js/pathfinder.js');

const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'pathfield-golden.json'), 'utf8'));
const { width: W, height: H } = golden;
assert.strictEqual(W, 6);
assert.strictEqual(H, 6);

const grid = new TerrainGrid(W, H);
for (let y = 0; y < golden.corners.length; y++) {
  for (let x = 0; x < golden.corners[y].length; x++) {
    grid.setCornerLand(x, y, golden.corners[y][x] === 1);
  }
}
const finder = new DirectionFieldPathFinder(grid, W, H);
const domains = [Domain.Ground, Domain.Water, Domain.Air, Domain.Amphibian];

let enterMismatches = 0;
for (let d = 0; d < domains.length; d++) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const expected = golden.canDomainEnter[d][y * W + x];
      const actual = grid.canDomainEnter(domains[d], x, y) ? 1 : 0;
      if (expected !== actual) {
        if (enterMismatches < 10) console.error(`enter mismatch d=${d} (${x},${y}) java=${expected} js=${actual}`);
        enterMismatches++;
      }
    }
  }
}
assert.strictEqual(enterMismatches, 0, `canDomainEnter mismatches: ${enterMismatches}`);

let neighborMismatches = 0;
let reachableMismatches = 0;
for (let d = 0; d < domains.length; d++) {
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      const target = tx + ty * W;
      for (let fy = 0; fy < H; fy++) {
        for (let fx = 0; fx < W; fx++) {
          const from = fx + fy * W;
          const expected = golden.neighbors[d][target][from];
          const actual = finder.findNeighbor(domains[d], fx, fy, tx, ty).index;
          if (expected !== actual) {
            if (neighborMismatches < 10) console.error(`neighbor mismatch d=${d} (${fx},${fy})->(${tx},${ty}) java=${expected} js=${actual}`);
            neighborMismatches++;
          }
          const expectedReachable = golden.reachable[d][target][from];
          const actualReachable = finder.findReachableNeighbor(domains[d], fx, fy, tx, ty).index;
          if (expectedReachable !== actualReachable) {
            if (reachableMismatches < 10) console.error(`reachable mismatch d=${d} (${fx},${fy})->(${tx},${ty}) java=${expectedReachable} js=${actualReachable}`);
            reachableMismatches++;
          }
        }
      }
    }
  }
}
assert.strictEqual(neighborMismatches, 0, `findNeighbor mismatches: ${neighborMismatches}`);
assert.strictEqual(reachableMismatches, 0, `findReachableNeighbor mismatches: ${reachableMismatches}`);

const queries = domains.length * W * H * W * H;
console.log(`PATHFIELD_OK ${queries} neighbor + ${queries} reachable queries`);
