// Headless simulation smoke test (node). Verifies core loop runs without errors.
const assert = require('assert');
const { World } = require('../js/world.js');
const { ID, UNIT_TYPES } = require('../js/data.js');
const map = require('../maps/skirmish001.js');

const w = new World(map);
console.log('players', w.players.length, 'units', w.units.length);
console.log('player0 resources', w.player(0).resources);
assert.ok(w.players.length > 1, 'map must contain multiple players');
assert.ok(w.units.length > 0, 'map must contain units');

// Pick player 0 base and queue two humvees.
const base = w.units.find(u => u.owner === 0 && u.typeId === ID.BASE_STATION);
console.log('p0 base', base ? [base.x, base.y] : null);
let first = null, second = null, constructed = [];
if (base) {
  w.player(0).resources = 5000;
  w.on('onConstruct', (u) => constructed.push(u.id));
  first = w.buildUnit(base.id, ID.HUMVEE);
  second = w.buildUnit(base.id, ID.HUMVEE);
  console.log('queued humvee ids', first, second, 'resources now', w.player(0).resources);
  assert.ok(first > 0 && second > 0, 'buildUnit must return queued unit ids');
  assert.ok(w.player(0).resources < 5000, 'buildUnit must deduct resources');
  assert.deepStrictEqual(base.subUnits.slice(0, 2), [first, second], 'queue keeps build order');
}

// WorldSimulator.java:842-856 advances only the first unfinished sub-unit per
// 0.2s tick, so multiple units start (and finish) one after another.
for (let i = 0; i < 6; i++) w.step();
if (base) {
  assert.ok(w.unitById(first).count < UNIT_TYPES[ID.HUMVEE].cost, 'first queued unit starts building');
  assert.strictEqual(w.unitById(second).count, UNIT_TYPES[ID.HUMVEE].cost,
    'second queued unit does not build in parallel');
}

// Order player 0 general to move toward center if present.
const gen = w.units.find(u => u.owner === 0 && u.typeId === ID.GENERAL);
if (gen) {
  const ok = w.moveUnitTo(gen.id, 20, 20);
  console.log('general move order', ok, 'from', gen.x.toFixed(2), gen.y.toFixed(2), '->', gen.guardX, gen.guardY);
  assert.ok(ok, 'general must accept a move order');
}

// Run until both units are finished (well inside 60 seconds).
for (let i = 0; i < 600 && base && (w.unitById(first).count > 0 || w.unitById(second).count > 0); i++) {
  w.step();
}
if (base) {
  assert.deepStrictEqual(constructed.slice(0, 2), [first, second], 'units complete sequentially');
  for (const id of [first, second]) {
    const u = w.unitById(id);
    assert.strictEqual(u.count, 0, 'finished unit has count zero');
    assert.strictEqual(u.hostedIn, base.id, 'finished unit stays inside the base');
    assert.ok(base.subUnits.includes(id), 'finished unit stays in a building-panel slot');
    assert.deepStrictEqual([u.x, u.y], [base.x, base.y], 'finished unit is not placed on the map');
  }
}

// Only an explicit move order takes a finished unit out of the base.
if (base) {
  assert.strictEqual(w.moveUnitTo(first, 6.5, 3.5), true, 'finished unit accepts a map order');
  for (let i = 0; i < 60; i++) w.step();
  const deployed = w.unitById(first);
  assert.strictEqual(deployed.hostedIn, null, 'ordered unit undocks from the base');
  assert.ok(!base.subUnits.includes(first), 'deployed unit leaves its panel slot');
  assert.ok(Math.hypot(deployed.x - base.x, deployed.y - base.y) > 0.5,
    'deployed unit is visible on the map outside the base');
  assert.strictEqual(w.unitById(second).hostedIn, base.id, 'unselected unit stays in the base');
}

// Run the rest of the 60 seconds of simulation.
const startX = gen ? gen.x : 0, startY = gen ? gen.y : 0;
while (w.tick < 60 * 30) w.step();
if (gen) console.log('general after 60s', gen.x.toFixed(2), gen.y.toFixed(2), 'moved', Math.hypot(gen.x - startX, gen.y - startY).toFixed(2));
console.log('docked units', w.units.filter(u => u.hostedIn !== null).length);
console.log('gameOver', w.gameOver);
assert.strictEqual(w.tick, 1800, '60 seconds at 30Hz must be 1800 ticks');
assert.ok(Math.abs(w.time - 60) < 0.01, 'world time must be 60 seconds');

// WorldSimulator.java:747-767: with a rally point, EVERY finished unit in the
// base is ordered out to a spread position around the marker on the auto
// rotation, without any panel click.
{
  const rw = new World(map);
  const rbase = rw.units.find(u => u.owner === 0 && u.typeId === ID.BASE_STATION);
  rw.player(0).resources = 5000;
  assert.strictEqual(rw.setRallyPoint(rbase.id, 8.5, 4.5), true, 'rally point can be set on the map');
  const rids = [0, 1, 2].map(() => rw.buildUnit(rbase.id, ID.HUMVEE));
  assert.ok(rids.every(id => id > 0), 'three units queued at the base');
  for (let i = 0; i < 600; i++) rw.step();
  const runits = rids.map(id => rw.unitById(id));
  assert.ok(runits.every(u => u.count === 0), 'all queued units finish production');
  assert.ok(runits.every(u => u.hostedIn === null), 'rally point deploys every finished unit');
  assert.ok(runits.every(u => u.guarding), 'deployed units are heading for the marker');
  assert.ok(runits.every(u => Math.hypot(u.guardX - 8.5, u.guardY - 4.5) <= 1.6),
    'orders use the original RALLY_SPREADS offsets around the flag');
  assert.strictEqual(rbase.subUnits.length, 0, 'rally deployment empties the panel slots');
  assert.strictEqual(rbase.rallySpreadIndex, 3, 'one spread slot per produced unit');
  for (let i = 0; i < 1200; i++) rw.step();
  assert.ok(runits.every(u => u.hostedIn === null && !u.rallyAuto),
    'rally arrivals stay on the map instead of re-docking into the base');
  assert.strictEqual(rbase.rallySpreadIndex, 3, 'no deploy/re-dock loop');
}

// Setting the rally point after the units are already finished also picks up
// every docked unit (same rotation, no manual slot selection).
{
  const rw = new World(map);
  const rbase = rw.units.find(u => u.owner === 0 && u.typeId === ID.BASE_STATION);
  rw.player(0).resources = 5000;
  const rids = [0, 1].map(() => rw.buildUnit(rbase.id, ID.HUMVEE));
  for (let i = 0; i < 400; i++) rw.step();
  assert.ok(rids.every(id => rw.unitById(id).hostedIn === rbase.id),
    'without a rally point finished units stay in their slots');
  assert.strictEqual(rw.setRallyPoint(rbase.id, 8.5, 4.5), true);
  for (let i = 0; i < 40; i++) rw.step();
  assert.ok(rids.every(id => rw.unitById(id).hostedIn === null),
    'a later rally point still deploys all finished units');
  assert.strictEqual(rbase.subUnits.length, 0);
}

console.log('SIM_OK ticks', w.tick, 'time', w.time.toFixed(1), 'sequentialBuild dockedOnFinish deployOnOrder rallyAutoDeploy');
