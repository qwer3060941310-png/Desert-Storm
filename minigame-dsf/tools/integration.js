// Integration check: construct the full Game with a fake canvas + raf, drive
// pointer input and several frames, ensure no exceptions.
const assert = require('assert');
const { Game } = require('../js/game.js');
const { UNIT_TYPES, ID, Ammo } = require('../js/data.js');

const ctxStub = new Proxy({}, {
  get(t, k) {
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const canvas = { width: 1280, height: 720, getContext: () => ctxStub };

let queued = null;
const raf = (fn) => { queued = fn; };
const game = new Game(canvas, raf);
console.log('constructed: units', game.world.units.length, 'ai', game.ai.length, 'selected', game.renderer.selected.size);
assert.ok(game.world.units.length > 0, 'world must contain units');
assert.ok(game.ai.length > 0, 'AI controllers must be created');
assert.strictEqual(game.renderer.selected.size, 0, 'no pre-selected units: panel opens on tap only');

// simulate a few pointer interactions without a real frame loop
game.pointerDown(640, 360);
game.pointerUp(640, 360);
game.selectAllMilitary();
console.log('after tap selected', game.renderer.selected.size);
assert.ok(game.renderer.selected.size > 0, 'explicit select-all still selects the army');

// GameScreen.handleInput(): choosing a target closes the unit selection.
game.setState('playing');
const mover = game.world.units.find(u => u.owner === 0 && UNIT_TYPES[u.typeId].speed > 0);
game.renderer.selected = new Set([mover.id]);
game.hud.draw(game.world);
assert.strictEqual(game.hud.panel, 'single', 'panel opens for the selected unit');
game.pointerDown(640, 360);
game.pointerUp(640, 360);
assert.strictEqual(game.renderer.selected.size, 0, 'selection closes after the move target is picked');
assert.strictEqual(game.hud.groupExpanded, false, 'group bar collapses with the selection');
game.hud.draw(game.world);
assert.strictEqual(game.hud.panel, null, 'selection panel closes after the order');

// drive 10 manual ticks through the same path as the loop
for (let i = 0; i < 10; i++) {
  game.world.step();
  for (const a of game.ai) a.update();
}
game.renderer.render(game.world);
assert.strictEqual(game.world.tick, 10, 'ten manual ticks must advance the world');
assert.ok(game.world.time > 0, 'world time must advance');

// GameScreen.drawUnitMoveTargetMarker(): rally points show the animated
// 8-frame 48x80 flag strip at (frame*48, 1040) of texture_units.png.
const blits = [];
ctxStub.drawImage = (img, sx, sy, sw, sh) => blits.push({ sx, sy, sw, sh });
const base = game.world.units.find(u => u.owner === 0 && UNIT_TYPES[u.typeId].speed === 0);
base.hasMoveTarget = true;
base.moveX = 20.5; base.moveY = 20.5;
game.renderer.assets = { images: { 'texture_units.png': {} } };
game.renderer.render(game.world);
const flagFrame = Math.floor(game.world.time * 1000 / 100) % 8;
assert.ok(blits.some(b => b.sy === 1040 && b.sw === 48 && b.sh === 80 && b.sx === flagFrame * 48),
  'rally point draws the original animated flag strip');
base.hasMoveTarget = false;
blits.length = 0;
game.renderer.render(game.world);
assert.ok(!blits.some(b => b.sy === 1040 && b.sw === 48 && b.sh === 80),
  'no rally flag after the rally point is cleared');

// --- GameScreen: MissionTerminated -> ScoreDialog after 2s -> ExitToMenu ---
game.start(0);
assert.strictEqual(typeof queued, 'function', 'frame loop is captured');
game.setState('playing');
game.session = 'skirmish';
game._sessionResolved = false;
game.world.gameOver = { winnerIds: [0] };
const frame = (t) => { const fn = queued; fn(t); };
frame(0);
assert.ok(game.sessionMessage, 'finishSession produced the outcome message');
assert.strictEqual(game.hud.scoreOpen, false, 'VICTORY banner is shown first');
frame(1000);
frame(1999);
assert.strictEqual(game.hud.scoreOpen, false, 'still spectating before 2 seconds');
frame(2000);
assert.strictEqual(game.hud.scoreOpen, true, 'score dialog opens automatically after 2s');
game.hud.draw(game.world);
assert.ok(!game.hud.widgets.some(w => w.comp === 'result'), 'no clickable menu under VICTORY');
const okButton = game.hud.widgets.find(w => w.comp === 'score');
assert.ok(okButton, 'score dialog exposes the OK button');
assert.strictEqual(game.handleHudAction(game.hud.action(okButton, game.world)), true);
assert.strictEqual(game.state, 'menu', 'OK exits the match and returns to the game hall');
game.stop();

// --- full-canvas terrain: the ocean must continue past the map edges ---
game.setState('playing');
game.renderer.cameraX = 1;
game.renderer.cameraY = 1;
game.zoomTo(1);
const vb = game.renderer.visibleTileBounds();
assert.ok(vb.minX < 0 && vb.minY < 0, 'visible tile range extends beyond the map edge');
game.zoomTo(0.5);
const vbOut = game.renderer.visibleTileBounds();
assert.ok(vbOut.maxX - vbOut.minX > vb.maxX - vb.minX,
  'zooming out widens the visible tile range');
game.zoomTo(1);
const terrainBlits = [];
game.renderer.assets = { ready: true, images: { 'texture_tiles.png': {}, 'texture_units.png': {} } };
ctxStub.drawImage = (img, sx, sy, sw, sh, dx, dy, dw, dh) => {
  if (sw === 128 && sh === 64 && sy <= 320 && dw === game.renderer.scale) {
    terrainBlits.push({ sx, sy, dx, dy, dw, dh });
  }
};
const coverageAt = (zoom) => {
  game.zoomTo(zoom);
  terrainBlits.length = 0;
  game.renderer.render(game.world);
  const tw = game.renderer.scale, th = game.renderer.scale / 2;
  const diamondContains = (b, px, py) =>
    Math.abs(px - (b.dx + tw / 2)) / (tw / 2) + Math.abs(py - (b.dy + th / 2)) / (th / 2) <= 1.02;
  let uncovered = 0, samples = 0;
  for (let py = 10; py < canvas.height; py += 20) {
    for (let px = 10; px < canvas.width; px += 20) {
      samples++;
      if (!terrainBlits.some(b => diamondContains(b, px, py))) uncovered++;
    }
  }
  assert.strictEqual(uncovered, 0,
    `every sampled screen pixel must be covered at zoom ${zoom} (${samples} samples)`);
};
coverageAt(1);
coverageAt(0.5);
game.zoomTo(1);
terrainBlits.length = 0;
game.renderer.render(game.world);
assert.ok(terrainBlits.some(b => b.sy === 320 && b.dx < 0 && b.dy < 200),
  'deep-water tiles fill the area above/left of the map corner');
assert.ok(terrainBlits.some(b => b.sy === 320 && b.dx > canvas.width / 2),
  'deep-water tiles also fill the right-hand edge');

// --- GameScreen.drawVolley(): ammo strips, layer order, hit / destruction effects ---
const unitAtlas = {};
game.renderer.assets = { ready: true, images: { 'texture_units.png': unitAtlas } };
game.renderer.hud = null;
game.renderer.cameraX = 11; game.renderer.cameraY = 10.5;
game.renderer.renderDetails = true;
const frames = [];
ctxStub.drawImage = (img, u, v, w, h) => frames.push({ img, u, v, w, h });
const has = (pred) => frames.some(pred);
const at = (pred) => frames.findIndex(pred);

const world = game.world;
world.units.length = 0;
world.unitsByTile = null;
const p0 = world.player(0);
p0.fogOfWar.setAllVisible(1); p0.fogOfWar.setAllExplored(1);
let fired = 0;
world.on('onVolleyFired', () => fired++);
const heli = world.spawn(ID.HELICOPTER, 10.5, 10.5, 0);
const victim = world.spawn(ID.BATTLE_TANK, 12.5, 10.5, 1);
const sub = world.spawn(ID.SUBMARINE, 9.5, 10.5, -1);
world.fireVolley(heli, victim);
world.fireVolley(sub, victim);
assert.ok(fired === 2, 'onVolleyFired is emitted for each shot (projectile sound)');
assert.strictEqual(heli.volley.ammo, Ammo.Missile, 'helicopter fires missiles');
assert.strictEqual(sub.volley.ammo, Ammo.Torpedo, 'submerged target draws torpedoes');
heli.volley.intensity = 1; sub.volley.intensity = 1; // past the 0.35 visibility threshold

const redraw = () => { frames.length = 0; game.renderer.render(world); };
redraw();
const missile = (f) => f.v === 896 && f.w === 64 && f.h === 32 && f.u % 64 === 0;
const torpedo = (f) => f.v === 1328 && f.w === 64 && f.h === 32;
const baseBadge = (f) => f.u === 416 && f.v === 1168 && f.w === 32 && f.h === 16;
victim.rank = 3;
redraw();
assert.ok(has(missile), 'helicopter missile draws the 64x32 directional strip at v=896');
assert.ok(has(torpedo), 'torpedo draws the 64x32 strip at v=1328');
assert.ok(has(baseBadge), 'base-layer unit is drawn between the two volley passes');
assert.ok(at(torpedo) < at(baseBadge) && at(baseBadge) < at(missile),
  'torpedoes render after the under layer, other volleys after the base layer');

// All five AmmoType frame strips are hard-coded in GameScreen.drawVolley().
for (const [ammo, pred, label] of [
  [Ammo.Bullets, f => f.u === 160 && f.v === 1280 && f.w === 16, 'bullets'],
  [Ammo.Shell, f => f.v === 1152 && f.w === 16 && f.h === 16, 'tank shell'],
  [Ammo.Cannonball, f => f.v === 1296 && f.u >= 256 && f.u <= 304 && f.w === 16, 'cannonball'],
]) {
  heli.volley.ammo = ammo;
  redraw();
  assert.ok(has(pred), `${label} uses its original atlas strip`);
}
heli.volley.ammo = Ammo.Missile;

// Missile exhaust: world.js spawns the sub-projectiles, render.js draws the trail.
world.gameOver = null; // the result-flow check above leaves the world finished
world.step();
redraw();
assert.ok(heli.volley.projectiles[0].active, 'stepVolleys spawns missile sub-projectiles');
assert.ok(has(f => f.v === 1312 && f.w === 16 && f.h === 16), 'missile exhaust trail is drawn');

// Hit reaction: 80x64 impact strip + shake, and a 96x96 destruction explosion.
victim.effects = 1.5;
redraw();
assert.ok(has(f => f.v === 1072 && f.w === 80 && f.h === 64), 'hit draws the 80x64 impact strip');
victim.health = 0;
victim.effects = 1.4;
redraw();
assert.ok(has(f => (f.v === 1232 || f.v === 1136) && f.w === 96 && f.h === 96),
  'destroyed unit draws the 96x96 explosion strip until the effect ends');
victim.effects = 0;
redraw();
assert.ok(!has(f => f.w === 96 && f.h === 96), 'explosion stops when the effect timer expires');

// --- selection markers and the move-destination marker ---
// GameScreen.drawUnitSelectionAndOrders(): immobile units use the white
// 160x80 ring (1152 + i%4*160, 1024), mobile units the red 96x48 ring
// (768 + n*96, 1024). The destination uses the red shutter marker.
const baseUnit = world.spawn(ID.BASE_STATION, 8.5, 8.5, 0);
const tank = world.spawn(ID.BATTLE_TANK, 14.5, 14.5, 0);
const landNear = (cx, cy) => {
  for (let r = Math.max(0, cy - 3); r < Math.min(world.height, cy + 4); r++) {
    for (let c = Math.max(0, cx - 3); c < Math.min(world.width, cx + 4); c++) {
      if (world.grid.canDomainEnter(0, c, r)) return [c + 0.5, r + 0.5];
    }
  }
  return null;
};
const tankTile = landNear(14, 14) || landNear(11, 10);
assert.ok(tankTile, 'the test map has land near the camera');
tank.x = tankTile[0]; tank.y = tankTile[1];
game.renderer.selected = new Set([baseUnit.id]);
frames.length = 0;
redraw();
const whiteRing = frames.find(f => f.v === 1024 && f.w === 160 && f.h === 80
  && f.u >= 1152 && f.u < 1152 + 4 * 160 && (f.u - 1152) % 160 === 0);
assert.ok(whiteRing, 'selected base uses the white 160x80 selection ring');
game.renderer.selected = new Set([tank.id]);
frames.length = 0;
redraw();
const redRing = frames.find(f => f.v === 1024 && f.w === 96 && f.h === 48
  && f.u >= 768 && f.u < 768 + 4 * 96 && (f.u - 768) % 96 === 0);
assert.ok(redRing, 'selected mobile unit uses the red 96x48 selection ring');
game.renderer.selected.clear();

// The destination marker is drawn as canvas paths (the retail atlas copy does
// not ship that sprite), so its colour is recorded from the 2D context.
const redStrokes = [];
ctxStub.strokeStyle = '';
ctxStub.ellipse = function (x, y, rx, ry) {
  if (this.strokeStyle === '#fc0024') redStrokes.push({ x, y, rx, ry });
};
const markerBefore = redStrokes.length;
redraw();
assert.strictEqual(redStrokes.length, markerBefore, 'no destination marker while nobody moves');
let dest = null;
for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [2, 0]]) {
  const p = world.findReachablePoint(tank, tank.x + dx, tank.y + dy);
  if (p && (Math.abs(p[0] - tank.x) > 0.01 || Math.abs(p[1] - tank.y) > 0.01)) { dest = p; break; }
}
assert.ok(dest, 'the tank has a reachable neighbour to move to');
assert.strictEqual(world.applyCommand({ playerId: 0, type: 'MoveToCommand',
  unitId: tank.id, targetX: dest[0], targetY: dest[1] }), true);
assert.ok(tank.guarding, 'the move order sets the guard position');
redraw();
assert.ok(redStrokes.length >= markerBefore + 4, 'the move destination draws the red shutter marker');
const shutter = redStrokes[redStrokes.length - 1];
assert.ok(shutter.rx > shutter.ry, 'the shutter marker is a wide ellipse (one tile)');

game.renderer.hud = game.hud;

console.log('INTEGRATION_OK tick', game.world.tick, 'time', game.world.time.toFixed(2), 'resultFlow fullMap volleys effects markers');
