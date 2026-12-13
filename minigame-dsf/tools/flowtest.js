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
assert.ok(!game.screens.menu.buttons.some(b => b.data.kind === 'account'),
  'main menu must not carry an account entry: login opens right after loading');

// Boot gate: the account panel is the first screen after the loading overlay,
// even without a reachable backend or a stored session; offline entry remains.
game.showLoginGate();
assert.strictEqual(game.state, 'login', 'boot gate opens the login panel');
game.handleUIAction(press(game.screens.login, { kind: 'offline' }));
assert.strictEqual(game.state, 'menu', 'offline entry still reaches the main menu');
game.handleUIAction('splash');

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
const skirmish = game.screens.skirmish;
assert.deepStrictEqual(skirmish.rows.map(r => r.key), [
  'map', 'nation', 'players', 'teams', 'view', 'commando', 'money', 'income', 'timeLimit', 'difficulty',
], 'all ten retail skirmish parameters must be present');
assert.strictEqual(skirmish.setup.difficulty, 'Normal');
const beforeRandom = { time: skirmish.setup.timeLimit, difficulty: skirmish.setup.difficulty };
press(skirmish, { kind: 'randomize' });
assert.strictEqual(skirmish.setup.timeLimit, beforeRandom.time, 'randomize keeps the time limit');
assert.strictEqual(skirmish.setup.difficulty, beforeRandom.difficulty, 'randomize keeps the difficulty');
skirmish.setup.map = skirmish.rows[0].values[0];
skirmish.setup.players = 4;
skirmish.setup.teams = 2;
skirmish.setup.view = 4;
skirmish.setup.commando = 2;
skirmish.setup.money = 5000;
skirmish.setup.income = 200;
skirmish.setup.timeLimit = 300;
game.handleUIAction(press(skirmish, { kind: 'start' }));
assert.strictEqual(game.state, 'playing', 'skirmish start must enter battle');
assert.ok(game.skirmishSetup, 'skirmish setup must be recorded');
assert.strictEqual(game.world.players.length, 4, 'players option trims the world');
assert.ok(game.world.players.every(p => p.resources === 5000 && p.income === 200), 'money/income options apply');
assert.ok(game.world.players.every(p => p.explore === false && p.fog === false), 'view option applies');
assert.strictEqual(game.world.units.some(u => u.typeId === 0), false, 'commando disabled removes generals');
assert.strictEqual(game.world.mode.timeLimit, 300, 'time limit option applies');
assert.strictEqual(game.skirmish.getGamesPlayed(), 1, 'starting a skirmish increments games played');
game.world.gameOver = { winnerId: 0, winnerIds: [0], reason: 'objective' };
game.finishSession();
assert.strictEqual(game.skirmish.getWins(), 1, 'victory increments wins');
game.handleUIAction(press(skirmish, { kind: 'back' }));

game.handleUIAction(press(game.screens.menu, { kind: 'menu', index: 1 }));
assert.strictEqual(game.state, 'campaign', 'campaign entry must open campaign screen');

const campaign = game.screens.campaign;
assert.strictEqual(campaign.step, 0, 'campaign must start at overview step');
press(campaign, { kind: 'create' });
assert.strictEqual(campaign.step, 1, 'create must open story confirmation');
assert.ok(/[\u4e00-\u9fa5]/.test(campaign.story), 'campaign story must be localized to Chinese');
const storyTop = campaign.inner.y + campaign.inner.h;
assert.ok(campaign.storyY > storyTop - 32 && campaign.storyY < storyTop - 15,
  'story first line must be baseline-aligned near the panel top, not one block below it');
assert.ok(campaign.actionRow.y < campaign.storyBlockBottom,
  'story action row must stay below the wrapped story panel');
press(campaign, { kind: 'start' });
assert.strictEqual(campaign.step, 2, 'start must open mission list');
assert.strictEqual(game.campaign.isStarted(), true, 'start must create the campaign');
const firstDescription = game.campaign.getMissionDescription(1);
assert.ok(/[\u4e00-\u9fa5]/.test(firstDescription) && !/[A-Za-z]/.test(firstDescription),
  'mission descriptions must be localized to Chinese');
assert.ok(campaign.missions[0].textY > campaign.missionY + 30
  && campaign.missions[0].textY < campaign.missionY + 50,
  'mission text must be baseline-aligned near the top of its 64px row');
assert.strictEqual(game.campaign.getDifficulty(), 0, 'new campaign starts at Casual');
press(campaign, { kind: 'diffNext' });
assert.strictEqual(campaign.step, 2, 'difficulty change keeps the mission list');
assert.strictEqual(game.campaign.getDifficulty(), 1, 'started campaign difficulty must be saved');

game.handleUIAction(press(campaign, { kind: 'mission', row: 0 }));
assert.strictEqual(game.state, 'playing', 'mission selection must enter playable battle');
assert.strictEqual(campaign.selectedMission, 0, 'selected mission must be recorded');

game.handleUIAction(press(campaign, { kind: 'back' }));
assert.strictEqual(game.state, 'menu', 'battle exit must return to menu');

// Re-entering an active campaign shows the mission list, and selecting the
// mission with a live save offers Continue/New Game before overwriting it.
game.handleUIAction(press(game.screens.menu, { kind: 'menu', index: 1 }));
assert.strictEqual(campaign.step, 2, 'active campaign reopens the mission list');
assert.strictEqual(press(campaign, { kind: 'mission', row: 0 }), null, 'saved mission must ask before restarting');
assert.ok(campaign.dialog && campaign.dialog.choices.length === 2, 'continue/new-game dialog');
assert.strictEqual(press(campaign, { kind: 'dialog', choice: 0 }), 'playing', 'continue resumes the saved battle');
game.handleUIAction(press(campaign, { kind: 'back' }));
assert.strictEqual(game.state, 'menu');

game.handleUIAction(press(game.screens.menu, { kind: 'menu', index: 1 }));
assert.strictEqual(press(campaign, { kind: 'reset' }), null);
assert.ok(campaign.dialog, 'campaign reset needs confirmation');
assert.strictEqual(press(campaign, { kind: 'dialog', choice: 1 }), null, 'cancel keeps the campaign');
assert.strictEqual(campaign.step, 2);
press(campaign, { kind: 'reset' });
assert.strictEqual(press(campaign, { kind: 'dialog', choice: 0 }), null);
assert.strictEqual(campaign.step, 0, 'confirmed reset returns to the overview');
assert.strictEqual(game.campaign.isStarted(), false);
assert.strictEqual(game.saveStore.hasSavedWorld('campaign'), false, 'reset deletes the campaign world save');

for (let i = 0; i < 30; i++) game.campaign.victory(null);
game.setState('campaign');
assert.strictEqual(campaign.step, 3, 'completed campaign shows the completion screen');

console.log('FLOW_OK loginGate splash menu manual campaign skirmish lobby options credits playing back');
