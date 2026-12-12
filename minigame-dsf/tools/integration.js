// Integration check: construct the full Game with a fake canvas + raf, drive
// pointer input and several frames, ensure no exceptions.
const assert = require('assert');
const { Game } = require('../js/game.js');
const { UNIT_TYPES } = require('../js/data.js');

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

console.log('INTEGRATION_OK tick', game.world.tick, 'time', game.world.time.toFixed(2), 'resultFlow');
