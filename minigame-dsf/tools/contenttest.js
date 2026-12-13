// Gate: official content tables, map modules and campaign progress parity.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  MISSIONS, TUTORIALS, TUTORIAL_RAW, CAMPAIGN_MAPS, SKIRMISH_MAPS,
  TUTORIAL_MAP, CAMPAIGN_MISSION_INDICES, DIFFICULTIES,
} = require('../js/content.js');
const { MAPS } = require('../js/maps.js');
const { parseWorld } = require('../js/parser.js');
const { ID } = require('../js/data.js');
const { CampaignProgress, memoryStorage, PROGRESS_KEY } = require('../js/progress.js');

assert.strictEqual(MISSIONS.length, 30, 'Retail DSF campaign has 30 missions');
assert.strictEqual(TUTORIALS.length, 24, 'Retail DSF tutorial has 24 steps');
assert.strictEqual(TUTORIAL_RAW.length, 24);
assert.strictEqual(CAMPAIGN_MAPS.length, 31, 'official campaign maps');
assert.strictEqual(SKIRMISH_MAPS.length, 4, 'official skirmish maps');
assert.strictEqual(TUTORIAL_MAP, 'tutorial001');
assert.deepStrictEqual(CAMPAIGN_MISSION_INDICES, [1, 7, 18, 24]);
assert.deepStrictEqual(DIFFICULTIES, ['Casual', 'Normal', 'Hard', 'Extreme']);

// All module keys must exist and every official map must parse into a valid grid.
const names = [...CAMPAIGN_MAPS, ...SKIRMISH_MAPS, TUTORIAL_MAP];
assert.strictEqual(Object.keys(MAPS).length, names.length, 'map registry size');
for (const name of names) {
  const p = parseWorld(MAPS[name]);
  assert.ok(p.width >= 8 && p.height >= 8, `${name}: size ${p.width}x${p.height}`);
  assert.ok(p.grid, `${name}: grid`);
  assert.strictEqual(p.grid.gw, p.width + 1, `${name}: corner width`);
  assert.strictEqual(p.grid.gh, p.height + 1, `${name}: corner height`);
  assert.ok(p.nations.length > 0, `${name}: nations`);
  // Corner rows must match the raw .world grid lines (some maps are all land
  // or all water, so only equality with the source data is meaningful).
  const gridLines = [];
  let section = '';
  for (const raw of MAPS[name].lines) {
    const line = raw.replace(/\r$/, '');
    const t = line.trim();
    if (t === '' || t.startsWith('#') || raw.startsWith('  ')) continue;
    if (/^[a-z]+:$/.test(t)) { section = t.slice(0, -1); continue; }
    if (section === 'map' && !t.startsWith('#') && !/^[a-z]+:/.test(t)) gridLines.push(line);
  }
  let rows = 0;
  for (let r = 0; r < gridLines.length && (r >> 1) <= p.height; r += 2) {
    const y = r >> 1;
    for (let x = 0; x <= p.width; x++) {
      const c = gridLines[r].charAt(4 * x);
      assert.strictEqual(p.grid.isCornerLand(x, y), c !== ' ' && c !== '\0' && c !== '',
        `${name}: corner (${x},${y})`);
    }
    rows++;
  }
  assert.ok(rows >= p.height && rows <= p.height + 1, `${name}: corner row count ${rows}`);
}
// Mission index -> campaign_%03d.world, as in CampaignGameMode.createMissionWorld().
MISSIONS.forEach((m, i) => {
  assert.strictEqual(m.index, i + 1);
  assert.strictEqual(m.map, 'campaign' + String(i + 1).padStart(3, '0'));
  assert.ok(m.description && m.description.length > 10, `mission ${i + 1} description`);
  assert.ok(m.key.startsWith('Mission' + String(i + 1).padStart(3, '0')));
});
// Tutorial step tuples: [text, box position, event, action].
for (let i = 0; i < TUTORIALS.length; i++) {
  assert.ok(TUTORIALS[i][0] && TUTORIALS[i][0].length > 5, `tutorial ${i} text`);
  assert.ok(TUTORIALS[i][1], `tutorial ${i} position`);
}
const events = TUTORIAL_RAW.map(t => t[2]).filter(Boolean);
assert.ok(events.length >= 10, 'tutorial must carry step events');

// --- CampaignGameMode progress semantics -----------------------------------
const storage = memoryStorage();
const p = new CampaignProgress(storage);
assert.strictEqual(p.isStarted(), false);
assert.strictEqual(p.getDifficulty(), 1, 'default difficulty is Normal');
assert.strictEqual(p.getMissionNumber(), 1);
assert.strictEqual(p.getScore(), 0);
assert.strictEqual(p.getHighScore(), 0);
assert.strictEqual(p.isComplete(), false);
assert.strictEqual(p.missionState(1), 'current');
assert.strictEqual(p.missionState(2), 'locked');
assert.strictEqual(p.selectMission(2), null, 'locked mission cannot be selected');

p.startCampaign(0);
assert.strictEqual(p.isStarted(), true);
assert.strictEqual(p.getDifficulty(), 0);
assert.strictEqual(p.selectMission(1), 'campaign001');
assert.strictEqual(p.getSelectedMission(), 1);
assert.strictEqual(p.attemptCount, 1);
// Score: round((difficulty+1)*500/sqrt(attempts)) + unitsRating*50 + damageRating*25.
const stats = { destroyedUnits: 10, lostUnits: 2, damageInflicted: 900, damageReceived: 300, basesCaptured: 1, basesLost: 0 };
const expected = Math.round(500 / Math.sqrt(1)) + 3 * 50 + 3 * 25;
assert.strictEqual(p.victory(stats), expected);
assert.strictEqual(p.getScore(), expected);
assert.strictEqual(p.getHighScore(), expected);
assert.strictEqual(p.getMissionNumber(), 2, 'victory unlocks the next mission');
assert.strictEqual(p.missionState(1), 'completed');
assert.strictEqual(p.missionState(2), 'current');
assert.strictEqual(p.attemptCount, 0);
assert.strictEqual(p.getSelectedMission(), 2);

// Reload must restore persisted progress (version 2 includes selectedMission).
const p2 = new CampaignProgress(storage);
assert.strictEqual(p2.getMissionNumber(), 2);
assert.strictEqual(p2.getScore(), expected);
// Java saves progress BEFORE resetting selectedMission, so the persisted value
// is still the mission just won (1), while currentMission is already 2.
assert.strictEqual(p2.getSelectedMission(), 1);
assert.strictEqual(p2.selectMission(1), 'campaign001', 'completed missions remain selectable');
assert.strictEqual(p2.victory(stats), 0, 'replaying an old mission awards no points');
assert.strictEqual(p2.getScore(), expected);

p2.resetCampaign();
assert.strictEqual(p2.isStarted(), false);
assert.strictEqual(p2.getMissionNumber(), 1);
assert.strictEqual(p2.getScore(), 0);
assert.strictEqual(p2.getHighScore(), expected, 'reset keeps the best score');
assert.strictEqual(new CampaignProgress(storage).getHighScore(), expected);

storage.setItem(PROGRESS_KEY, '{broken json');
const p3 = new CampaignProgress(storage);
assert.strictEqual(p3.getMissionNumber(), 1, 'corrupt save falls back to defaults');

// GameScreen accumulates career statistics before calling getVictoryMessage();
// a campaign reset must keep them, like UserConfig.setStatistics().
const careerStorage = memoryStorage();
const cp = new CampaignProgress(careerStorage);
const career = cp.addMissionStats({ destroyedUnits: 4, lostUnits: 1, damageInflicted: 600, damageReceived: 200, basesCaptured: 2, basesLost: 0 });
assert.deepStrictEqual(career, { destroyedUnits: 4, lostUnits: 1, damageInflicted: 600, damageReceived: 200, basesCaptured: 2, basesLost: 0 });
assert.deepStrictEqual(new CampaignProgress(careerStorage).getCareerStats(), career, 'career stats survive reload');
cp.resetCampaign();
assert.deepStrictEqual(new CampaignProgress(careerStorage).getCareerStats(), career, 'reset keeps career stats');

// --- WorldSerializer-equivalent save / load --------------------------------
const { SaveStore } = require('../js/save.js');
const { World, createRandomMap } = require('../js/world.js');
const { Game } = require('../js/game.js');

const sessionStorage = memoryStorage();
const store = new SaveStore(sessionStorage);
assert.strictEqual(store.hasSavedWorld(), false);
assert.strictEqual(store.info(), null);
assert.deepStrictEqual(store.slots(), []);
assert.strictEqual(store.loadWorld(), null);

const w = new World(MAPS.skirmish001);
for (let i = 0; i < 12; i++) w.step();
w.player(0).resources = 4321;
w.player(0).stats.destroyedUnits = 7;
assert.strictEqual(store.saveWorld(w, 'skirmish001', 'skirmish'), true);
assert.strictEqual(store.hasSavedWorld('skirmish'), true);
assert.strictEqual(store.slots().length, 1);
assert.strictEqual(store.info('skirmish').name, 'skirmish001');
assert.strictEqual(store.info('skirmish').session, 'skirmish');
const resumed = store.loadWorld('skirmish');
assert.ok(resumed && resumed.world, 'saved world must load');
assert.strictEqual(resumed.world.tick, w.tick);
assert.strictEqual(resumed.world.units.length, w.units.length);
assert.strictEqual(resumed.world.player(0).resources, 4321);
assert.strictEqual(resumed.world.player(0).stats.destroyedUnits, 7);
for (let i = 0; i < 6; i++) resumed.world.step();
assert.strictEqual(resumed.world.tick, w.tick + 6);

// Game-level session lifecycle (start -> autosave -> resume).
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
const gStorage = memoryStorage();
const g = new Game(canvas, raf, null, gStorage);
assert.strictEqual(g.startSession('campaign', 'campaign001'), true);
assert.strictEqual(g.session, 'campaign');
assert.strictEqual(g.mapName, 'campaign001');
assert.strictEqual(g.saveStore.hasSavedWorld(), true);
g.setState('playing');
for (let i = 0; i < 5; i++) g.world.step();
g.setState('menu');
assert.strictEqual(g.saveStore.info('campaign').turn, 5);
const g2 = new Game(canvas, raf, null, gStorage);
assert.ok(g2.saveStore.hasSavedWorld(), 'save slot survives restart');
assert.strictEqual(g2.screens.load.saveInfo.name, 'campaign001');
assert.strictEqual(g2.loadSavedWorld(), true);
assert.strictEqual(g2.mapName, 'campaign001');
assert.strictEqual(g2.session, 'campaign');
assert.strictEqual(g2.world.tick, 5);
assert.strictEqual(g2.screens.load.onButton({ data: { kind: 'load' } }), 'playing');

// Corrupt snapshot must be ignored like a failed WorldSerializer.read().
gStorage.setItem('session.world.campaign', '{broken');
assert.strictEqual(g2.saveStore.info('campaign'), null);
assert.strictEqual(g2.loadSavedWorld('campaign'), false);

// World.setupDefaultPlayers(difficulty): Casual doubles the human economy,
// enemies get 0.5x/1x/1.5x/2x, and an AI allied with the human gets the
// opposite difficulty. The assigned controllers must survive a save/load.
const diffWorld = new World(MAPS.campaign002);
diffWorld.applyDifficulty('Casual', 0);
assert.strictEqual(diffWorld.player(0).resources, diffWorld.player(0).baseResources * 2);
assert.strictEqual(diffWorld.player(0).income, diffWorld.player(0).baseIncome * 2);
assert.strictEqual(diffWorld.player(1).aiDifficulty, 'Casual');
assert.strictEqual(diffWorld.player(1).resources, diffWorld.player(1).baseResources / 2);
assert.strictEqual(diffWorld.player(2).aiDifficulty, 'Hard', 'human ally uses opposite difficulty');
const diffStore = new SaveStore(memoryStorage());
assert.strictEqual(diffStore.saveWorld(diffWorld, 'campaign002', 'campaign'), true);
const diffLoaded = diffStore.loadWorld('campaign');
assert.strictEqual(diffLoaded.world.difficulty, 'Casual');
assert.strictEqual(diffLoaded.world.player(2).aiDifficulty, 'Hard');

// SkirmishSetupScreen options: every retail field reaches the world.
const setupWorld = new World(MAPS.skirmish001);
setupWorld.applySkirmishSetup({
  players: 4, teams: 2, view: 1, commando: 1,
  money: 7500, income: 250, timeLimit: 600, difficulty: 'Hard',
}, 0);
assert.strictEqual(setupWorld.players.length, 4);
assert.ok(setupWorld.players.every(p => p.team === 'TEAM_A' || p.team === 'TEAM_B'));
assert.ok(setupWorld.players.every(p => p.explore && p.fog));
assert.ok(setupWorld.players.every(p => p.resources === 7500 && p.income === 250));
assert.strictEqual(setupWorld.mode.timeLimit, 600);
assert.ok(setupWorld.units.some(u => u.typeId === ID.GENERAL), 'commando enabled adds generals');
for (const scenario of ['supremacy', 'flag', 'defense']) {
  const generated = createRandomMap(scenario, 32, 42);
  const parsed = parseWorld(generated);
  assert.strictEqual(parsed.width, 32);
  assert.ok(parsed.units.length > 20, `${scenario} random map must have armies`);
  const w = new World(generated);
  w.applySkirmishSetup({ difficulty: 'Normal' }, 0);
  assert.ok(w.players.length === 8);
}
const rndName = 'random-supremacy-32-test';
MAPS[rndName] = createRandomMap('supremacy', 32, 99);
const rndStore = new SaveStore(memoryStorage());
assert.strictEqual(rndStore.saveWorld(new World(MAPS[rndName]), rndName, 'skirmish'), true);
delete MAPS[rndName];
assert.ok(rndStore.loadWorld('skirmish'), 'generated map text must survive a save/load cycle');
assert.ok(MAPS[rndName], 'loading must restore the generated map registry entry');

// --- StepSequencePlayer tutorial state machine -----------------------------
const { TutorialHintBox } = require('../js/tutorial.js');
const t = new TutorialHintBox();
assert.strictEqual(t.index, 0);
assert.strictEqual(t.getExpectedInput(), null, 'step 0 awaits [Next]');
assert.strictEqual(t.isWaitingForConfirmation(), true);
assert.strictEqual(t.advance('AcceptMission'), false, 'non-matching event must not advance');
assert.strictEqual(t.advance(), true);
assert.strictEqual(t.index, 1);
assert.strictEqual(t.getExpectedInput(), 'AcceptMission');
assert.strictEqual(t.advance(), false, 'event step cannot be advanced by [Next]');
assert.strictEqual(t.advance('InitComplete'), false);
assert.strictEqual(t.advance('AcceptMission'), true);
assert.strictEqual(t.getExpectedInput(), 'InitComplete');
assert.strictEqual(t.advance('InitComplete'), true);
assert.strictEqual(t.getPositionSpec(), 'L:0:T:50');
const anchor = t.layout(500, 100, 1280, 720);
assert.strictEqual(anchor.x, 0);
assert.strictEqual(anchor.y, 50);
assert.deepStrictEqual(t.action(), null);
assert.strictEqual(t.advance(), true); // step 3 -> 4
assert.strictEqual(t.advance(), true); // step 4 -> 5
assert.strictEqual(t.index, 5);
assert.deepStrictEqual(t.action(), { type: 'arrow', unit: 1 });
// Each of the 24 steps must be traversable by its exact event or [Next].
for (let i = t.index; i < 24; i++) {
  const step = TUTORIALS[i];
  const ok = step[2] === null ? t.advance() : t.advance(step[2]);
  assert.ok(ok, `tutorial step ${i} must advance with ${step[2]}`);
}
assert.strictEqual(t.index, 24);
assert.strictEqual(t.getCurrentStep(), null);
assert.strictEqual(t.isVisible(), false);
assert.strictEqual(t.advance(), false);

// --- Multiple session save slots + tutorial session + result message -------
const multi = memoryStorage();
const g3 = new Game(canvas, raf, null, multi);
assert.strictEqual(g3.startSession('skirmish', 'skirmish002'), true);
assert.strictEqual(g3.startTutorial(), true);
assert.ok(g3.tutorial && g3.tutorial.isVisible(), 'tutorial session must install hint box');
assert.strictEqual(g3.tutorial.index, 2, 'AcceptMission + InitComplete consumed');
assert.strictEqual(g3.saveStore.slots().length, 2, 'one slot per session kind');
assert.ok(g3.saveStore.hasSavedWorld('skirmish'));
assert.ok(g3.saveStore.hasSavedWorld('tutorial'));
assert.strictEqual(g3.screens.load.saveSlots.length, 2);
assert.strictEqual(g3.loadSavedWorld('skirmish'), true);
assert.strictEqual(g3.session, 'skirmish');
assert.strictEqual(g3.tutorial, null, 'non-tutorial session has no hint box');
assert.strictEqual(g3.mapName, 'skirmish002');
// Victory message and slot cleanup (SkirmishGameMode.getVictoryMessage).
g3.world.gameOver = { winnerId: 0, winnerIds: [0], reason: 'activeSides' };
g3.finishSession();
assert.ok(/完成目标|completed the objective/.test(g3.sessionMessage), g3.sessionMessage);
assert.strictEqual(g3.renderer.sessionMessage, g3.sessionMessage);
assert.strictEqual(g3.saveStore.hasSavedWorld('skirmish'), false);
assert.strictEqual(g3.saveStore.hasSavedWorld('tutorial'), true, 'only the finished slot is deleted');

console.log(`CONTENT_OK missions 30 tutorial 24 maps ${names.length} progress save/load tutorial`);
