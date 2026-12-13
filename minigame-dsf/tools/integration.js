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

// GameScreen.handleInput(): a successful map order keeps the selection so the
// destination marker is drawn immediately, and collapses the panels (Move
// scene) exactly like the original. Clicking another unit closes the marker.
game.setState('playing');
const mover = game.world.units.find(u => u.owner === 0 && UNIT_TYPES[u.typeId].speed > 0);
game.renderer.selected = new Set([mover.id]);
game.hud.draw(game.world);
assert.strictEqual(game.hud.panel, 'single', 'panel opens for the selected unit');
game.pointerDown(640, 360);
game.pointerUp(640, 360);
assert.strictEqual(game.renderer.selected.size, 1, 'ordered unit stays selected so its target marker shows');
assert.strictEqual(game.renderer.selected.has(mover.id), true, 'the marker belongs to the ordered unit');
assert.strictEqual(game.hud.groupExpanded, false, 'group bar collapses with the order');
game.hud.draw(game.world);
assert.strictEqual(game.hud.panel, null, 'order scene collapses the selection panel');
let chevrons = 0;
const originalChevrons = game.renderer.drawGuardChevrons;
game.renderer.drawGuardChevrons = function (...args) {
  chevrons++;
  return originalChevrons.apply(this, args);
};
game.renderer.render(game.world);
game.renderer.drawGuardChevrons = originalChevrons;
assert.ok(chevrons > 0, 'destination chevrons are drawn on the frame right after the order');
const other = game.world.units.find(u => u.owner === 0 && u.id !== mover.id
  && UNIT_TYPES[u.typeId].speed > 0 && !game.world.isDestroyed(u));
if (other) {
  game.renderer.selected = new Set([other.id]);
  game.hud.draw(game.world);
  assert.strictEqual(game.renderer.selected.has(mover.id), false,
    'selecting another unit closes the previous destination marker');
  assert.strictEqual(game.hud.panel, 'single', 'default scene reopens the panel for the new selection');
  let otherChevrons = 0;
  game.renderer.drawGuardChevrons = function (...args) {
    otherChevrons++;
    return originalChevrons.apply(this, args);
  };
  game.renderer.render(game.world);
  game.renderer.drawGuardChevrons = originalChevrons;
  assert.strictEqual(otherChevrons, 0,
    'no destination chevrons remain after another unit is selected');
}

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
const flagFrame = Math.floor(game.renderer.gameTimeMillis / 100) % 8;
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
ctxStub.drawImage = (img, u, v, w, h, dx, dy) => frames.push({ img, u, v, w, h, dx, dy });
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

// --- selection markers and the order markers ---
// GameScreen.drawUnitSelectionAndOrders(): immobile units use the white
// 160x80 ring (1152 + i%4*160, 1024), mobile units the white 96x48 ring
// (1408 + i%4*96, 1104). The order markers are only drawn for the selected
// units: the red ring on the guard position of a unit that is still walking
// to it, and the rotating arrows on the rally point of a building.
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
// GameScreen.render():2326 draws the mark BEFORE the base layer queue (:2347).
// Unit overlays (vertical 16x32 health bar at v=1216) are emitted from
// drawUnit(); the rings must precede them, otherwise the ellipse is painted
// over the sprite instead of sitting beneath the building/unit.
const unitOverlay = (f) => f.v === 1216 && f.w === 16 && f.h === 32;
assert.ok(has(unitOverlay), 'unit overlays are drawn');
assert.ok(frames.indexOf(whiteRing) < frames.findIndex(unitOverlay),
  'the building selection ring renders under the building sprite');
// The original drains sites from the same base queue as buildings (:2347),
// after the selection pass (:2326). Check the call order too: a site sprite
// such as a mountain or tree must cover the decal, not the other way round.
const passOrder = [];
const savedRingsPass = game.renderer.drawSelectionRings;
const savedMarkersPass = game.renderer.drawSelectionMarkers;
const savedSitesPass = game.renderer.drawSites;
game.renderer.drawSelectionRings = (...args) => { passOrder.push('rings'); return savedRingsPass.apply(game.renderer, args); };
game.renderer.drawSelectionMarkers = (...args) => { passOrder.push('markers'); return savedMarkersPass.apply(game.renderer, args); };
game.renderer.drawSites = (...args) => { passOrder.push('sites'); return savedSitesPass.apply(game.renderer, args); };
redraw();
assert.ok(passOrder.indexOf('rings') < passOrder.indexOf('sites'),
  'the building selection ring renders under site sprites such as mountains and trees');
assert.ok(passOrder.indexOf('markers') < passOrder.indexOf('sites'),
  'selection order marks render under site sprites too');
game.renderer.drawSelectionRings = savedRingsPass;
game.renderer.drawSelectionMarkers = savedMarkersPass;
game.renderer.drawSites = savedSitesPass;
game.renderer.selected = new Set([tank.id]);
frames.length = 0;
redraw();
const whiteUnitRing = frames.find(f => f.v === 1104 && f.w === 96 && f.h === 48
  && f.u >= 1408 && f.u < 1408 + 4 * 96 && (f.u - 1408) % 96 === 0);
assert.ok(whiteUnitRing, 'selected mobile unit uses the white 96x48 selection ring');
assert.ok(frames.indexOf(whiteUnitRing) < frames.findIndex(unitOverlay),
  'the mobile selection ring renders under the unit sprite');
assert.ok(!frames.some(f => f.v === 1024 && f.w === 96 && f.h === 48),
  'the red ring strip is reserved for the guard position');
// The original shows ONE selection ring (the atlas decal above). The former
// drawSelectionIndicators() added a second procedural ellipse + caret on top,
// so a selected mobile/building showed two circles. Selected own units must
// emit no on-top white ellipse; the red target mark for tapped enemies stays.
const selEllipses = [];
const prevEllipse = ctxStub.ellipse, prevFill = ctxStub.fill;
ctxStub.ellipse = (x, y, rx, ry) => {
  if (ctxStub.strokeStyle === '#ffffff') selEllipses.push({ x, y, rx, ry });
};
ctxStub.fill = () => {};
game.renderer.selected = new Set([tank.id]);
selEllipses.length = 0;
redraw();
assert.strictEqual(selEllipses.length, 0,
  'a selected mobile unit has no second on-top white ellipse');
game.renderer.selected = new Set([baseUnit.id]);
redraw();
assert.strictEqual(selEllipses.length, 0,
  'a selected building has no second on-top white ellipse');
ctxStub.ellipse = prevEllipse; ctxStub.fill = prevFill;
game.renderer.selected.clear();

// The guard position of a unit that is walking somewhere is marked with the
// animated red ring strip of the original atlas (768 + n*96, 1024), six frames
// every 160 ms. Like in the original it is only drawn for the selected unit.
const redRingAt = () => frames.find(f => f.v === 1024 && f.w === 96 && f.h === 48
  && f.u >= 768 && f.u < 768 + 4 * 96 && (f.u - 768) % 96 === 0);
frames.length = 0;
redraw();
assert.ok(!redRingAt(), 'no destination marker while nobody moves');
let dest = null;
for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [2, 0]]) {
  const p = world.findReachablePoint(tank, tank.x + dx, tank.y + dy);
  if (p && (Math.abs(p[0] - tank.x) > 0.01 || Math.abs(p[1] - tank.y) > 0.01)) { dest = p; break; }
}
assert.ok(dest, 'the tank has a reachable neighbour to move to');
assert.strictEqual(world.applyCommand({ playerId: 0, type: 'MoveToCommand',
  unitId: tank.id, targetX: dest[0], targetY: dest[1] }), true);
assert.ok(tank.guarding, 'the move order sets the guard position');
frames.length = 0;
redraw();
assert.ok(!redRingAt(), 'the guard position marker is only drawn for the selected unit');
game.renderer.selected = new Set([tank.id]);
frames.length = 0;
redraw();
assert.ok(redRingAt(), 'the selected unit shows the red ring on its destination');
// The strip is animated: the frame index cycles over the four atlas frames.
const seenFrames = new Set();
for (let i = 0; i < 8; i++) {
  game.renderer.gameTimeMillis += 160;
  frames.length = 0;
  redraw();
  const f = redRingAt();
  if (f) seenFrames.add(f.u);
}
assert.ok(seenFrames.size > 1, 'the destination marker animates over the atlas frames');

// GameScreen.render():2471-2498 overlays a second destination marker on every
// selected unit walking to a guard position: a column of orange downward
// chevrons at atlas (n*80, 768), six frames every 120ms, drawn 72 world pixels
// ABOVE the red ring. The shipping tropical atlas has submarines at that UV so
// the renderer reproduces the chevrons procedurally; assert the same footprint
// (80x64 at destX-41/destY-72), the selection gate and the animation are kept.
const chevronCalls = [];
const realChevrons = game.renderer.drawGuardChevrons.bind(game.renderer);
game.renderer.drawGuardChevrons = (sx, sy, z, frame) => {
  chevronCalls.push({ sx, sy, z, frame });
  return realChevrons(sx, sy, z, frame);
};
const destScreen = game.renderer.worldToScreen(tank.guardX, tank.guardY);
const destZ = game.renderer.scale / 128;
// Capture the orange triangles the renderer emits so the footprint can be
// checked even though that offset lives inside drawGuardChevrons().
const triPoints = [];
const realMoveTo = ctxStub.moveTo, realLineTo = ctxStub.lineTo, realFill = ctxStub.fill;
ctxStub.moveTo = (x, y) => { if (ctxStub.fillStyle === '#f16213') triPoints.push({ x, y }); };
ctxStub.lineTo = (x, y) => { if (ctxStub.fillStyle === '#f16213') triPoints.push({ x, y }); };
ctxStub.fill = () => {};
chevronCalls.length = 0;
redraw();
ctxStub.moveTo = realMoveTo; ctxStub.lineTo = realLineTo; ctxStub.fill = realFill;
assert.strictEqual(chevronCalls.length, 1, 'the selected mover draws one chevron strip');
assert.ok(Math.abs(chevronCalls[0].sx - destScreen[0]) < 0.01
  && Math.abs(chevronCalls[0].sy - destScreen[1]) < 0.01,
  'the chevron strip is centred on the destination, like the original marker');
// Three downward triangles (9 path points), centred (destX) and drawn above
// the destination (the original 80x64 sprite at destX-41 / destY-72).
assert.strictEqual(triPoints.length, 9, 'the chevron strip draws three triangles');
const centreX = (Math.min(...triPoints.map(p => p.x)) + Math.max(...triPoints.map(p => p.x))) / 2;
const maxY = Math.max(...triPoints.map(p => p.y));
assert.ok(Math.abs(centreX - (destScreen[0] - 1 * destZ)) < 0.5 && maxY < destScreen[1],
  'the chevrons sit above the red ring, centred on the destination');
game.renderer.selected.clear();
chevronCalls.length = 0;
redraw();
assert.strictEqual(chevronCalls.length, 0, 'unselected units draw no chevrons');
game.renderer.selected = new Set([tank.id]);
const seenChevrons = new Set();
for (let i = 0; i < 8; i++) {
  game.renderer.gameTimeMillis += 120;
  chevronCalls.length = 0;
  redraw();
  if (chevronCalls[0]) seenChevrons.add(chevronCalls[0].frame);
}
assert.ok(seenChevrons.size > 1, 'the chevron marker animates over six frames');

// The rally point of a selected building shows the rotating arrow sprite of
// the original atlas: eight frames of 64x32 played every 60 ms.
const rallyTile = landNear(9, 9) || landNear(10, 11);
assert.ok(rallyTile, 'the test map has land next to the base');
assert.strictEqual(world.applyCommand({ playerId: 0, type: 'SetRallyPointCommand',
  unitId: baseUnit.id, rallyX: rallyTile[0], rallyY: rallyTile[1] }), true);
assert.ok(baseUnit.hasMoveTarget, 'the rally point is stored on the building');
const arrowCells = [[256, 1120], [320, 1120], [320, 1264], [320, 1296],
  [384, 1200], [384, 1232], [384, 1264], [384, 1296]];
const arrowsAt = () => frames.find(f => f.w === 64 && f.h === 32
  && arrowCells.some(c => c[0] === f.u && c[1] === f.v));
game.renderer.selected = new Set([baseUnit.id]);
frames.length = 0;
redraw();
assert.ok(arrowsAt(), 'the selected base shows the rotating arrows on its rally point');
const seenArrows = new Set();
for (let i = 0; i < 8; i++) {
  game.renderer.gameTimeMillis += 60;
  frames.length = 0;
  redraw();
  const f = arrowsAt();
  if (f) seenArrows.add(f.u + ':' + f.v);
}
assert.ok(seenArrows.size > 1, 'the rally point marker animates over the atlas frames');
game.renderer.selected.clear();

// GameScreen.drawUnitSelectionAndOrders(): a mobile unit that is only
// hovered gets the yellow 96x48 ring (i%4*96, 1168). A selected unit keeps
// the white ring and is never marked as hovered.
const yellowRingAt = () => frames.find(f => f.v === 1168 && f.w === 96 && f.h === 48
  && f.u >= 0 && f.u < 4 * 96 && f.u % 96 === 0);
game.renderer.hovered = new Set([tank.id]);
frames.length = 0;
redraw();
assert.ok(yellowRingAt(), 'a hovered mobile unit shows the yellow 96x48 ring');
assert.ok(!frames.some(f => f.v === 1104 && f.w === 96 && f.h === 48),
  'the hovered unit is not marked with the white selection ring');
game.renderer.selected = new Set([tank.id]);
frames.length = 0;
redraw();
assert.ok(!yellowRingAt(), 'a selected unit is never marked with the yellow hover ring');
assert.ok(frames.some(f => f.v === 1104 && f.w === 96 && f.h === 48),
  'the selected unit keeps the white selection ring');
game.renderer.hovered.clear();
game.renderer.selected.clear();

// In rally order mode (attack-move) the original draws a dotted path of
// 16x16 arrows (144, 1280) from the rally position to the guard position.
const pathArrow = f => f.w === 16 && f.h === 16 && f.u === 144 && f.v === 1280;
let farDest = null;
for (const [dx, dy] of [[-3, 0], [0, -3], [-2, -2], [3, 1], [1, 3], [-4, 1]]) {
  const p = world.findReachablePoint(tank, tank.x + dx, tank.y + dy);
  if (p && Math.hypot(p[0] - tank.x, p[1] - tank.y) > 2.5) { farDest = p; break; }
}
assert.ok(farDest, 'the tank has a reachable destination far away for the order path');
assert.strictEqual(world.applyCommand({ playerId: 0, type: 'AttackGroundCommand',
  unitId: tank.id, targetX: farDest[0], targetY: farDest[1] }), true);
assert.strictEqual(tank.orderMode, 'rally', 'the attack-move puts the unit in rally order mode');
assert.ok(tank.rally, 'the attack-move records the rally position');
assert.ok(tank.guarding, 'the attack-move records the guard position');
game.renderer.selected = new Set([tank.id]);
frames.length = 0;
redraw();
assert.ok(frames.some(pathArrow), 'the rally order draws the dotted 16x16 path');
assert.ok(frames.filter(pathArrow).length > 1,
  'the dotted path repeats the 16x16 arrow along the route');
game.renderer.selected.clear();
frames.length = 0;
redraw();
assert.ok(!frames.some(pathArrow), 'the order path is only drawn for the selected unit');

// Unit.executeOrder(): the original swaps the rally and the guard position
// when the unit reaches the target of an attack-move, so the dotted path
// then shows the way back instead of the way to the target.
const swapHome = { x: tank.rally.x, y: tank.rally.y };
const swapTarget = { x: farDest[0], y: farDest[1] };
// the earlier mission-terminated check stops the simulation, restart it here
const savedGameOver = world.gameOver;
const savedMode = world.mode;
world.gameOver = null;
world.mode = null;
let swapTick = -1;
let prevRally = tank.rally ? `${tank.rally.x},${tank.rally.y}` : '';
for (let i = 0; i < 900 && swapTick < 0; i++) {
  world.step();
  const now = tank.rally ? `${tank.rally.x},${tank.rally.y}` : '';
  if (now !== prevRally) swapTick = i;
  prevRally = now;
}
world.gameOver = savedGameOver;
world.mode = savedMode;
assert.ok(swapTick >= 0, 'the attack-move unit reaches its target and executes the order');
assert.ok(Math.abs(tank.rally.x - swapTarget.x) < 1e-3 && Math.abs(tank.rally.y - swapTarget.y) < 1e-3,
  'the rally position becomes the target the unit has reached');
assert.ok(Math.abs(tank.guardX - swapHome.x) < 1e-3 && Math.abs(tank.guardY - swapHome.y) < 1e-3,
  'the guard position is swapped with the rally position, so the unit walks back');
// the dotted path now runs from the reached target back to the rally position
game.renderer.selected = new Set([tank.id]);
frames.length = 0;
redraw();
const pathFrames = frames.filter(pathArrow);
assert.ok(pathFrames.length > 1, 'the dotted path is still drawn after the swap');
const zoom = game.renderer.scale / 128;
const homeScreen = game.renderer.worldToScreen(swapHome.x, swapHome.y);
const targetScreen = game.renderer.worldToScreen(swapTarget.x, swapTarget.y);
assert.ok(pathFrames.some(f => Math.hypot(f.dx + 8 * zoom - targetScreen[0], f.dy + 8 * zoom - targetScreen[1]) < 40),
  'the dotted path starts at the target the unit has reached');
assert.ok(pathFrames.some(f => Math.hypot(f.dx + 8 * zoom - homeScreen[0], f.dy + 8 * zoom - homeScreen[1]) < 40),
  'the dotted path ends at the rally position the unit walks back to');
game.renderer.selected.clear();

// --- gameplay feedback: damage smoke, original hover ring, invalid click ---
const feedbackZ = game.renderer.scale / 128;
const human = world.player(0);
const savedFow = human && human.fogOfWar;
if (human) human.fogOfWar = null;
const neutral = world.spawn(ID.OILFIELD, 11.5, 10.5, -1);
game.renderer.cameraX = neutral.x;
game.renderer.cameraY = neutral.y;
const neutralScreen = game.renderer.worldToScreen(neutral.x, neutral.y);
const hoverRingAt = () => frames.find(f => f.v === 1024 && f.w === 160 && f.h === 80
  && f.u >= 1152 && f.u < 1152 + 4 * 160 && (f.u - 1152) % 160 === 0
  && Math.hypot(f.dx - (neutralScreen[0] - 80 * feedbackZ),
    f.dy - (neutralScreen[1] - 40 * feedbackZ)) < 1);
const smokeAtNeutral = () => {
  const lift = Math.trunc(UNIT_TYPES[ID.OILFIELD].moveFactor * 45);
  return frames.some(f => f.u === 1984 && f.v >= 1664 && f.v <= 1984 && f.w === 64 && f.h === 64
    && Math.hypot(f.dx - (neutralScreen[0] - 27 * feedbackZ),
      f.dy - (neutralScreen[1] - (87 + lift) * feedbackZ)) < 1);
};
redraw();
assert.ok(!smokeAtNeutral(), 'an uncaptured building at 0 health never smokes');
game.renderer.hovered = new Set([neutral.id]);
const savedClock = game.renderer.gameTimeMillis;
const hoverFrames = new Set();
for (let i = 0; i < 4; i++) {
  game.renderer.gameTimeMillis = i * 100;
  frames.length = 0;
  redraw();
  const f = hoverRingAt();
  if (f) hoverFrames.add(f.u);
}
assert.strictEqual(hoverFrames.size, 4, 'hovered building cycles 4 white-ring frames at 100ms');
game.renderer.hovered.clear();
game.renderer.gameTimeMillis = savedClock;
neutral.owner = 0; neutral.health = 400;
redraw();
assert.ok(smokeAtNeutral(), 'a captured building below 50% health smokes');
neutral.health = 600;
redraw();
assert.ok(!smokeAtNeutral(), 'a captured building at or above 50% health does not smoke');
neutral.owner = -1; neutral.health = 0;

const markerEllipses = [];
const savedEllipse = ctxStub.ellipse;
ctxStub.ellipse = (x, y, rx, ry) => { markerEllipses.push({ x, y, rx, ry }); };
const markerAtNeutral = () => markerEllipses.find(e => Math.abs(e.rx - 32 * feedbackZ) < 0.01
  && Math.hypot(e.x - neutralScreen[0], e.y - neutralScreen[1]) < 0.5);
let invalidCalls = 0;
const savedInvalid = game.audio.playInvalid;
game.audio.playInvalid = () => { invalidCalls++; };
game.renderer.selected.clear(); game.renderer.targeted.clear();
game.pointerDown(neutralScreen[0], neutralScreen[1] - 12 * feedbackZ);
game.pointerUp(neutralScreen[0], neutralScreen[1] - 12 * feedbackZ);
assert.ok(invalidCalls > 0, 'cannot-select click plays the invalid sound');
assert.ok(game.renderer.clickMarkerUntil > world.time, 'invalid click starts a 0.2s marker');
assert.strictEqual(game.renderer.clickedUnitId, neutral.id, 'the marker follows the tapped building');
markerEllipses.length = 0;
redraw();
assert.ok(markerAtNeutral(), 'the invalid-click marker is drawn at the building');
const savedWorldTime = world.time;
world.time += 0.21;
markerEllipses.length = 0;
redraw();
assert.ok(!markerAtNeutral(), 'the invalid-click marker disappears after 0.2s');
world.time = savedWorldTime;
game.audio.playInvalid = savedInvalid;
game.renderer.clickMarkerUntil = -1;
game.renderer.clickedUnitId = null;
ctxStub.ellipse = savedEllipse;

// Sprite-area hit testing: a tap on the body selects own units even when the
// ground tile under the pointer is elsewhere. The original keeps no persistent
// target mark: an enemy/neutral tap is only the transient 0.2s invalid marker.
const ownTap = world.spawn(ID.BATTLE_TANK, 20.5, 20.5, 0);
game.renderer.cameraX = ownTap.x; game.renderer.cameraY = ownTap.y;
game.renderer.selected.clear(); game.renderer.targeted.clear(); game.renderer.hovered.clear();
let p = game.renderer.worldToScreen(ownTap.x, ownTap.y);
game.pointerDown(p[0], p[1] - 12 * feedbackZ);
game.pointerUp(p[0], p[1] - 12 * feedbackZ);
assert.ok(game.renderer.selected.has(ownTap.id), 'tapping a mobile unit body selects it');
assert.strictEqual(game.renderer.targeted.size, 0, 'own selection clears the enemy target mark');
const enemyTap = world.spawn(ID.BATTLE_TANK, ownTap.x + 4, ownTap.y, 4);
game.renderer.selected.clear();
game.renderer.cameraX = enemyTap.x; game.renderer.cameraY = enemyTap.y;
p = game.renderer.worldToScreen(enemyTap.x, enemyTap.y);
game.pointerDown(p[0], p[1] - 12 * feedbackZ);
game.pointerUp(p[0], p[1] - 12 * feedbackZ);
assert.ok(!game.renderer.targeted.has(enemyTap.id), 'an enemy tap keeps no persistent target mark (original: 0.2s marker only)');
assert.ok(game.renderer.clickMarkerUntil > world.time, 'the enemy tap uses the transient invalid-click marker');
assert.strictEqual(game.renderer.selected.size, 0, 'tapping an enemy unit does not open an own-unit panel');
game.renderer.targeted.clear();
if (human) human.fogOfWar = savedFow;

// Every render scale composites terrain/fog into an offscreen layer at DEVICE
// resolution, then blits it 1:1. Tiles get one device pixel of bleed so their
// anti-aliased edges overlap instead of leaving cracks at 0.5x zoom, while the
// full device resolution keeps the picture sharp on 3x phones.
const layerDraws = [];
const layerClears = [];
const layerCtx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (...a) => { layerDraws.push(a); return undefined; };
    if (k === 'clearRect') return (...a) => { layerClears.push(a); return undefined; };
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
game.renderer._layerCanvas = { width: 0, height: 0, getContext: () => layerCtx };
game.renderer._layerCtx = layerCtx;
game.renderer.assets = { ready: true, images: { 'texture_tiles.png': {}, 'texture_units.png': unitAtlas } };

const assertLayerFrame = (w, h, scale, label) => {
  assert.strictEqual(game.renderer._layerCanvas.width, Math.round(w * scale), `${label}: layer uses device pixels`);
  assert.strictEqual(game.renderer._layerCanvas.height, Math.round(h * scale), `${label}: layer follows the viewport height`);
  assert.ok(layerDraws.some(d => d[0] && d[3] === 128 && d[4] === 64
    && Math.abs(d[7] - 128) < 1 && Math.abs(d[8] - 64) < 1),
    `${label}: tiles are drawn with source art plus device-pixel bleed`);
  assert.ok(layerDraws.every(d => Math.abs(d[5] * scale - Math.round(d[5] * scale)) < 1e-6
    && Math.abs(d[6] * scale - Math.round(d[6] * scale)) < 1e-6),
    `${label}: tile positions land on the device pixel grid`);
  assert.ok(frames.some(f => f.img === game.renderer._layerCanvas),
    `${label}: the device-resolution layer is blitted to the main canvas`);
};

// Fractional scale regression (older small phones).
game.renderer.setRenderScale(1.5);
game.renderer.resize(375, 667);
layerDraws.length = 0; layerClears.length = 0;
redraw();
assertLayerFrame(375, 667, 1.5, '1.5x');

// iPhone 15 / 6.1-inch regression: 393x852 logical at DPR 3 -> integer 3x.
game.renderer.setRenderScale(3);
game.renderer.resize(393, 852);
layerDraws.length = 0; layerClears.length = 0;
redraw();
assertLayerFrame(393, 852, 3, '3x');
assert.ok(layerClears.length >= 2,
  'the offscreen layer is cleared again before fog so sites are not overwritten');
assert.strictEqual(frames.filter(f => f.img === game.renderer._layerCanvas).length, 2,
  'terrain and fog each blit the composited layer once');

game.renderer._layerCanvas = undefined;
game.renderer._layerCtx = undefined;
game.renderer.setRenderScale(1);
game.renderer.resize(1280, 720);

game.renderer.hud = game.hud;

console.log('INTEGRATION_OK tick', game.world.tick, 'time', game.world.time.toFixed(2), 'resultFlow fullMap volleys effects smoke hover markers clickMarker');
