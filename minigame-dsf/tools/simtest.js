// Headless simulation smoke test (node). Verifies core loop runs without errors.
const assert = require('assert');
const { parseWorld } = require('../js/parser.js');
const { World, DT } = require('../js/world.js');
const { ID, UNIT_TYPES } = require('../js/data.js');
const map = require('../maps/skirmish001.js');

const w = new World(map);
console.log('players', w.players.length, 'units', w.units.length);
console.log('player0 resources', w.player(0).resources);
assert.ok(w.players.length > 1, 'map must contain multiple players');
assert.ok(w.units.length > 0, 'map must contain units');

// Pick player 0 base and queue a humvee if affordable.
const base = w.units.find(u => u.owner === 0 && u.typeId === ID.BASE_STATION);
console.log('p0 base', base ? [base.x, base.y] : null);
if (base) {
  w.player(0).resources = 5000;
  const id = w.buildUnit(base.id, ID.HUMVEE);
  console.log('queued humvee id', id, 'resources now', w.player(0).resources);
  assert.ok(id > 0, 'buildUnit must return a queued unit id');
  assert.ok(w.player(0).resources < 5000, 'buildUnit must deduct resources');
}

// Order player 0 general to move toward center if present.
const gen = w.units.find(u => u.owner === 0 && u.typeId === ID.GENERAL);
if (gen) {
  const ok = w.moveUnitTo(gen.id, 20, 20);
  console.log('general move order', ok, 'from', gen.x.toFixed(2), gen.y.toFixed(2), '->', gen.guardX, gen.guardY);
  assert.ok(ok, 'general must accept a move order');
}

// Run 60 seconds of simulation.
const startX = gen ? gen.x : 0, startY = gen ? gen.y : 0;
for (let i = 0; i < 60 * 30; i++) w.step();
if (gen) console.log('general after 60s', gen.x.toFixed(2), gen.y.toFixed(2), 'moved', Math.hypot(gen.x - startX, gen.y - startY).toFixed(2));
const built = w.units.filter(u => u.typeId === ID.HUMVEE && u.hostedIn === null && u.count === 0);
console.log('deployed humvees', built.length);
console.log('gameOver', w.gameOver);
assert.ok(built.length > 0, 'queued humvee must deploy within 60 seconds');
assert.strictEqual(w.tick, 1800, '60 seconds at 30Hz must be 1800 ticks');
assert.ok(Math.abs(w.time - 60) < 0.01, 'world time must be 60 seconds');
console.log('SIM_OK ticks', w.tick, 'time', w.time.toFixed(1));
