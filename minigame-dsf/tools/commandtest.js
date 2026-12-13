// Command gate: all 21 Retail commands dispatch and mutate the expected state.
const assert = require('assert');
const { World } = require('../js/world.js');
const { ID, UNIT_TYPES, HEALTH_SCALE, Domain } = require('../js/data.js');
const { COMMAND_IDS, encodeCommand, decodeCommand } = require('../js/commands.js');
const Commander = require('../js/commander.js');
const { canEmbark } = Commander;

const NATIONS = ['USA', 'IRAQ', 'FRANCE', 'IRAN'];
const OVERRIDES = { A0: 'BASE_STATION', G0: 'HUMVEE', F0: 'TRUCK', C0: 'AIRFIELD', M0: 'FIGHTER_PLANE' };
const EMPTY = Array.from({ length: 6 }, () => ['---', '---', '---', '---']);

function makeWorld(teams) {
  const grid = EMPTY.map(row => row.slice());
  const lines = [
    'dsf', 'setup:', 'size = 4x6', 'name = Command Test',
    'goal = CAPTURE_FLAG(600, 0:0)', 'time_limit = ', 'nations:',
    // Unit.canAttackUnit() requires fog visibility; run these command-dispatch
    // checks on a fully revealed map (fog NO) so targeting is not gated by scouting.
    ...(teams || ['N/A', 'N/A', 'N/A']).map((team, i) => `${i} = ${NATIONS[i]} ${team} 5000 300 NO NO 0`),
    'units:', 'A0 = BASE_STATION', 'G0 = HUMVEE', 'F0 = TRUCK', 'C0 = AIRFIELD', 'M0 = FIGHTER_PLANE', 'map:',
  ];
  const corner = 'xxxxx';
  for (const row of grid) {
    lines.push(corner);
    lines.push(row.map(token => 'x' + token).join(''));
  }
  lines.push(corner);
  const w = new World({ lines });
  w.units.length = 0;
  return w;
}

function cmd(frame) { return frame; }
function ok(w, frame, message) {
  assert.strictEqual(w.applyCommand(cmd(frame)), true, message || `command ${frame.type || frame.id} must succeed`);
}
function freshUnit(w, typeId, owner, x, y) {
  const u = w.spawn(typeId, x, y, owner);
  u.hostedIn = null;
  return u;
}

// MoveTo / MoveFormation / numeric command ids.
{
  const w = makeWorld();
  const u = freshUnit(w, ID.HUMVEE, 0, 1.5, 1.5);
  ok(w, { type: 'MoveToCommand', playerId: 0, unitId: u.id, targetX: 2.5, targetY: 2.5 });
  assert.strictEqual(u.orderMode, 'guard');
  assert.strictEqual(u.guarding, true);
  assert.deepStrictEqual([u.guardX, u.guardY], [2.5, 2.5]);
  assert.strictEqual(u.rally, null);

  const decoded = decodeCommand(encodeCommand({
    type: 'MoveToCommand', playerId: 0, unitId: u.id, targetX: 3.5, targetY: 3.5,
  }));
  ok(w, { ...decoded, id: COMMAND_IDS.MoveToCommand });
  assert.deepStrictEqual([u.guardX, u.guardY], [3.5, 3.5]);
}

// Chinook: UnitType.isFlying() == flyHeight != 0. The airfield-built transport
// has Domain.Air/Layer.Upper but flyHeight 0, so the original treats it as a
// ground-hover unit -- deployed Chinooks must stay commandable and move at full
// range (no aircraft altitude clamp), exactly like DsfRuleset's chinnook.
{
  const w = makeWorld();
  const c = freshUnit(w, ID.CHINNOOK, 0, 1.5, 1.5);
  assert.strictEqual(UNIT_TYPES[c.typeId].flyHeight, 0);
  assert.strictEqual(UNIT_TYPES[c.typeId].domain, Domain.Air);
  ok(w, { type: 'MoveToCommand', playerId: 0, unitId: c.id, targetX: 3.5, targetY: 1.5 });
  assert.strictEqual(c.guarding, true);
  assert.deepStrictEqual([c.guardX, c.guardY], [3.5, 1.5],
    'Chinook moves to the exact target, not clamped to flyHeight 0');
}
{
  const w = makeWorld();
  const a = freshUnit(w, ID.HUMVEE, 0, 1.5, 1.5);
  const b = freshUnit(w, ID.HUMVEE, 0, 1.5, 2.5);
  ok(w, {
    type: 'MoveFormationCommand', playerId: 0, unitIds: [a.id, b.id],
    targetX: 1.5, targetY: 2.5,
  });
  assert.ok(a.guarding && b.guarding);
  assert.notStrictEqual(a.guardX, b.guardX, 'formation must offset the second unit');
}

// Target / attack / stop / auto.
{
  const w = makeWorld();
  const u = freshUnit(w, ID.HUMVEE, 0, 1.5, 1.5);
  const enemy = freshUnit(w, ID.HUMVEE, 1, 2.5, 1.5);
  ok(w, { type: 'TargetUnitCommand', playerId: 0, unitId: u.id, targetUnitId: enemy.id });
  assert.strictEqual(u.guardUnitId, enemy.id);
  assert.strictEqual(u.orderMode, 'guard');
  assert.strictEqual(u.rally, null);

  ok(w, { type: 'AttackUnitCommand', playerId: 0, unitId: u.id, targetUnitId: enemy.id });
  assert.strictEqual(u.orderMode, 'rally');
  assert.ok(u.rally, 'attack must set a return rally');

  ok(w, { type: 'StopCommand', playerId: 0, unitId: u.id });
  assert.strictEqual(u.orderMode, 'guard');
  assert.strictEqual(u.guarding, false);
  assert.strictEqual(u.rally, null);

  ok(w, { type: 'SetAutoCommand', playerId: 0, unitId: u.id });
  assert.strictEqual(u.orderMode, 'auto');
}
{
  const w = makeWorld();
  const u = freshUnit(w, ID.HUMVEE, 0, 1.5, 1.5);
  ok(w, { type: 'AttackGroundCommand', playerId: 0, unitId: u.id, targetX: 3.5, targetY: 3.5 });
  assert.strictEqual(u.orderMode, 'rally');
  assert.ok(u.rally);
  ok(w, { type: 'StopUnitsCommand', playerId: 0, unitIds: [u.id] });
  assert.strictEqual(u.guarding, false);
  assert.strictEqual(u.rally, null);
}
{
  const w = makeWorld();
  const army = [0, 1, 2, 3].map(i => freshUnit(w, ID.HUMVEE, 0, 1.5, 1.5 + i));
  const enemy = freshUnit(w, ID.HUMVEE, 1, 3.5, 2.5);
  ok(w, {
    type: 'TargetUnitUnitsCommand', playerId: 0,
    unitIds: army.map(u => u.id), targetUnitId: enemy.id,
  });
  assert.strictEqual(army.filter(u => u.guardUnitId === enemy.id).length, 3, 'only three units guard directly');
  assert.ok(army.some(u => u.guardUnitId === null && u.guarding), 'extra units move into formation');
}

// Hosted auto.
{
  const w = makeWorld();
  const carrier = freshUnit(w, ID.AIRFIELD, 0, 1.5, 1.5);
  const plane = freshUnit(w, ID.FIGHTER_PLANE, 0, 1.5, 1.5);
  plane.hostedIn = carrier.id;
  carrier.subUnits.push(plane.id);
  ok(w, { type: 'ToggleHostedAutoCommand', playerId: 0, unitId: carrier.id });
  assert.strictEqual(carrier.hostedAuto, true);
  assert.strictEqual(plane.orderMode, 'auto');
  ok(w, { type: 'ToggleHostedAutoCommand', playerId: 0, unitId: carrier.id });
  assert.strictEqual(carrier.hostedAuto, false);
  assert.strictEqual(plane.orderMode, 'guard');
}
{
  const w = makeWorld();
  const carriers = [0, 1].map(i => freshUnit(w, ID.AIRFIELD, 0, 1.5, 1.5 + i));
  ok(w, { type: 'ToggleHostedAutoGroupCommand', playerId: 0, unitIds: carriers.map(c => c.id) });
  assert.ok(carriers.every(c => c.hostedAuto));
}

// Build / cancel / rally points.
{
  const w = makeWorld();
  const base = freshUnit(w, ID.BASE_STATION, 0, 1.5, 1.5);
  ok(w, { type: 'BuildUnitCommand', playerId: 0, unitId: base.id, unitTypeId: ID.HUMVEE });
  const queued = w.units.find(u => u.hostedIn === base.id);
  assert.ok(queued, 'build must create a hosted unit');
  assert.strictEqual(queued.count, UNIT_TYPES[ID.HUMVEE].cost);
  assert.strictEqual(w.player(0).resources, 5000 - UNIT_TYPES[ID.HUMVEE].cost);
  ok(w, { type: 'CancelBuildCommand', playerId: 0, unitId: queued.id });
  assert.strictEqual(w.player(0).resources, 5000);
  assert.ok(!w.units.includes(queued), 'cancel must remove the queued unit');
  assert.ok(!base.subUnits.includes(queued.id));
}
{
  const w = makeWorld();
  const base = freshUnit(w, ID.BASE_STATION, 0, 1.5, 1.5);
  ok(w, { type: 'SetRallyPointCommand', playerId: 0, unitId: base.id, rallyX: 2.5, rallyY: 2.5 });
  assert.strictEqual(base.hasMoveTarget, true);
  assert.deepStrictEqual([base.moveX, base.moveY], [2.5, 2.5]);
  ok(w, { type: 'ClearRallyPointCommand', playerId: 0, unitId: base.id });
  assert.strictEqual(base.hasMoveTarget, false);
}

// Repair commands and the repair order actually docking/healing.
{
  const w = makeWorld();
  const base = freshUnit(w, ID.BASE_STATION, 0, 1.5, 1.5);
  const damaged = [0, 1].map(i => {
    const u = freshUnit(w, ID.HUMVEE, 0, 2.5, 1.5 + i);
    u.health = 500;
    return u;
  });
  ok(w, { type: 'RepairCommand', playerId: 0, unitId: damaged[0].id });
  assert.strictEqual(damaged[0].orderMode, 'repair');
  assert.strictEqual(damaged[0].guardUnitId, base.id);
  const other = freshUnit(w, ID.HUMVEE, 0, 2.5, 3.5);
  other.health = 400;
  ok(w, { type: 'RepairUnitsCommand', playerId: 0, unitIds: [other.id] });
  assert.strictEqual(other.orderMode, 'repair');

  damaged[0].x = base.x + 0.5; damaged[0].y = base.y;
  w.step();
  assert.strictEqual(damaged[0].hostedIn, base.id, 'repair order must dock into the facility');
  damaged[0].health = HEALTH_SCALE - 10;
  for (let i = 0; i < 12; i++) w.step();
  assert.strictEqual(damaged[0].health, HEALTH_SCALE, 'docked repair must restore full health');
  assert.strictEqual(damaged[0].hostedIn, null, 'unit must undock once repaired');
}

// Squad commands: FormSquadCommand -> assignSquad, AssignSquadCommand -> formSquad.
{
  const w = makeWorld();
  const squad = [0, 1].map(i => freshUnit(w, ID.HUMVEE, 0, 1.5, 1.5 + i));
  ok(w, { type: 'FormSquadCommand', playerId: 0, unitIds: squad.map(u => u.id) });
  assert.ok(squad.every(u => u.groupId !== null && u.groupId === squad[0].groupId));
  ok(w, { type: 'AssignSquadCommand', playerId: 0, groupId: 2, unitIds: squad.map(u => u.id) });
  assert.ok(squad.every(u => u.groupId === 2));
  ok(w, { type: 'LeaveSquadCommand', playerId: 0, unitId: squad[0].id });
  assert.strictEqual(squad[0].groupId, null);
  ok(w, { type: 'LeaveSquadUnitsCommand', playerId: 0, unitIds: squad.map(u => u.id) });
  assert.ok(squad.every(u => u.groupId === null));
}

// Chinook transport capacity: four ground units fit, a fifth is refused.
{
  const w = makeWorld();
  const c = freshUnit(w, ID.CHINNOOK, 0, 2.5, 2.5);
  assert.strictEqual(UNIT_TYPES[c.typeId].capacity, 4, 'Chinook must carry four units');
  for (let i = 0; i < 5; i++) {
    const u = freshUnit(w, ID.HUMVEE, 0, 1.5 + i * 0.2, 1.5);
    assert.strictEqual(canEmbark(c, u), i < 4, `embark slot ${i}`);
    if (i < 4) { u.hostedIn = c.id; u.x = c.x; u.y = c.y; c.subUnits.push(u.id); }
  }
  assert.strictEqual(c.subUnits.length, 4);
}

// A transported unit selected from the carrier slot must accept a map move
// order even when its host tile has no ground render position (Chinook over
// water), then undock and head toward the destination.
{
  const w = makeWorld();
  const c = freshUnit(w, ID.CHINNOOK, 0, 2.5, 1.5);
  const h = freshUnit(w, ID.HUMVEE, 0, 2.5, 1.5);
  h.hostedIn = c.id;
  h.health = HEALTH_SCALE;
  c.subUnits.push(h.id);
  w.pathfinder.renderPositions[w.pathfinder.idx(2, 1)] = null; // no ground render at host tile
  assert.strictEqual(w.hasPathToPosition(h, 3.5, 3.5), false);
  const initialDist = Math.hypot(h.x - 3.5, h.y - 3.5);
  ok(w, { type: 'MoveToCommand', playerId: 0, unitId: h.id, targetX: 3.5, targetY: 3.5 });
  assert.deepStrictEqual([h.guardX, h.guardY], [3.5, 3.5]);
  for (let i = 0; i < 120; i++) w.step();
  assert.strictEqual(h.hostedIn, null, 'transported unit must leave the Chinook');
  assert.strictEqual(c.subUnits.length, 0);
  assert.ok(Math.hypot(h.x - 3.5, h.y - 3.5) < initialDist - 0.5,
    'transported unit must move toward the ordered destination');
}

// A finished unit deployed from a base and ordered to a nearby ground point
// must stay out of the base. Arrival used to re-embark into ANY friendly host in
// range, so a destination within ~2 tiles of the producer snapped the unit back
// into its build slot and every repeat order to that spot looped for ever.
{
  const w = makeWorld();
  const base = freshUnit(w, ID.BASE_STATION, 0, 1.5, 1.5);
  const h = freshUnit(w, ID.HUMVEE, 0, base.x, base.y);
  h.hostedIn = base.id;
  h.count = 0;
  base.subUnits.push(h.id);
  ok(w, { type: 'MoveToCommand', playerId: 0, unitId: h.id, targetX: 2.6, targetY: 2.6 });
  for (let i = 0; i < 90; i++) w.step();
  const deployed = w.unitById(h.id);
  assert.strictEqual(deployed.hostedIn, null,
    'a ground move near the producer must not snap the unit back into the base');
  assert.strictEqual(base.subUnits.includes(h.id), false,
    'the build-panel slot must stay free after deployment');
  assert.ok(Math.hypot(deployed.x - base.x, deployed.y - base.y) > 0.5,
    'the deployed unit must remain on the map');
}

// Explicit unit orders may still dock into immobile hosts: aircraft returning
// to their airfield rely on the return rally target to land again.
{
  const w = makeWorld();
  const field = freshUnit(w, ID.AIRFIELD, 0, 1.5, 1.5);
  const plane = freshUnit(w, ID.FIGHTER_PLANE, 0, 2.5, 2.5);
  Commander.setRallyToUnit(plane, field);
  Commander.guardUnit(plane, field);
  for (let i = 0; i < 120; i++) w.step();
  assert.strictEqual(plane.hostedIn, field.id,
    'an aircraft with an explicit return rally must land back in its airfield');
}

console.log('COMMAND_OK 21 dispatch move formation target attack stop auto build cancel rally repair squad chinook4 docked-move no-redock airfield-return');
