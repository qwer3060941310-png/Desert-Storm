// Simulation feature gate: projectiles, fog-of-war and player statistics.
const assert = require('assert');
const { World } = require('../js/world.js');
const { ID, UNIT_TYPES, AMMO, MAX_SUB_PROJECTILES, HEALTH_SCALE } = require('../js/data.js');

const NATIONS = ['USA', 'IRAQ', 'FRANCE'];
const OVERRIDES = {
  A0: 'BASE_STATION', G0: 'HUMVEE', I0: 'BATTLE_TANK',
  P0: 'GUNBOAT', Q0: 'SUBMARINE', H0: 'GENERAL',
};

function makeWorld(goal, teams) {
  const w = 8, h = 8;
  const lines = [
    'dsf', 'setup:', `size = ${w}x${h}`, 'name = Feature Test',
    `goal = ${goal || 'CAPTURE_FLAG(600, 0:0)'}`, 'time_limit = ', 'nations:',
    ...(teams || ['N/A', 'N/A', 'N/A']).map((team, i) => `${i} = ${NATIONS[i]} ${team} 5000 300 YES NO 0`),
    'units:', ...Object.keys(OVERRIDES).map(k => `${k} = ${OVERRIDES[k]}`), 'map:',
  ];
  const corner = 'x'.repeat(w + 1);
  for (let y = 0; y < h; y++) {
    lines.push(corner);
    lines.push(Array.from({ length: w }, () => 'x---').join(''));
  }
  lines.push(corner);
  const world = new World({ lines });
  world.units.length = 0;
  return world;
}
function fresh(w, typeId, owner, x, y) { return w.spawn(typeId, x, y, owner); }

// Ammo table mirrors AmmoType.java.
assert.deepStrictEqual(AMMO.map(a => a.key), ['BULLETS', 'SHELL', 'MISSILE', 'CANNONBALL', 'TORPEDO']);
assert.strictEqual(AMMO[0].speed, 5);
assert.strictEqual(AMMO[2].subProjectiles, 10);
assert.strictEqual(AMMO[4].turnRate, Math.PI / 2);
assert.strictEqual(MAX_SUB_PROJECTILES, 10);

// Volley flies before damage; stats are written only on impact.
{
  const w = makeWorld();
  const shooter = fresh(w, ID.BATTLE_TANK, 0, 1.5, 1.5);
  const target = fresh(w, ID.HUMVEE, 1, 3.5, 1.5);
  shooter.angle = 0;
  w.fireVolley(shooter, target);
  assert.strictEqual(shooter.volleyActive, true);
  assert.strictEqual(shooter.volley.projectiles.length, MAX_SUB_PROJECTILES);
  assert.strictEqual(shooter.volley.ammo, 1, 'battle tank uses SHELL ammo');
  assert.strictEqual(target.health, HEALTH_SCALE);

  w.step();
  assert.strictEqual(target.health, HEALTH_SCALE, 'damage must wait for projectile impact');
  assert.ok(shooter.volley.intensity > 0, 'projectile must advance each tick');
  for (let i = 0; i < 30 && shooter.volleyActive; i++) w.step();
  assert.ok(target.health < HEALTH_SCALE, 'projectile must eventually hit');
  assert.strictEqual(shooter.volleyActive, false);
  assert.ok(w.player(0).stats.damageInflicted > 0);
  assert.ok(w.player(1).stats.damageReceived > 0);
}

// Submerged targets switch the volley to torpedoes.
{
  const w = makeWorld();
  const shooter = fresh(w, ID.GUNBOAT, 0, 1.5, 1.5);
  const sub = fresh(w, ID.SUBMARINE, 1, 3.5, 1.5);
  w.fireVolley(shooter, sub);
  assert.strictEqual(shooter.volley.ammo, 4, 'submerged target must use TORPEDO ammo');
}

// FOW: corner grid, explored memory for structures, throttled update entry point.
{
  const w = makeWorld('CAPTURE_FLAG(600, 0:0)', ['N/A', 'N/A', 'N/A']);
  const p0 = w.player(0);
  const general = fresh(w, ID.GENERAL, 0, 2.5, 2.5);
  p0.fog = true;
  p0.explore = true;
  p0.fogOfWar.setAllExplored(0);
  p0.fogOfWar.setAllVisible(0);
  w.updateFogOfWar(p0);
  assert.strictEqual(p0.fogOfWar.explored.length, (w.width + 1) * (w.height + 1));
  assert.strictEqual(p0.fogOfWar.isExplored(2, 2), true);
  assert.strictEqual(p0.fogOfWar.isExplored(7, 7), false);

  const nearMobile = fresh(w, ID.HUMVEE, 1, 3.5, 2.5);
  const farMobile = fresh(w, ID.HUMVEE, 1, 7.5, 7.5);
  const farBase = fresh(w, ID.BASE_STATION, 1, 7.5, 7.5);
  assert.strictEqual(w.isUnitVisible(p0, nearMobile), true);
  assert.strictEqual(w.isUnitVisible(p0, farMobile), false);

  p0.fogOfWar.setExplored(7, 7, 1);
  assert.strictEqual(w.isUnitVisible(p0, farMobile), false, 'mobile units need current visibility');
  assert.strictEqual(w.isUnitVisible(p0, farBase), true, 'structures persist in explored memory');

  // fog disabled => update must not clear the all-visible grid
  p0.fog = false;
  p0.fogOfWar.setAllVisible(1);
  w.updateFogOfWar(p0);
  assert.strictEqual(p0.fogOfWar.isVisible(7, 7), true);
  assert.ok(general);
}

// Capture and destruction statistics.
{
  const w = makeWorld();
  const base = fresh(w, ID.BASE_STATION, 1, 3.5, 3.5);
  const capturer = fresh(w, ID.HUMVEE, 0, 4.0, 3.5);
  w.resolveArrival(capturer);
  assert.strictEqual(base.owner, 0);
  assert.strictEqual(w.player(0).stats.basesCaptured, 1);

  const tank = fresh(w, ID.BATTLE_TANK, 0, 1.5, 1.5);
  const victim = fresh(w, ID.HUMVEE, 1, 2.5, 1.5);
  victim.health = 1;
  w.resolveAttack(tank, victim);
  assert.strictEqual(w.player(0).stats.destroyedUnits, 1);
  assert.strictEqual(w.player(1).stats.lostUnits, 1);
  assert.ok(w.player(0).stats.damageInflicted >= 1);
}

console.log('SIMFEATURE_OK ammo volley torpedo fog memory stats');
