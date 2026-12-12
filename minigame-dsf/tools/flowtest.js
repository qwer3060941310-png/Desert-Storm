// State-machine / UI flow regression: every entry must be reachable and returnable.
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
const raf = () => {};
const game = new Game(canvas, raf);

function press(screen, data) {
  return screen.onButton({ data });
}

function fromMenu(index, expected) {
  game.handleUIAction(press(game.screens.menu, { kind: 'menu', index }));
  assert.strictEqual(game.state, expected, `menu entry ${index} must open ${expected}`);
  game.handleUIAction(press(game.screens[expected], { kind: 'back' }));
  assert.strictEqual(game.state, 'menu', `${expected} back must return to menu`);
}

assert.strictEqual(game.state, 'splash', 'game must boot into splash');

game.handleUIAction(press(game.screens.splash, { kind: 'start' }));
assert.strictEqual(game.state, 'menu', 'splash start must open main menu');

fromMenu(0, 'tutorial');
fromMenu(1, 'campaign');
fromMenu(2, 'skirmish');
fromMenu(3, 'lobby');
fromMenu(4, 'options');

game.handleUIAction(press(game.screens.menu, { kind: 'manual' }));
assert.strictEqual(game.state, 'manual', 'manual button must open manual');
game.handleUIAction(press(game.screens.manual, { kind: 'back' }));
assert.strictEqual(game.state, 'menu', 'manual back must return to menu');

game.handleUIAction(press(game.screens.menu, { kind: 'credits' }));
assert.strictEqual(game.state, 'credits', 'credits button must open credits');
game.handleUIAction(press(game.screens.credits, { kind: 'back' }));
assert.strictEqual(game.state, 'menu', 'credits back must return to menu');

game.handleUIAction(press(game.screens.menu, { kind: 'exit' }));
assert.strictEqual(game.state, 'splash', 'exit must return to splash on mini game platform');
game.handleUIAction(press(game.screens.splash, { kind: 'start' }));

game.handleUIAction(press(game.screens.menu, { kind: 'menu', index: 2 }));
assert.strictEqual(game.state, 'skirmish', 'skirmish entry must open setup');
game.handleUIAction(press(game.screens.skirmish, { kind: 'start' }));
assert.strictEqual(game.state, 'playing', 'skirmish start must enter battle');
assert.ok(game.skirmishSetup, 'skirmish setup must be recorded');
game.handleUIAction(press(game.screens.skirmish, { kind: 'back' }));

game.handleUIAction(press(game.screens.menu, { kind: 'menu', index: 1 }));
assert.strictEqual(game.state, 'campaign', 'campaign entry must open campaign screen');

const campaign = game.screens.campaign;
assert.strictEqual(campaign.step, 0, 'campaign must start at overview step');
press(campaign, { kind: 'create' });
assert.strictEqual(campaign.step, 1, 'create must open story confirmation');
press(campaign, { kind: 'start' });
assert.strictEqual(campaign.step, 2, 'start must open mission list');

game.handleUIAction(press(campaign, { kind: 'mission', row: 0 }));
assert.strictEqual(game.state, 'playing', 'mission selection must enter playable battle');
assert.strictEqual(campaign.selectedMission, 0, 'selected mission must be recorded');

game.handleUIAction(press(campaign, { kind: 'back' }));
assert.strictEqual(game.state, 'menu', 'battle exit must return to menu');

console.log('FLOW_OK splash menu manual campaign skirmish lobby options credits playing back');
