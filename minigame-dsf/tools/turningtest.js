// Regression gate for unit turning: Direction.getIndex() state, left/right
// turns, continuous turns and turning while the unit is already moving.
const assert = require('assert');
const { World } = require('../js/world.js');
const { DIRECTIONS, directionFromAngle, ID } = require('../js/data.js');

// Direction.values() order in Java is E,NE,N,NW,W,SW,S,SE; getIndex() is
// (ordinal + 1) & 7 and getDx() decides GameScreen.drawSpriteMirrored().
const JAVA_INDEX = [1, 2, 3, 4, 5, 6, 7, 0];
const JAVA_DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DIR_ANGLE = DIRECTIONS.map(d => (d.angle > Math.PI + 1e-6 ? d.angle - 2 * Math.PI : d.angle));

function makeWorld() {
  const EMPTY = Array.from({ length: 8 }, () => Array(6).fill('---'));
  const lines = [
    'dsf', 'setup:', 'size = 6x8', 'name = Turning Test',
    'goal = SUPREMACY(70)', 'time_limit = ', 'nations:',
    '0 = USA N/A 5000 300 YES NO 0', '1 = IRAQ N/A 5000 300 YES NO 0',
    'units:', 'map:',
  ];
  const corner = 'xxxxxxx';
  for (const row of EMPTY) {
    lines.push(corner);
    lines.push(row.map(token => 'x' + token).join(''));
  }
  lines.push(corner);
  const w = new World({ lines });
  w.units.length = 0;
  w.mode.isGameOver = () => false;
  return w;
}

function heading(u) { return { x: Math.cos(u.angle), y: Math.sin(u.angle) }; }
function angleDiff(a, b) {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

// 1. angle -> sprite-table column must be getIndex(), not the enum ordinal.
for (let i = 0; i < 8; i++) {
  const ordinal = (Math.round(DIR_ANGLE[i] * 4 / Math.PI) + 8) & 7;
  assert.strictEqual(JAVA_INDEX[ordinal], DIRECTIONS[i].index,
    `${DIRECTIONS[i].key}: Java ordinal -> getIndex()`);
  assert.strictEqual(directionFromAngle(DIR_ANGLE[i]), DIRECTIONS[i].index,
    `${DIRECTIONS[i].key}: angle must select its own cfg column`);
  assert.strictEqual(DIRECTIONS[DIRECTIONS[i].index].dx, JAVA_DX[ordinal],
    `${DIRECTIONS[i].key}: mirrored (getDx()<0) half must stay correct`);
}
// Wrapped / accumulated angles must quantize identically (setAngle stores raw angles).
for (let i = 0; i < 8; i++) {
  const base = directionFromAngle(DIR_ANGLE[i]);
  for (const extra of [-4 * Math.PI, -2 * Math.PI, 2 * Math.PI, 4 * Math.PI]) {
    assert.strictEqual(directionFromAngle(DIR_ANGLE[i] + extra), base, 'angle wrap keeps the column');
  }
}

// Drive one unit through a sequence of orders; return per-tick observations.
function trace(startAngle, dirs, ticksPerLeg) {
  const w = makeWorld();
  const u = w.spawn(ID.HUMVEE, 3.5, 4.5, 0, startAngle);
  const frames = [];
  for (const i of dirs) {
    const a = DIR_ANGLE[i];
    assert.strictEqual(w.applyCommand({
      type: 'MoveToCommand', playerId: 0, unitId: u.id,
      targetX: 3.5 + Math.cos(a) * 2.6, targetY: 4.5 + Math.sin(a) * 2.6,
    }), true, `move order ${DIRECTIONS[i].key} accepted`);
    for (let k = 0; k < ticksPerLeg; k++) {
      const px = u.x, py = u.y;
      w.step();
      const dx = u.x - px, dy = u.y - py;
      frames.push({ leg: i, x: u.x, y: u.y, angle: u.angle, dir: u.dir,
        moveAngle: Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : null,
        moved: Math.hypot(dx, dy) });
    }
  }
  return { w, u, frames };
}

// 2. Left turn (E -> N, counterclockwise) and right turn (E -> S, clockwise).
{
  const left = trace(0, [3], 40);
  const right = trace(0, [7], 40);
  assert.ok(left.frames.every(f => f.dir === directionFromAngle(f.angle)),
    'left turn keeps angle and direction in one state');
  assert.ok(right.frames.every(f => f.dir === directionFromAngle(f.angle)),
    'right turn keeps angle and direction in one state');
  assert.ok(left.frames.every((f, i, a) => i === 0 || f.angle >= a[i - 1].angle - 1e-6),
    'left turn increases the angle');
  assert.ok(right.frames.every((f, i, a) => i === 0 || f.angle <= a[i - 1].angle + 1e-6),
    'right turn decreases the angle');
  assert.strictEqual(left.u.dir, 3, 'left turn ends facing N (column 3)');
  assert.strictEqual(right.u.dir, 7, 'right turn ends facing S (column 7)');
  assert.ok(Math.abs(angleDiff(left.u.angle, Math.PI / 2)) < 0.1, 'left turn angle converges to PI/2');
  assert.ok(Math.abs(angleDiff(right.u.angle, -Math.PI / 2)) < 0.1, 'right turn angle converges to -PI/2');
  assert.ok([...new Set(left.frames.map(f => f.dir))].includes(2), 'left turn passes through NE');
  assert.ok([...new Set(right.frames.map(f => f.dir))].includes(0), 'right turn passes through SE');
}

// 3. Continuous turns in both directions, including a full 180-degree reversal.
{
  const seq = trace(0, [3, 5, 7, 1, 5, 1], 32);
  assert.ok(seq.frames.every(f => f.dir === directionFromAngle(f.angle)),
    'continuous turns never desynchronize the direction state');
  for (const leg of [3, 5, 7, 1]) {
    const last = seq.frames.filter(f => f.leg === leg).pop();
    assert.strictEqual(last.dir, leg, `leg ${DIRECTIONS[leg].key} ends in its own sprite column`);
    assert.ok(Math.abs(angleDiff(last.angle, DIR_ANGLE[leg])) < 0.4,
      `leg ${DIRECTIONS[leg].key} converges to its heading`);
  }
  const reversed = seq.frames.filter(f => f.leg === 5 && f.moved > 1e-4);
  assert.ok(reversed.some(f => Math.cos(angleDiff(f.moveAngle, f.angle)) > 0.9),
    'after a 180-degree reversal the heading follows the movement direction');
}

// 4. Turning while moving: all eight directions, no backwards-facing step.
{
  for (let i = 0; i < 8; i++) {
    const { u, frames } = trace(0, [i], 40);
    assert.strictEqual(u.dir, i, `${DIRECTIONS[i].key}: final cfg column`);
    assert.ok(frames.every(f => f.dir === directionFromAngle(f.angle)),
      `${DIRECTIONS[i].key}: angle/dir stay in sync while moving`);
    const moving = frames.filter(f => f.moved > 1e-4);
    assert.ok(moving.length > 10, `${DIRECTIONS[i].key}: unit actually moves`);
    // Java turns at 2*PI rad/s (12 deg/tick), so at most 15 ticks of a 180
    // degree reversal can look sideways; after that the facing must lead.
    const aligned = moving.slice(Math.min(16, moving.length));
    assert.ok(aligned.every(f => Math.cos(angleDiff(f.moveAngle, f.angle)) > 0),
      `${DIRECTIONS[i].key}: no backwards-facing movement once turned`);
    assert.strictEqual(aligned[aligned.length - 1].dir, directionFromAngle(aligned[aligned.length - 1].moveAngle),
      `${DIRECTIONS[i].key}: sprite column matches the movement direction`);
    const h = heading(u);
    assert.ok(Math.cos(angleDiff(Math.atan2(h.y, h.x), DIR_ANGLE[i])) > 0.9,
      `${DIRECTIONS[i].key}: final angle matches the travel direction`);
  }
}

console.log('TURNING_OK indexMapping leftRight continuous turnWhileMoving noBackwards');
