// Integration check: construct the full Game with a fake canvas + raf, drive
// pointer input and several frames, ensure no exceptions.
const assert = require('assert');
const { Game } = require('../js/game.js');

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

// drive 10 manual ticks through the same path as the loop
for (let i = 0; i < 10; i++) {
  game.world.step();
  for (const a of game.ai) a.update();
}
game.renderer.render(game.world);
assert.strictEqual(game.world.tick, 10, 'ten manual ticks must advance the world');
assert.ok(game.world.time > 0, 'world time must advance');
console.log('INTEGRATION_OK tick', game.world.tick, 'time', game.world.time.toFixed(2));
