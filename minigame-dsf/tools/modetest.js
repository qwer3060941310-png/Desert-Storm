// Game-mode parity gate: all five Retail modes, goal parsing, objective winners,
// time-limit and active-side boundaries.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { parseWorld } = require('../js/parser.js');
const { World } = require('../js/world.js');
const { ID } = require('../js/data.js');
const { createGameMode, formatTime } = require('../js/modes.js');

const NATIONS = ['USA', 'IRAQ', 'FRANCE', 'IRAN'];
const OVERRIDES = {
  A0: 'BASE_STATION',
  G0: 'HUMVEE',
  F0: 'TRUCK',
  O0: 'OILFIELD',
};
const EMPTY = Array.from({ length: 4 }, () => ['---', '---', '---', '---']);

function makeMap(goal, timeLimit, teams, tiles) {
  const grid = tiles || EMPTY;
  const prefixes = new Set();
  grid.forEach(row => row.forEach(token => {
    const prefix = token.slice(0, 2);
    if (OVERRIDES[prefix]) prefixes.add(prefix);
  }));
  const lines = [
    'dsf',
    'setup:',
    'size = 4x4',
    'name = Mode Test',
    `goal = ${goal}`,
    `time_limit = ${timeLimit === undefined ? '' : timeLimit}`,
    'nations:',
    ...teams.map((team, i) => `${i} = ${NATIONS[i]} ${team} 5000 300 YES NO 0`),
    'units:',
    ...[...prefixes].sort().map(prefix => `${prefix} = ${OVERRIDES[prefix]}`),
    'map:',
  ];
  const corner = 'xxxxx';
  for (let y = 0; y < grid.length; y++) {
    lines.push(corner);
    lines.push(grid[y].map(token => 'x' + token).join(''));
  }
  lines.push(corner);
  return { lines };
}

function ids(list) { return list.map(p => p.id).sort((a, b) => a - b); }
function assertIds(actual, expected, message) { assert.deepStrictEqual(ids(actual), expected, message); }

// Official map goal parsing and mode construction.
const root = path.join(__dirname, '..', '..');
const officialPath = fs.existsSync('D:/desertstormfront/data/config_dsf/skirmish_001.world')
  ? 'D:/desertstormfront/data/config_dsf/skirmish_001.world'
  : path.join(root, 'data/config_dsf/skirmish_001.world');
const officialLines = fs.readFileSync(officialPath, 'latin1').split(/\r?\n/);
const parsed = parseWorld({ lines: officialLines });
assert.strictEqual(parsed.goal, 'SUPREMACY', 'official goal type must be SUPREMACY');
assert.strictEqual(parsed.goalSpec, 'SUPREMACY(70)', 'official goal spec must keep arguments');
assert.deepStrictEqual(parsed.goalArgs, ['70'], 'official goal arguments must be preserved');
const official = new World({ lines: officialLines });
assert.strictEqual(official.mode.type, 'supremacy');
assert.strictEqual(official.mode.structureRatio, 0.7);
assert.strictEqual(official.mode.timeLimit, 0);
assert.strictEqual(official.activeSideCount(), 2, 'two-team map must have two active sides');

// Goal factory defaults, including Survival's 1800s default.
assert.strictEqual(createGameMode({ goalSpec: 'ANNIHILATION(1234)', timeLimit: 0 }).healthThreshold, 1234);
assert.strictEqual(createGameMode({ goalSpec: 'SURVIVAL(0+2, 1)', timeLimit: 0 }).timeLimit, 1800);
assert.strictEqual(createGameMode({ goalSpec: 'SURVIVAL(0, 1)', timeLimit: 60 }).timeLimit, 60);
assert.strictEqual(formatTime(65), '1:05');
assert.strictEqual(formatTime(1800), '30:00');

// Annihilation: health threshold and alive-player qualification.
{
  const w = new World(makeMap('ANNIHILATION(100)', undefined, ['N/A', 'N/A', 'N/A']));
  w.units.length = 0;
  const strong = w.spawn(ID.GENERAL, 1.5, 1.5, 0);
  const weak = w.spawn(ID.HUMVEE, 2.5, 2.5, 1);
  assert.strictEqual(w.mode.healthThreshold, 100);
  assert.strictEqual(w.mode.isObjectiveComplete(), false, 'two players above threshold is not annihilation');
  weak.health = 0;
  assert.strictEqual(w.mode.isObjectiveComplete(), true, 'one player above threshold wins');
  assertIds(w.mode.getPlayers(), [0]);
  assert.ok(strong.health > 0);
}
{
  const w = new World(makeMap('ANNIHILATION(100)', '10', ['N/A', 'N/A', 'N/A']));
  w.units.length = 0;
  w.spawn(ID.GENERAL, 1.5, 1.5, 0);
  w.spawn(ID.GENERAL, 2.5, 2.5, 1);
  w.time = 9.99;
  assert.strictEqual(w.mode.isGameOver(), false, 'game must not end before time limit');
  w.time = 10;
  assert.strictEqual(w.mode.isGameOver(), true, 'game must end at time limit');
  assertIds(w.mode.getPlayers(), [0, 1], 'annihilation timeout keeps both qualifying players');
  assert.strictEqual(w.mode.gameOverReason(), 'timeLimit');
}

// Supremacy: immobile structures (speed === 0) and 0.7 rounded ratio.
{
  const tiles = JSON.parse(JSON.stringify(EMPTY));
  tiles[0][0] = 'A0 '; // neutral structure, owner = -1
  const w = new World(makeMap('SUPREMACY(70)', undefined, ['N/A', 'N/A'], tiles));
  assert.strictEqual(w.mode.getRequiredStructures(), 1, 'one immobile structure needs 70% rounded to 1');
  w.units.length = 0;
  for (let i = 0; i < 7; i++) w.spawn(ID.BASE_STATION, 0.5 + (i % 4), 0.5 + Math.floor(i / 4), 0);
  for (let i = 0; i < 3; i++) w.spawn(ID.OILFIELD, 2.5 + (i % 2), 2.5 + Math.floor(i / 2), 1);
  assert.strictEqual(w.mode.getRequiredStructures(), 7);
  assert.strictEqual(w.mode.isObjectiveComplete(), true);
  assertIds(w.mode.getPlayers(), [0]);
}
{
  const tiles = JSON.parse(JSON.stringify(EMPTY));
  tiles[0][0] = 'A0 ';
  const w = new World(makeMap('SUPREMACY(70)', undefined, ['N/A', 'N/A'], tiles));
  w.units.length = 0;
  for (let i = 0; i < 3; i++) w.spawn(ID.BASE_STATION, 0.5 + i, 0.5, 0);
  for (let i = 0; i < 3; i++) w.spawn(ID.OILFIELD, 0.5 + i, 2.5, 1);
  assert.strictEqual(w.mode.isObjectiveComplete(), false);
  assertIds(w.mode.getPlayers(), [0, 1], 'supremacy falls back to alive players when nobody reaches ratio');
}

// Capture the flag: hold timer starts on capture; winners include allies.
{
  const tiles = JSON.parse(JSON.stringify(EMPTY));
  tiles[1][1] = 'A0 ';
  const w = new World(makeMap('CAPTURE_FLAG(60, 1:1)', undefined, ['TEAM_A', 'TEAM_A', 'TEAM_B'], tiles));
  assert.strictEqual(w.mode.holdSeconds, 60);
  const flag = w.mode.flag;
  assert.ok(flag, 'flag structure must resolve from goal coordinates');
  assertIds(w.mode.getPlayers(), [0, 1, 2], 'before capture every alive player is a winner');
  const carrier = w.spawn(ID.HUMVEE, 1.6, 1.5, 0);
  let flagTaken = null;
  w.on('onFlagTaken', owner => { flagTaken = owner; });
  w.resolveArrival(carrier);
  assert.strictEqual(flag.owner, 0, 'capturing unit must take the flag');
  assert.strictEqual(flagTaken, 0, 'onFlagTaken must fire for the flag structure');
  assert.strictEqual(w.mode.holdStartTime, 0);
  assert.strictEqual(w.mode.isObjectiveComplete(), false);
  w.time = 59.99;
  assert.strictEqual(w.mode.isObjectiveComplete(), false);
  w.time = 60;
  assert.strictEqual(w.mode.isObjectiveComplete(), true);
  assertIds(w.mode.getPlayers(), [0, 1], 'flag holder allies are winners');
}

// Escort: truck count, 1.9-tile target radius, and side-based winners.
{
  const w = new World(makeMap('ESCORT(0+1, 2, 3:3)', undefined, ['TEAM_A', 'TEAM_A', 'TEAM_B']));
  w.units.length = 0;
  const truck0 = w.spawn(ID.TRUCK, 0.5, 0.5, 0);
  const truck1 = w.spawn(ID.TRUCK, 1.5, 0.5, 1);
  w.spawn(ID.TRUCK, 2.5, 0.5, 2);
  assert.strictEqual(w.mode.truckLimit, 2);
  assert.strictEqual(w.mode.isObjectiveComplete(), false);
  assertIds(w.mode.getPlayers(), [2], 'defenders win while trucks are short of target');
  truck0.x = 3.5; truck0.y = 3.5;
  truck1.x = 5.5; truck1.y = 3.5;
  assert.strictEqual(w.mode.isObjectiveComplete(), false, 'target radius is strictly inside 1.9 tiles');
  truck1.x = 5.4;
  assert.strictEqual(w.mode.isObjectiveComplete(), false, 'exactly 1.9 tiles is outside the strict radius');
  truck1.x = 5.3;
  assert.strictEqual(w.mode.isObjectiveComplete(), true, 'two trucks within 1.9 tiles win');
  assertIds(w.mode.getPlayers(), [0, 1], 'escort players win after delivering trucks');
}

// Survival: survivor base stations, time limit, and attacker winners.
{
  const tiles = JSON.parse(JSON.stringify(EMPTY));
  tiles[1][1] = 'A00';
  const w = new World(makeMap('SURVIVAL(0+1, 1)', '10', ['TEAM_A', 'TEAM_A', 'TEAM_B'], tiles));
  assert.strictEqual(w.mode.timeLimit, 10, 'map time_limit must override Survival default');
  w.units.length = 0;
  const base = w.spawn(ID.BASE_STATION, 1.5, 1.5, 0);
  assert.strictEqual(w.mode.isObjectiveComplete(), false, 'one survivor base satisfies threshold 1');
  assertIds(w.mode.getPlayers(), [0, 1]);
  w.destroyUnit(base);
  assert.strictEqual(w.mode.isObjectiveComplete(), true, 'losing last survivor base ends survival');
  assertIds(w.mode.getPlayers(), [2], 'attackers win when survivor bases are lost');
}
{
  const w = new World(makeMap('SURVIVAL(0, 1)', undefined, ['TEAM_A', 'TEAM_A', 'TEAM_B']));
  assert.strictEqual(w.mode.timeLimit, 1800, 'blank time_limit keeps Survival default 1800');
}

// World integration: active-side termination uses mode winners, not hardcoded elimination.
{
  const tiles = JSON.parse(JSON.stringify(EMPTY));
  tiles[0][0] = 'A0 ';
  const w = new World(makeMap('SUPREMACY(70)', undefined, ['TEAM_A', 'TEAM_B', 'TEAM_B'], tiles));
  assert.strictEqual(w.activeSideCount(), 2);
  w.player(1).alive = false;
  w.player(2).alive = false;
  assert.strictEqual(w.activeSideCount(), 1);
  w.step();
  assert.ok(w.gameOver, 'world must record game over when one active side remains');
  assert.strictEqual(w.gameOver.reason, 'activeSides');
  assertIds([w.player(w.gameOver.winnerId)], [0]);
}

console.log('MODE_OK annihilation supremacy captureFlag escort survival timeLimit activeSides');
