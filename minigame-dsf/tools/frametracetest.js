// Golden parity gate: JS WorldSimulator vs Java WorldSimulator, frame by frame.
// Golden is produced by tools/FrameTraceGolden.java against dist/DesertStormfront.jar
// from a CWD without a mod/ directory (Retail ruleset, no 二开 Mod overrides).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { CODE_TO_ID } = require('../js/data.js');
const { World } = require('../js/world.js');

const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'frametrace-golden.json'), 'utf8'));
const W = golden.width, H = golden.height;
const ID_TO_CODE = Object.create(null);
for (const [code, id] of Object.entries(CODE_TO_ID)) ID_TO_CODE[id] = code;

// Rebuild the equivalent .world text map from the Java initial state.
function makeMapLines() {
  const lines = [
    'DSF Map V1', '', 'setup:',
    `size = ${W}x${H}`, 'name = frametrace', 'goal = SUPREMACY(70)',
    '', 'nations:',
  ];
  for (const p of golden.players) {
    lines.push(`${p[0]} = USA N/A ${p[1]} ${p[2]} NO YES 0`);
  }
  lines.push('', 'map:');
  const byCell = new Map();
  for (const u of golden.units) byCell.set(`${Math.floor(u[3])},${Math.floor(u[4])}`, u);
  for (let row = 0; row < 2 * (H + 1); row++) {
    const n = row >> 1;
    let line = '';
    if ((row & 1) === 0) {
      for (let x = 0; x <= W; x++) line += (golden.corners[n][x] ? '\u00a6' : ' ') + '---';
    } else {
      for (let x = 0; x < W; x++) {
        const u = byCell.get(`${x},${n}`);
        let cell = '   ';
        if (u) {
          // parser: angle = (facing - 1) * PI/2, facing = i13 % 4
          const facing = Math.round(u[5] / (Math.PI / 2)) + 1;
          const code = ID_TO_CODE[u[1]];
          assert.ok(code, `no map code for unit type ${u[1]}`);
          cell = code + String(((facing % 4) + 4) % 4) + String(u[2]);
        }
        line += '-' + cell;
      }
    }
    lines.push(line);
  }
  return lines;
}

const world = new World({ name: 'frametrace', lines: makeMapLines() });
assert.strictEqual(world.width, W);
assert.strictEqual(world.height, H);
assert.strictEqual(world.players.length, golden.players.length);
assert.strictEqual(world.units.length, golden.units.length, 'initial unit count');

// Terrain parity: corner grid.
let cornerMismatches = 0;
for (let y = 0; y <= H; y++) {
  for (let x = 0; x <= W; x++) {
    if (world.grid.isCornerLand(x, y) !== (golden.corners[y][x] === 1)) cornerMismatches++;
  }
}
assert.strictEqual(cornerMismatches, 0, `terrain corner mismatches: ${cornerMismatches}`);

// Java ids follow spawn order; parseWorld() spawns in map scan order, so map
// golden units onto JS units by their initial type/owner/position.
const jsUnits = golden.units.map((g) => {
  const u = world.units.find(o => o.typeId === g[1] && o.owner === g[2]
    && Math.abs(o.x - g[3]) < 1e-4 && Math.abs(o.y - g[4]) < 1e-4);
  assert.ok(u, `no JS unit for golden ${JSON.stringify(g)}`);
  return u;
});
for (let i = 0; i < golden.units.length; i++) {
  const g = golden.units[i], u = jsUnits[i];
  assert.strictEqual(u.typeId, g[1], `unit ${i} type`);
  assert.strictEqual(u.owner, g[2], `unit ${i} owner`);
  assert.ok(Math.abs(u.x - g[3]) < 1e-4 && Math.abs(u.y - g[4]) < 1e-4, `unit ${i} position`);
  assert.ok(Math.abs(u.angle - g[5]) < 1e-4, `unit ${i} angle`);
  assert.strictEqual(u.health, g[6], `unit ${i} health`);
  // Java harness overrides the flight allowance on the air unit.
  u.progress = g[7];
}
for (let i = 0; i < golden.players.length; i++) {
  assert.strictEqual(world.players[i].resources, golden.players[i][1], `player ${i} resources`);
  assert.strictEqual(world.players[i].income, golden.players[i][2], `player ${i} income`);
}

// WorldSimulator.tick() never evaluates victory (GameScreen does); JS World.step()
// does, so disable it for this trace. Victory semantics are gated by modetest.js.
world.mode.isGameOver = () => false;

// Java guardPosition(9.5, 9.5) on the first unit.
for (const o of golden.orders) {
  const u = jsUnits[o[0]];
  u.guarding = true;
  u.guardX = o[1];
  u.guardY = o[2];
}

const ORDER_MODES = ['guard', 'rally', 'repair', 'auto'];
const EPS = 0.02;
const fieldErrors = Object.create(null);
function fail(field, msg) {
  fieldErrors[field] = (fieldErrors[field] || 0) + 1;
  if (fieldErrors[field] <= 3) console.error(`${field}: ${msg}`);
}

for (let f = 0; f < golden.frames.length; f++) {
  world.step();
  const g = golden.frames[f];
  const tag = `t=${g.t}`;
  if (Math.abs(world.time - g.time) > 0.01) fail('time', `${tag} java=${g.time} js=${world.time}`);
  if (world.units.length !== g.units.length) {
    fail('unitCount', `${tag} java=${g.units.length} js=${world.units.length}`);
    continue;
  }
  for (let i = 0; i < g.units.length; i++) {
    const ju = g.units[i], u = jsUnits[i];
    if (Math.abs(u.x - ju[1]) > EPS || Math.abs(u.y - ju[2]) > EPS) {
      fail('position', `${tag} u${i} java=${ju[1].toFixed(3)},${ju[2].toFixed(3)} js=${u.x.toFixed(3)},${u.y.toFixed(3)}`);
    }
    if (Math.abs(u.angle - ju[3]) > EPS) fail('angle', `${tag} u${i} java=${ju[3]} js=${u.angle}`);
    // JS stores Direction ordinal; Java golden holds Direction.getIndex().
    const jsIndex = (u.dir + 1) & 7;
    if (jsIndex !== ju[4]) fail('direction', `${tag} u${i} java=${ju[4]} js=${jsIndex}`);
    if (u.health !== ju[5]) fail('health', `${tag} u${i} java=${ju[5]} js=${u.health}`);
    if (u.rank !== ju[6]) fail('rank', `${tag} u${i} java=${ju[6]} js=${u.rank}`);
    if (Math.abs(u.progress - ju[11]) > EPS) fail('progress', `${tag} u${i} java=${ju[11]} js=${u.progress}`);
    if ((u.volleyActive ? 1 : 0) !== ju[7]) fail('volley', `${tag} u${i} java=${ju[7]} js=${u.volleyActive ? 1 : 0}`);
    const om = ORDER_MODES.indexOf(u.orderMode);
    if (om !== ju[8]) fail('orderMode', `${tag} u${i} java=${ju[8]} js=${u.orderMode}`);
    const gx = u.guarding ? u.guardX : -1, gy = u.guarding ? u.guardY : -1;
    if (Math.abs(gx - ju[9]) > EPS || Math.abs(gy - ju[10]) > EPS) {
      fail('guard', `${tag} u${i} java=${ju[9]},${ju[10]} js=${gx},${gy}`);
    }
  }
  for (let i = 0; i < g.players.length; i++) {
    const jp = g.players[i], p = world.players[i], st = p.stats;
    if (p.resources !== jp[0]) fail('resources', `${tag} p${i} java=${jp[0]} js=${p.resources}`);
    const jsStats = [st.destroyedUnits, st.lostUnits, st.damageInflicted, st.damageReceived, st.basesCaptured, st.basesLost];
    for (let k = 0; k < jsStats.length; k++) {
      if (jsStats[k] !== jp[k + 1]) fail('stats', `${tag} p${i} field${k} java=${jp[k + 1]} js=${jsStats[k]}`);
    }
  }
  let volleys = 0, projectiles = 0;
  for (const u of world.units) {
    if (u.volleyActive) volleys++;
    if (u.volley && u.volley.projectiles) {
      for (const p of u.volley.projectiles) if (p.active) projectiles++;
    }
  }
  if (volleys !== g.volleys) fail('volleyCount', `${tag} java=${g.volleys} js=${volleys}`);
  if (projectiles !== g.projectiles) fail('projectiles', `${tag} java=${g.projectiles} js=${projectiles}`);
  for (let i = 0; i < g.fog.length; i++) {
    let visible = 0, explored = 0;
    const fog = world.players[i].fogOfWar;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (fog.isVisible(x, y)) visible++;
        if (fog.isExplored(x, y)) explored++;
      }
    }
    if (visible !== g.fog[i][0] || explored !== g.fog[i][1]) {
      fail('fog', `${tag} p${i} java=${g.fog[i]} js=${visible},${explored}`);
    }
  }
}

const errors = Object.entries(fieldErrors);
if (errors.length) {
  console.error('frame trace mismatch summary:', errors.map(([k, v]) => `${k}=${v}`).join(' '));
}
assert.strictEqual(errors.length, 0, `frame trace mismatches: ${JSON.stringify(fieldErrors)}`);
console.log(`FRAMETRACE_OK frames ${golden.frames.length} units ${golden.units.length} players ${golden.players.length}`);
