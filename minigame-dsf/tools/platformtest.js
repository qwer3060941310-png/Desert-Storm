// Audio / UserConfig / package-size gate for the WeChat mini game platform.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  GameAudio, MUSIC_FILES, MENU_MUSIC, PROJECTILE_CLIPS, ALL_SFX, OUTCOME, SFX,
} = require('../js/audio.js');
const { LobbyScreen } = require('../js/screens.js');
const { FRAMES } = require('../js/ui-config.js');
const {
  Assets, SUBPKG_IMAGES, loadSubpackage, clearSubpackageCache, parseUnitCfg, progressFrame, timedFrame,
  resourcePathCandidates,
} = require('../js/sprites.js');
const { Game } = require('../js/game.js');
const { Renderer } = require('../js/render.js');
const { bootProgress } = require('../js/boot-progress.js');

const root = path.join(__dirname, '..');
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
const memoryStorage = () => {
  const d = {};
  return {
    getItem: (k) => (k in d ? d[k] : null),
    setItem: (k, v) => { d[k] = String(v); },
    removeItem: (k) => { delete d[k]; },
    data: d,
  };
};

// --- GameAudio clip bank / playlist ---
assert.strictEqual(MUSIC_FILES.length, 16);
assert.strictEqual(PROJECTILE_CLIPS.length, 5);
assert.ok(ALL_SFX.length >= 24, '24+ sound cues required');
assert.ok(ALL_SFX.includes(SFX.click) && ALL_SFX.includes(SFX.income));
assert.deepStrictEqual(OUTCOME.victory, ['music_success_song.mp3', 'music_success_text.mp3']);

const fakeAudio = () => ({ volume: 0, ended: false, currentTime: 0, play() {}, stop() {}, pause() {} });
const created = [];
let now = 1000;
const audio = new GameAudio({
  settings: { musicVolume: 0.7, sfxVolume: 0.5 },
  base: 'https://audio.example/dsf',
  audioFactory: (url) => { created.push(url); return fakeAudio(); },
  now: () => now,
  random: (() => { let s = 42; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); })(),
});
assert.strictEqual(audio.playlist.length, 16);
assert.notDeepStrictEqual(audio.playlist, MUSIC_FILES, 'music playlist is shuffled');
assert.strictEqual(new Set(audio.playlist).size, 16);
audio.playClick();
assert.strictEqual(created[0], 'https://audio.example/dsf/audio_click.wav');
assert.strictEqual(created.length, audio.clips.size, 'one context per clip');
audio.playClick();
assert.strictEqual(created.length, audio.clips.size, 'clips are reused');

const last = () => audio.played[audio.played.length - 1].file;
audio.playOk(); assert.ok(/^audio_ok_[0-5]\.wav$/.test(last()));
audio.playUnitReady(); assert.strictEqual(last(), SFX.unitReady);
audio.playStructureReady(); assert.strictEqual(last(), SFX.structureReady);
audio.playSquadReady(); assert.strictEqual(last(), SFX.squadReady);
audio.playInvalid(); assert.strictEqual(last(), SFX.invalid);
audio.playConstructing(); assert.strictEqual(last(), SFX.constructing);
audio.playUnitConstructed(); assert.strictEqual(last(), SFX.unitConstructed);
audio.playStructureCaptured(); assert.strictEqual(last(), SFX.structureCaptured);
audio.playStructureLost(); assert.strictEqual(last(), SFX.structureLost);
audio.playExplosion(); assert.strictEqual(last(), SFX.explosion);
audio.playImpact(); assert.strictEqual(last(), SFX.impact);
audio.playProjectile(4); assert.strictEqual(last(), PROJECTILE_CLIPS[4]);
audio.playFlagTaken(); assert.strictEqual(last(), SFX.flagTaken);
audio.playFlagLost(); assert.strictEqual(last(), SFX.flagLost);
audio.playIncome(); assert.strictEqual(last(), SFX.income);
audio.playPlayerEliminated(); assert.strictEqual(last(), SFX.playerEliminated);
audio.playMissionTerminated(); assert.strictEqual(last(), SFX.missionTerminated);
assert.strictEqual(audio.playTimeWarning(), true);
assert.strictEqual(audio.playTimeWarning(), false, 'low-time warning plays once per match');
assert.strictEqual(audio.playUnderAttack(1), true);
assert.strictEqual(audio.playUnderAttack(5), false, 'under-attack cue has a 10s cooldown');
assert.strictEqual(audio.playUnderAttack(12), true);
audio.playVictoryMusic();
assert.deepStrictEqual(audio.played.slice(-2).map(p => p.file), OUTCOME.victory);
audio.playDefeatMusic();
assert.deepStrictEqual(audio.played.slice(-2).map(p => p.file), OUTCOME.defeat);
audio.setVolumes({ musicVolume: 0.2, sfxVolume: 0.9 });
assert.strictEqual(audio.clip(SFX.click).audio.volume, 0.9);
assert.strictEqual(audio.clip(MUSIC_FILES[0], true).audio.volume, 0.2);
assert.strictEqual(audio.playMusic(), audio.playlist[0]);
audio.pauseMusic(); assert.strictEqual(audio.musicPlaying, false);

// GameEventSoundListener mapping.
const ctx = { playerId: 0, gameTime: 20, renderDetails: true, alivePlayers: 3 };
audio.onEvent('onConstruct', { owner: 0 }, null, ctx);
assert.strictEqual(last(), SFX.unitConstructed);
audio.onEvent('onConstruct', { owner: 1 }, null, ctx);
assert.strictEqual(last(), SFX.unitConstructed, 'enemy construction is silent');
audio.onEvent('onCapture', { owner: 0 }, null, ctx);
assert.strictEqual(last(), SFX.structureCaptured);
audio.onEvent('onDestroy', { owner: 0, typeId: 17 }, null, { ...ctx, immobile: true });
assert.strictEqual(last(), SFX.structureLost);
audio.onEvent('onDestroy', { owner: 0, typeId: 2 }, null, ctx);
assert.strictEqual(audio.played.slice(-2).map(p => p.file).join(','), `${SFX.explosion},${SFX.unitLost}`);
audio.onEvent('onHit', { owner: 0 }, { owner: 1 }, { ...ctx, gameTime: 100 });
assert.ok(audio.played.slice(-2).some(p => p.file === SFX.impact));
audio.onEvent('onFlagTaken', null, null, ctx);
assert.strictEqual(last(), SFX.flagTaken);
audio.onEvent('onGameTick', null, null, { renderDetails: true, incomePerBuilding: 100, hasBuilding: true });
assert.strictEqual(last(), SFX.income);
audio.onEvent('move', null, null, ctx);
assert.ok(/^audio_ok/.test(last()));
audio.onEvent('victory', null, null, ctx);
assert.deepStrictEqual(audio.played.slice(-2).map(p => p.file), OUTCOME.victory);

// --- No audioBase: silent cues, no InnerAudioContext / readFile attempts ---
// WeChat logs "readFile:fail <file> not found" when src is a bare filename.
const silentCreated = [];
const silent = new GameAudio({
  settings: { musicVolume: 0.7, sfxVolume: 0.5 },
  base: '',
  audioFactory: (url) => { silentCreated.push(url); return fakeAudio(); },
});
assert.strictEqual(silent.base, '');
silent.playClick();
silent.onEvent('onDestroy', { owner: 0, typeId: 2 }, null, ctx);
assert.deepStrictEqual(silentCreated, [], 'no audio context without an audioBase');
assert.strictEqual(silent.clips.get(SFX.click).audio, null);
assert.deepStrictEqual(silent.played.map(p => p.file), [SFX.click, SFX.explosion, SFX.unitLost],
  'event->cue mapping is preserved while silent');
const silentMusic = silent.playMusic();
assert.strictEqual(silent.updateMusic(), silentMusic, 'silent music does not spin the playlist');

// --- The packaged sound bank is the default source ---
// The clips live in the "audio" subpackage and are addressed against the
// code package root ("audio/<file>"); a "./audio/<file>" spelling stays
// silent on a real device.
const { AUDIO_FILES, AUDIO_MUSIC } = require('../js/audio-manifest.js');
const packagedCreated = [];
const packaged = new GameAudio({
  settings: { musicVolume: 0.7, sfxVolume: 0.5 },
  audioFactory: (url) => { packagedCreated.push(url); return fakeAudio(); },
});
assert.strictEqual(packaged.base, 'audio/', 'the packaged bank is the default source');
packaged.playClick();
assert.strictEqual(packagedCreated[0], 'audio/audio_click.wav',
  'clips are addressed against the code package root');
assert.ok(AUDIO_FILES.length >= 30, 'every sound effect must be packaged');
assert.ok(AUDIO_MUSIC.length >= 4, 'battle music must be packaged');
assert.ok(AUDIO_MUSIC.every(f => /\.mp3$/.test(f)), 'music entries are mp3 clips');
for (const f of ALL_SFX) {
  assert.ok(AUDIO_FILES.indexOf(f) >= 0, `sound effect not packaged: ${f}`);
}
for (const list of Object.values(OUTCOME)) {
  for (const f of list) assert.ok(AUDIO_FILES.indexOf(f) >= 0, `outcome clip not packaged: ${f}`);
}
assert.ok(packaged.playlist.length > 0 && packaged.playlist.length <= MUSIC_FILES.length,
  'the playlist only holds the tracks that ship with the package');
assert.ok(packaged.playlist.every(f => AUDIO_FILES.indexOf(f) >= 0),
  'a playlist entry must exist in the package');
assert.ok(packaged.playMusic(), 'the packaged bank can play a battle track');

// A clip that is not in the package must never reach InnerAudioContext.
const notShipped = MUSIC_FILES.find(f => AUDIO_FILES.indexOf(f) < 0);
if (notShipped) {
  const before = packagedCreated.length;
  packaged.play(notShipped, true);
  assert.strictEqual(packagedCreated.length, before, 'a missing clip is not handed to the audio context');
}

// The playlist advances when a track ends, not on every frame.
const advancing = new GameAudio({
  settings: { musicVolume: 0.7 }, base: 'audio/',
  audioFactory: () => {
    const a = fakeAudio();
    let onEnded = null;
    a.onEnded = (h) => { onEnded = h; };
    a.triggerEnd = () => onEnded && onEnded();
    return a;
  },
});
const firstTrack = advancing.playMusic();
assert.strictEqual(advancing.updateMusic(), firstTrack, 'the track keeps playing');
advancing.music.audio.triggerEnd();
const secondTrack = advancing.updateMusic();
assert.notStrictEqual(secondTrack, firstTrack, 'a finished track advances the playlist');

// --- Changing the audio source rebuilds cached clips ---
const beforeSwitch = created.length;
audio.setBase('https://audio.example/other');
assert.strictEqual(audio.clips.size, 0, 'cached contexts are dropped with the old base');
audio.setBase('https://audio.example/other');
assert.strictEqual(audio.clips.size, 0, 'setting the same base is a no-op');
audio.playClick();
assert.strictEqual(created[created.length - 1], 'https://audio.example/other/audio_click.wav');
assert.ok(created.length > beforeSwitch);
audio.setBase('');
audio.playClick();
assert.strictEqual(created.length, beforeSwitch + 1, 'clearing the base goes silent again');

// --- A missing/unreachable clip fails once instead of on every cue ---
const brokenCalls = [];
const broken = new GameAudio({
  settings: { sfxVolume: 0.5 }, base: 'https://bad.example/audio',
  audioFactory: () => {
    let onErr = null;
    const a = fakeAudio();
    a.onError = (h) => { onErr = h; };
    a.destroy = () => { brokenCalls.push('destroy'); };
    a.play = () => { brokenCalls.push('play'); if (onErr) onErr({ errMsg: 'readFile:fail' }); };
    return a;
  },
});
broken.playClick();
broken.playClick();
assert.strictEqual(brokenCalls.filter(c => c === 'play').length, 1, 'broken clip is played only once');
assert.strictEqual(broken.clips.get(SFX.click).audio, null);

// --- UserConfig persistence and dependent subsystems ---
const store = memoryStorage();
const g = new Game(canvas, () => {}, null, store);
assert.strictEqual(g.settings.worldSpeed, 1);
assert.strictEqual(g.settings.typingEnabled, true);
assert.strictEqual(g.settings.audioEnabled, true, 'the audio switch is on by default');
assert.strictEqual(g.settings.audioBase, 'audio/', 'the packaged bank is the only source');
g.setSetting('musicVolume', 0.25);
g.setSetting('sfxVolume', 0.5);
g.setSetting('showAI', true);
g.setSetting('renderDetails', false);
g.setSetting('typingEnabled', false);
g.setSetting('audioEnabled', false);
assert.strictEqual(g.audio.settings.musicVolume, 0.25);
assert.strictEqual(g.audio.base, '', 'the switch mutes every clip');
assert.strictEqual(g.renderer.showAiDebug, true);
assert.strictEqual(g.hud.showAI, true);
assert.strictEqual(g.hud.minimapVisible, false);
assert.ok(store.data['user.config'], 'settings must be persisted');
const g2 = new Game(canvas, () => {}, null, store);
assert.strictEqual(g2.settings.musicVolume, 0.25);
assert.strictEqual(g2.settings.audioEnabled, false, 'the mute survives the next launch');
assert.strictEqual(g2.audio.base, '', 'a muted game opens no audio context');
assert.strictEqual(g2.hud.showAI, true);
assert.strictEqual(g2.audio.settings.musicVolume, 0.25);
g2.ensureMultiplayer();
assert.strictEqual(g2.multiplayer.client.typingEnabled, false, 'typing setting reaches the client');

// Turning the switch back on restores the packaged bank.
g2.setSetting('audioEnabled', true);
assert.strictEqual(g2.audio.base, 'audio/', 'the switch restores the packaged bank');
assert.ok(g2.audio.playlist.length > 0, 'the restored bank has a playlist');

// A configuration saved before the audio switch existed carries the old
// silent base; it must be migrated instead of keeping the game mute.
const oldStore = memoryStorage();
oldStore.setItem('user.config', JSON.stringify({ musicVolume: 0.5, audioBase: '' }));
const g3 = new Game(canvas, () => {}, null, oldStore);
assert.strictEqual(g3.settings.audioEnabled, true, 'an old config is migrated to audible');
assert.strictEqual(g3.settings.audioBase, 'audio/', 'an old silent config is migrated to the packaged bank');
assert.strictEqual(g3.audio.base, 'audio/');
assert.strictEqual(g3.settings.musicVolume, 0.5, 'the other settings survive the migration');
// Once migrated the user's own choice sticks.
g3.setSetting('audioEnabled', false);
const g4 = new Game(canvas, () => {}, null, oldStore);
assert.strictEqual(g4.settings.audioEnabled, false, 'a deliberate mute survives the next launch');
assert.strictEqual(g4.audio.base, '');

// The mission runs with a battle track and stops it again when it ends.
const g5 = new Game(canvas, () => {}, null, memoryStorage());
g5.setState('playing');
assert.strictEqual(g5.audio.musicPlaying, true, 'entering a battle starts the music');
assert.ok(g5.audio.played.some(p => p.music), 'a battle track is played');
g5.setState('menu');
assert.strictEqual(g5.audio.musicPlaying, false, 'leaving the battle stops the music');

// BaseMenuScreen: the menu/lobby theme loops across menu navigation and comes
// back after a mission, while the battle playlist stays silent.
assert.ok(g5.audio.played.some(p => p.file === MENU_MUSIC),
  'returning to the menu starts the packaged menu theme');
assert.strictEqual(g5.audio.menuMusicPlaying, true, 'the menu theme is active on the menu');
g5.setState('lobby');
assert.strictEqual(g5.audio.menuMusicPlaying, true, 'menu navigation keeps the theme active');

// BaseMenuScreen: every menu that returns to the main menu shares the lobby's
// bottom-right anchor (the main menu's "Exit" goes to the splash, not back).
// The back button is also first in the hit-test list and drawn after the
// scrolled rows, so a row scrolling under the corner can neither swallow the
// tap nor paint over the control.
const BACK_SCREENS = ['lobby', 'campaign', 'skirmish', 'options', 'manual',
  'credits', 'load', 'tutorial'];
for (const key of BACK_SCREENS) {
  const s = g2.screens[key];
  assert.ok(s.back && s.back.data.kind === 'back', `${key} must expose its back button`);
  assert.ok(s.back.x > g2.ui.w / 2 && s.back.y < 180,
    `${key} back button must sit in the bottom-right corner`);
  assert.ok(s.backPanel && Math.abs(s.backPanel.x + s.backPanel.w - (g2.ui.w - 18)) < 1,
    `${key} back frame must be right-anchored`);
  assert.strictEqual(s.allButtons()[0], s.back,
    `${key} back button must win hit testing over scrolled rows`);
}

function backDrawOrder(screen) {
  const events = [];
  const realUi = screen.ui, realBackground = screen.background;
  screen.background = null;
  screen.ui = {
    w: realUi.w, h: realUi.h, gui: {}, images: {}, font: null, ctx: ctxStub,
    ninePatch() {},
    drawRegion(img, src) { if (src === FRAMES.backPanel) events.push('frame'); },
    drawButton(b) { events.push(b === screen.back ? 'back' : 'row'); },
    text() {}, wrap(s) { return [String(s == null ? '' : s)]; }, lineHeight() { return 20; },
    clipped(x, y, w, h, fn) { events.push('row'); fn(); },
  };
  try { screen.draw(16); } finally { screen.ui = realUi; screen.background = realBackground; }
  return events;
}
for (const key of BACK_SCREENS) {
  const order = backDrawOrder(g2.screens[key]);
  assert.ok(order.includes('frame') && order.includes('back'),
    `${key} must draw its back frame and button`);
  assert.ok(order.indexOf('frame') > order.lastIndexOf('row'),
    `${key} back frame must be drawn after the scrolled rows`);
  assert.ok(order.lastIndexOf('back') > order.indexOf('frame'),
    `${key} back button must be drawn over its frame`);
}

const lobbyLayout = new LobbyScreen(null, null, null);
lobbyLayout.layout(1280, 720);
assert.ok(lobbyLayout.back.x > 640 && lobbyLayout.back.y < 180,
  'the lobby back button must sit in the bottom-right corner');

// MenuActionListener: even a lobby action that returns no state change
// (hosting a room) must still make the click cue.
let lobbyClicks = 0;
const lobby = new LobbyScreen({ h: 720 }, null, {
  audio: { playClick() { lobbyClicks++; } },
});
lobby.buttons = [{
  down() { return true; }, move() { return false; },
  up() { return true; }, data: { kind: 'host' },
}];
assert.strictEqual(lobby.pointerUp(10, 10), null, 'hosting a room changes no screen state');
assert.strictEqual(lobbyClicks, 1, 'a lobby button tap makes the click cue');
lobby.buttons[0].data.kind = 'back';
assert.strictEqual(lobby.pointerUp(10, 10), 'menu');
assert.strictEqual(lobbyClicks, 2, 'the back button makes the click cue too');

// OptionsScreen: every UserConfig equivalent row, no demo behaviour.
const opts = g2.screens.options;
const keys = opts.rows.map(r => r.key);
for (const k of ['worldSpeed', 'musicVolume', 'sfxVolume', 'language', 'showAI',
  'renderDetails', 'renderQuality', 'showTutorial', 'statistics', 'touchScroll',
  'typingEnabled', 'audioEnabled']) {
  assert.ok(keys.includes(k), `missing option ${k}`);
}
assert.ok(keys.indexOf('audioBase') < 0, 'the audio source is a switch, not a list of bases');
const audioRow = opts.rows[keys.indexOf('audioEnabled')];
assert.deepStrictEqual(audioRow.values, [false, true], 'the audio row is an on/off switch');
assert.ok(opts.rows.every(r => r.y >= opts.inner.y && r.y + 44 <= opts.inner.y + opts.inner.h),
  'all option rows must fit the panel');
const beforeIdx = keys.indexOf('musicVolume');
const musicRow = opts.rows[beforeIdx];
const before = g2.settings.musicVolume;
opts.onButton({ data: { kind: 'next', key: 'musicVolume' } });
assert.notStrictEqual(g2.settings.musicVolume, before);
assert.strictEqual(g2.settings.musicVolume, musicRow.values[musicRow.values.indexOf(before) + 1]);
assert.strictEqual(JSON.parse(store.data['user.config']).musicVolume, g2.settings.musicVolume);
opts.drawRows();
opts.draw(16);

// --- Original unit frames and vertical flag/health overlays ---
const parsed = parseUnitCfg(fs.readFileSync(path.join(root, 'assets/graphic_unit.cfg'), 'utf8'));
assert.strictEqual(Object.keys(parsed).length, 22);
assert.strictEqual(parsed.HUMVEE.items.length, 8);
assert.deepStrictEqual([parsed.HUMVEE.items[0].hx, parsed.HUMVEE.items[0].hy], [-18, -34],
  'HUD anchor comes from the first two cfg columns');
assert.strictEqual(parsed.HUMVEE.items[0].frames[0].x, -32, 'sprite is anchored at cx - w/2');
assert.strictEqual(parsed.HUMVEE.items[0].frames[0].u, 0);
assert.strictEqual(parsed.HUMVEE.items[0].frames[0].v, 1744);
assert.strictEqual(parsed.GENERAL.items[0].frames[0].u, 512, 'fx offsets UV, not the screen position');
assert.strictEqual(parsed.BASE_STATION.items[0], null);
assert.ok(parsed.BASE_STATION.items[1], 'structures define the diagonal cfg columns only');
assert.strictEqual(parsed.INFANTRY.sheet, 'infantry.png', 'infantry must use its own texture sheet');
assert.strictEqual(parsed.INFANTRY.items[0].frames[0].w, 144);
assert.strictEqual(parsed.FIGHTER_PLANE.items[0].frames.length, 0, 'T-only rows are timed loops');
assert.ok(timedFrame(parsed.HELICOPTER.items[0], 0), 'helicopter rotor must animate on time');
assert.strictEqual(progressFrame(parsed.BASE_STATION.items[1], false, 0).kind, 'S');

const drawCalls = [];
const fillCalls = [];
const renderCtx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (...a) => drawCalls.push(a);
    if (k === 'fillRect') return (...a) => fillCalls.push(a);
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const atlas = { width: 2048 };
const flags = { width: 256 };
const raster = {
  ready: true, units: parsed, sites: {},
  images: { 'texture_tiles.png': { width: 1024 }, 'texture_units.png': atlas, 'texture_flags_xxx.png': flags },
};
const renderer = new Renderer({ width: 1280, height: 720, getContext: () => renderCtx }, raster);
renderer.useSprites = true;
renderer.cameraX = 0; renderer.cameraY = 0; renderer.offsetX = 640; renderer.offsetY = 250;
const hasFrame = (img, u, v, w, h) => drawCalls.some(c => c[0] === img && c[1] === u && c[2] === v && c[3] === w && c[4] === h);
const testUnit = {
  id: 5, typeId: 1, owner: 0, x: 0, y: 0, dir: 0, angle: 0,
  health: 1000, progress: 0, moveProgress: 0, guarding: false, rank: 3,
  groupId: 3, orderMode: 'guard', hostedAuto: false, subUnits: [],
};
const testWorld = {
  time: 0, players: [{ id: 0, nation: 'USA' }], unitById: () => null,
};
renderer.drawUnit(testWorld, testUnit);
assert.ok(hasFrame(atlas, 0, 1744, 64, 64), 'humvee must draw its real cfg frame');
assert.ok(hasFrame(atlas, 144, 1216, 16, 32), 'full health uses the 16x32 vertical bar frame');
assert.ok(drawCalls.some(c => c[0] === flags && c[1] % 32 === 0 && c[2] === 0 && c[3] === 32 && c[4] === 32),
  'USA flag must come from texture_flags_xxx.png (faction row 0, animated wave column)');
assert.ok(hasFrame(atlas, 416, 1168, 32, 16), 'rank 3 badge');
assert.ok(hasFrame(atlas, 320, 1152, 16, 16), 'group 3 digit badge');
assert.ok(!fillCalls.some(c => c[3] === 28 && c[4] === 4), 'no 28x4 horizontal health bar');
drawCalls.length = 0;
renderer.drawUnit(testWorld, { ...testUnit, health: 500 });
assert.ok(hasFrame(atlas, 64, 1216, 16, 32), 'half health uses the 5th vertical bar frame');
// Missing atlas (e.g. wx cfg/subpackage read failure) still shows the
// original vertical 10-segment bar + flag instead of an invisible unit.
drawCalls.length = 0; fillCalls.length = 0;
raster.images['texture_units.png'] = null;
raster.images['texture_flags_xxx.png'] = null;
renderer.drawUnit(testWorld, testUnit);
assert.ok(fillCalls.length > 10, 'fallback must draw the segmented vertical bar and flag');
assert.ok(fillCalls.every(c => c[3] !== 28 || c[4] !== 4), 'fallback must not restore the horizontal bar');
raster.images['texture_units.png'] = atlas;
raster.images['texture_flags_xxx.png'] = flags;

// --- Package governance ---
const assets = new Assets('./');
assert.deepStrictEqual(SUBPKG_IMAGES, ['texture_units.png', 'texture_gui.png']);
assert.strictEqual(assets.path('texture_units.png'), './subpkg/texture_units.png');
assert.strictEqual(assets.path('texture_gui.png'), './subpkg/texture_gui.png');
assert.strictEqual(assets.path('texture_tiles.png'), './assets/texture_tiles.png');
assert.strictEqual(assets.path('graphic_unit.cfg'), './assets/graphic_unit.cfg');
assert.strictEqual(typeof loadSubpackage('ui').then, 'function');

// --- Image path candidates ---
// WeChat resolves local resources against the code package root, so the
// package-root spelling must come first; the "./" form is only a fallback
// for the browser preview.
const ROOTED_CANDIDATES = ['subpkg/texture_units.png', './subpkg/texture_units.png', '/subpkg/texture_units.png'];
assert.deepStrictEqual(resourcePathCandidates('./subpkg/texture_units.png'), ROOTED_CANDIDATES);
assert.deepStrictEqual(resourcePathCandidates('subpkg/texture_units.png'), ROOTED_CANDIDATES);
assert.deepStrictEqual(resourcePathCandidates('./assets/texture_tiles.png')[0], 'assets/texture_tiles.png');
assert.strictEqual(resourcePathCandidates('').length, 0);
assert.strictEqual(resourcePathCandidates('./a.png').length, 3);

const gameJson = JSON.parse(fs.readFileSync(path.join(root, 'game.json'), 'utf8'));
assert.ok(gameJson.subpackages.some(s => s.name === 'ui' && s.root === 'subpkg/'));
assert.ok(gameJson.subpackages.some(s => s.name === 'audio' && s.root === 'audio/'),
  'the sound bank must live in its own subpackage');
const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
assert.ok(project.packOptions.ignore.some(i => i.value === 'tools'), 'tools must not be packed');
assert.ok(project.packOptions.ignore.some(i => i.value === 'bundle.js'), 'H5 bundle must not be packed');

// Text assets are embedded so a device where FileSystemManager cannot read
// code-package files still gets real unit frames and the original BMFont.
const { TEXTS, textFor } = require('../js/embedded-text.js');
assert.ok(TEXTS['graphic_unit.cfg'].includes('unit: HUMVEE'));
assert.ok(TEXTS['graphic_site.cfg'].includes('site:'));
assert.ok(TEXTS['font_default_zh.fnt'].includes('char id='));
assert.strictEqual(textFor('./assets/graphic_unit.cfg'), TEXTS['graphic_unit.cfg']);
assert.strictEqual(textFor('./subpkg/font_default_zh.fnt'), TEXTS['font_default_zh.fnt']);
assert.strictEqual(textFor('unknown.bin'), null);
assert.strictEqual(TEXTS['graphic_unit.cfg'], fs.readFileSync(path.join(root, 'assets/graphic_unit.cfg'), 'utf8'),
  'embedded unit cfg must match the source file');

const ignored = new Set(['tools', '.git']);
function walk(dir, rel, out) {
  for (const name of fs.readdirSync(dir)) {
    const r = rel ? `${rel}/${name}` : name;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) { if (ignored.has(r)) continue; walk(full, r, out); }
    else if (r !== 'index.html' && r !== 'bundle.js' && !/\.qa|^\./.test(name)) out.push({ rel: r, size: st.size });
  }
}
const files = [];
walk(root, '', files);
const mainSize = files.filter(f => !f.rel.startsWith('subpkg/') && !f.rel.startsWith('audio/'))
  .reduce((n, f) => n + f.size, 0);
const subSize = files.filter(f => f.rel.startsWith('subpkg/')).reduce((n, f) => n + f.size, 0);
const audioSize = files.filter(f => f.rel.startsWith('audio/')).reduce((n, f) => n + f.size, 0);
assert.ok(mainSize < 4 * 1024 * 1024, `main package ${mainSize} must be < 4MB`);
// WeChat allows 4MB for the main package and 30MB for the whole game. The
// original BaseMenuScreen theme (music_inmenu.mp3, 149s) ships so the lobby
// and every menu have background music; that uses most of the remaining
// headroom, so the guard sits just below the hard 30MB limit.
assert.ok(mainSize + subSize + audioSize < 29.8 * 1024 * 1024,
  `total ${mainSize + subSize + audioSize} must be < 29.8MB`);
assert.ok(audioSize > 1024 * 1024, 'the sound bank must really be packaged');
// Every clip the manifest declares has to exist inside the subpackage.
for (const f of AUDIO_FILES) {
  assert.ok(fs.existsSync(path.join(root, 'audio', f)), `packaged clip missing: ${f}`);
}
const packedDir = fs.readdirSync(path.join(root, 'audio'))
  .filter(n => /\.(wav|mp3)$/.test(n)).sort();
assert.deepStrictEqual(packedDir, AUDIO_FILES.slice().sort(),
  'the packaged clips must match the runtime manifest');
for (const f of ['subpkg/texture_units.png', 'subpkg/texture_gui.png', 'subpkg/font_default_zh.fnt',
  'subpkg/texture_font_zh.png', 'assets/texture_tiles.png', 'assets/infantry.png',
  'assets/texture_flags_xxx.png', 'assets/graphic_unit.cfg', 'assets/graphic_site.cfg',
  'js/embedded-text.js', 'js/audio-manifest.js', 'bundle.js', 'game.js']) {
  assert.ok(fs.existsSync(path.join(root, f)), `runtime file missing: ${f}`);
}

// --- WeChat mini-game entry boot with a wx API stub ---
// Runs the real game.js entry, so the subpackage loader, wx image / filesystem /
// storage / audio paths and the touch handlers are exercised without DevTools.
async function wxBoot() {
  const wxCtx = new Proxy({}, {
    get(t, k) {
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (typeof t[k] === 'undefined') return () => {};
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  const storeData = {};
  const touches = {};
  let subpkgLoads = 0;
  const subpkgNames = [];
  let rafCalls = 0;
  let audioContexts = 0;
  const audioSrcs = [];
  const audioOptions = [];
  const fsReads = [];
  const wxStub = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => wxCtx }),
    getSystemInfoSync: () => ({
      windowWidth: 1280, windowHeight: 720, screenWidth: 1280, screenHeight: 720,
      safeArea: { left: 0, top: 0, right: 1280, bottom: 720 },
    }),
    // On some WeChat runtimes code-package files are not readable via
    // FileSystemManager. Text must still load from the embedded module.
    getFileSystemManager: () => ({
      readFileSync: (p) => { fsReads.push(p); throw new Error('code package text unavailable: ' + p); },
    }),
    createImage: () => {
      const img = { width: 2048, height: 2048, onload: null, onerror: null };
      let src = '';
      Object.defineProperty(img, 'src', {
        get: () => src,
        set: (v) => { src = v; setTimeout(() => img.onload && img.onload(), 0); },
      });
      return img;
    },
    loadSubpackage: ({ name, success, fail }) => {
      assert.ok(name === 'ui' || name === 'audio', 'unexpected subpackage: ' + name);
      subpkgLoads++;
      subpkgNames.push(name);
      if (success) success();
      if (fail) { /* unused */ }
      return { onProgressUpdate() {} };
    },
    getStorageSync: (k) => (k in storeData ? storeData[k] : ''),
    setStorageSync: (k, v) => { storeData[k] = v; },
    removeStorageSync: (k) => { delete storeData[k]; },
    onTouchStart: (h) => { touches.start = h; },
    onTouchMove: (h) => { touches.move = h; },
    onTouchEnd: (h) => { touches.end = h; },
    onTouchCancel: (h) => { touches.cancel = h; },
    requestAnimationFrame: () => { rafCalls++; return 0; },
    getMenuButtonBoundingClientRect: () => ({ left: 1180, right: 1270, top: 8, bottom: 40 }),
    createInnerAudioContext: () => {
      audioContexts++;
      const ctx = {
        src: '', volume: 1, loop: false, paused: true,
        play() { this.paused = false; },
        stop() { this.paused = true; },
        pause() { this.paused = true; },
        destroy() {},
      };
      audioSrcs.push(ctx);
      return ctx;
    },
    setInnerAudioOption: (opts) => { audioOptions.push(opts); },
    showKeyboard() {}, hideKeyboard() {}, onKeyboardInput() {}, onKeyboardConfirm() {},
  };
  const win = { innerWidth: 1280, innerHeight: 720, addEventListener() {} };
  global.wx = wxStub;
  global.window = win;
  global.requestAnimationFrame = wxStub.requestAnimationFrame;
  try {
    delete require.cache[require.resolve('../game.js')];
    require('../game.js');
    await new Promise(r => setTimeout(r, 60));
    const g = win.__dsf;
    assert.ok(g, 'wx entry must expose the game');
    assert.strictEqual(subpkgLoads, 2, 'the ui and audio subpackages are downloaded once each');
    assert.deepStrictEqual(subpkgNames.sort(), ['audio', 'ui'],
      'the UI phase joins the running ui download instead of starting a second one');
    assert.ok(rafCalls >= 1, 'game loop must start on wx');
    assert.ok(g.ui.ready && g.ui.font.glyphs.size > 3000, 'original BMFont must load without FileSystemManager');
    assert.ok(g.ui.gui && g.ui.gui.width, 'texture_gui.png must load from the subpackage');
    assert.ok(g.assets.ready && Object.keys(g.assets.units).length === 22,
      'all 22 unit frames must load when packaged text is unreadable');
    assert.strictEqual(g.assets.units.HUMVEE.items[0].frames[0].v, 1744,
      'real sprite UVs, not fallback shapes');
    assert.strictEqual(fsReads.length, 0, 'text assets must not depend on wx FileSystemManager');
    assert.ok(g.assets.images['texture_units.png'], 'texture_units.png must load from the subpackage');
    assert.ok(g.assets.images['texture_flags_xxx.png'], 'faction flags must load for unit overlays');
    assert.ok(g.settings.worldSpeed === 1 && g.settings.typingEnabled === true);
    assert.ok(g.safeInsets.top >= 44, 'wx capsule safe area must be applied');
    // The first launch shows the loading artwork and the bar follows the
    // files that are really there.
    assert.ok(g.loadingOverlay, 'the loading artwork must be on screen during the boot');
    assert.strictEqual(bootProgress.ratio(), 1, 'the loading bar is full when every file is there');
    assert.strictEqual(g.loadingOverlay.update(1000), 0, 'the artwork fades out');
    g.drawScreen(16, Date.now());
    assert.strictEqual(g.loadingOverlay, null, 'the artwork is gone after the fade');
    for (const k of ['start', 'move', 'end', 'cancel']) assert.strictEqual(typeof touches[k], 'function');
    g.setState('menu');
    // BaseMenuScreen: the lobby/menu opens one looping theme from the bank.
    assert.strictEqual(audioContexts, 1, 'the menu starts the menu theme');
    assert.strictEqual(audioSrcs[0].src, 'audio/music_inmenu.mp3',
      'the menu theme comes from the packaged sound bank');
    assert.strictEqual(audioSrcs[0].loop, true, 'the menu theme loops');
    g.setState('lobby');
    g.setState('options');
    assert.strictEqual(audioContexts, 1, 'menu navigation reuses one theme context');
    assert.strictEqual(g.screens.options.rows.length, 12);
    g.setSetting('musicVolume', 0.25);
    assert.ok(storeData['user.config'] && JSON.parse(storeData['user.config']).musicVolume === 0.25,
      'settings must persist through wx storage');
    g.touchStart([{ identifier: 0, clientX: 20, clientY: 20 }]);
    g.touchEnd([], [{ identifier: 0, clientX: 20, clientY: 20 }]);
    g.audio.playClick();
    assert.strictEqual(g.settings.audioEnabled, true);
    assert.strictEqual(g.settings.audioBase, 'audio/');
    assert.strictEqual(audioContexts, 2, 'a cue opens one audio context');
    const clickCtx = audioSrcs.find(c => c.src === 'audio/audio_click.wav');
    assert.ok(clickCtx, 'the clip is addressed against the code package root');
    assert.strictEqual(clickCtx.obeyMuteSwitch, false,
      'the iOS mute switch must not silence the game');
    assert.ok(audioOptions.length === 1 && audioOptions[0].obeyMuteSwitch === false,
      'the global audio option must ignore the mute switch');
    // Entering a battle pauses the menu theme and opens a battle track.
    g.setState('playing');
    assert.strictEqual(audioSrcs[0].paused, true, 'the menu theme pauses for battle');
    const musicCtx = audioSrcs.find(c => c.src.indexOf('audio/music_ingame_') === 0);
    assert.ok(musicCtx, 'the battle music must open an audio context');
    assert.strictEqual(musicCtx.src.indexOf('audio/music_ingame_'), 0,
      'the battle track comes from the packaged sound bank: ' + musicCtx.src);
    // The options switch is the only control: off must mute everything.
    const contextsBefore = audioContexts;
    g.setSetting('audioEnabled', false);
    g.audio.playClick();
    g.setState('menu');
    g.setState('playing');
    assert.strictEqual(audioContexts, contextsBefore, 'a muted game opens no audio context');
    g.setSetting('audioEnabled', true);
    g.audio.playClick();
    assert.strictEqual(audioContexts, contextsBefore + 1, 'switching on restores the sound');
  } finally {
    delete global.wx;
    delete global.window;
    delete global.requestAnimationFrame;
  }
  console.log('WXBOOT_OK entry subpkg font cfg storage touch audio');
  console.log(`PLATFORM_OK audio ${ALL_SFX.length} music ${MUSIC_FILES.length} config ${keys.length} main ${(mainSize / 1048576).toFixed(2)}MB total ${((mainSize + subSize + audioSize) / 1048576).toFixed(2)}MB`);
}

// --- Real-device boot: the code package root is the only valid image path ---
// On a phone WeChat resolves local resources against the code package root;
// a "./subpkg/x.png" src silently fails to decode even though the DevTools
// simulator accepts it. That mismatch used to leave the phone on a bare
// "DESERT STORMFRONT" placeholder, so the loader must fall back to the
// package-root spelling and still bring up every texture.
async function wxDeviceBoot() {
  const ctxStub = new Proxy({}, {
    get(t, k) {
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (typeof t[k] === 'undefined') return () => {};
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  const attempted = [];
  const storeData = {};
  const wxStub = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctxStub }),
    getSystemInfoSync: () => ({
      windowWidth: 1280, windowHeight: 720, screenWidth: 1280, screenHeight: 720,
      safeArea: { left: 0, top: 0, right: 1280, bottom: 720 },
    }),
    getFileSystemManager: () => ({
      readFileSync: (p) => { throw new Error('code package text unavailable: ' + p); },
    }),
    // Device behaviour: only the code-package-root path decodes.
    createImage: () => {
      const img = { width: 2048, height: 2048, onload: null, onerror: null };
      let src = '';
      Object.defineProperty(img, 'src', {
        get: () => src,
        set: (v) => {
          src = v;
          attempted.push(v);
          setTimeout(() => {
            if (/^\.\//.test(v)) { if (img.onerror) img.onerror(); }
            else if (img.onload) img.onload();
          }, 0);
        },
      });
      return img;
    },
    loadSubpackage: ({ name, success }) => { if (success) success(); return { onProgressUpdate() {} }; },
    getStorageSync: (k) => (k in storeData ? storeData[k] : ''),
    setStorageSync: (k, v) => { storeData[k] = v; },
    removeStorageSync: (k) => { delete storeData[k]; },
    onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {},
    requestAnimationFrame: () => 0,
    getMenuButtonBoundingClientRect: () => ({ left: 1180, right: 1270, top: 8, bottom: 40 }),
    createInnerAudioContext: () => ({ src: '', volume: 1, play() {}, stop() {}, pause() {}, destroy() {} }),
    showKeyboard() {}, hideKeyboard() {}, onKeyboardInput() {}, onKeyboardConfirm() {},
  };
  const win = { innerWidth: 1280, innerHeight: 720, addEventListener() {} };
  global.wx = wxStub;
  global.window = win;
  global.requestAnimationFrame = wxStub.requestAnimationFrame;
  try {
    delete require.cache[require.resolve('../game.js')];
    require('../game.js');
    await new Promise(r => setTimeout(r, 120));
    const g = win.__dsf;
    assert.ok(g, 'device boot must expose the game');
    assert.ok(g.ui.ready, 'UI must finish loading on a device');
    assert.ok(g.ui.images['logo_application.png'], 'launcher logo must load on a device');
    assert.ok(g.ui.images['launcher_bg.png'], 'launcher background must load on a device');
    assert.ok(g.ui.gui && g.ui.gui.width, 'texture_gui.png must load on a device');
    assert.ok(g.assets.images['texture_units.png'], 'texture_units.png must load on a device');
    assert.ok(g.assets.images['texture_tiles.png'], 'texture_tiles.png must load on a device');
    assert.ok(g.ui.font && g.ui.font.glyphs.size > 3000, 'BMFont must load on a device');
    assert.deepStrictEqual(g.loadErrors(), [], 'a device boot must report no load errors');
    // The package-root spelling has to be tried before the "./" one.
    assert.ok(attempted.length > 0 && attempted[0].indexOf('./') !== 0,
      'the code package root path must be tried first: ' + attempted[0]);
  } finally {
    delete global.wx;
    delete global.window;
    delete global.requestAnimationFrame;
  }
  console.log('WXDEVICE_OK package-root image paths on a real device');
}

// --- Device pixel ratio: the picture must be drawn in physical pixels ---
// Since WeChat 7.0.3 the platform no longer scales the on-screen canvas up to
// the screen: whatever size the game sets is the size the system draws. A
// canvas of logical size alone is therefore stretched by the system and the
// phone picture turns soft. The game has to size the backing store with the
// device pixel ratio and scale the context, while the layout and the hit
// tests keep their logical pixels.
function dprMathTest() {
  const {
    computeRenderScale, nextLowerScale, renderScaleForQuality, pixelRatioOf,
  } = require('../js/display.js');
  assert.strictEqual(pixelRatioOf(null), 1);
  assert.strictEqual(pixelRatioOf({ pixelRatio: 3 }), 3);
  assert.strictEqual(computeRenderScale(844, 390, 3), 3, 'a 3x phone renders in 3x');
  assert.strictEqual(computeRenderScale(844, 390, 1), 1, 'a 1x screen stays at 1x');
  assert.strictEqual(computeRenderScale(844, 390, 2.75), 2.75,
    'a quarter step keeps the 128 pixel tiles on the device grid');
  assert.strictEqual(computeRenderScale(844, 390, 4), 3, 'the render scale is capped at 3');
  assert.ok(computeRenderScale(4096, 4096, 3) <= 1,
    'a huge screen falls back below the device pixel ratio');
  const budget = computeRenderScale(2000, 2000, 3);
  assert.ok(budget < 3 && budget >= 0.75, 'a huge canvas is limited by the pixel budget: ' + budget);
  assert.strictEqual(nextLowerScale(3), 2);
  assert.strictEqual(nextLowerScale(2), 1.5);
  assert.strictEqual(nextLowerScale(1.5), 1);
  assert.strictEqual(nextLowerScale(1), 0, 'the ladder ends at 1x');
  assert.strictEqual(renderScaleForQuality('smooth', 3, 844, 390), 1);
  assert.strictEqual(renderScaleForQuality('balanced', 3, 844, 390), 2);
  assert.strictEqual(renderScaleForQuality('high', 3, 844, 390), 3);
  assert.strictEqual(renderScaleForQuality('auto', 3, 844, 390), 3);
}

// The world stub of the renderer tests: enough for a terrain frame.
function stubWorld() {
  return {
    time: 0, width: 6, height: 6, mode: {},
    players: [{ id: 0 }],
    units: [],
    grid: { cornerMask: () => 0 },
    map: { sites: [] },
    player: () => ({ id: 0, resources: 0 }),
    isDestroyed: () => false,
    isUnitVisible: () => true,
    gameOver: null,
  };
}

async function dprBoot() {
  const transforms = [];
  const canvases = [];
  const calls = { fill: 0, draw: 0 };
  const makeCtx = (record) => new Proxy({}, {
    get(t, k) {
      if (k === 'setTransform') return (...a) => { if (record) transforms.push(a); };
      if (k === 'fillRect') return () => { calls.fill++; };
      if (k === 'drawImage') return () => { calls.draw++; };
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (typeof t[k] === 'undefined') return () => {};
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  const ctxStub = makeCtx(true);
  const storeData = {};
  const wxStub = {
    createCanvas: () => {
      const c = { width: 844, height: 390, getContext: () => ctxStub };
      canvases.push(c);
      return c;
    },
    getSystemInfoSync: () => ({
      windowWidth: 844, windowHeight: 390, screenWidth: 844, screenHeight: 390,
      pixelRatio: 3, safeArea: { left: 0, top: 0, right: 844, bottom: 390 },
    }),
    getFileSystemManager: () => ({
      readFileSync: (p) => { throw new Error('code package text unavailable: ' + p); },
    }),
    createImage: () => {
      const img = { width: 2048, height: 2048, onload: null, onerror: null };
      let src = '';
      Object.defineProperty(img, 'src', {
        get: () => src,
        set: (v) => { src = v; setTimeout(() => img.onload && img.onload(), 0); },
      });
      return img;
    },
    loadSubpackage: ({ success }) => { if (success) success(); return { onProgressUpdate() {} }; },
    getStorageSync: (k) => (k in storeData ? storeData[k] : ''),
    setStorageSync: (k, v) => { storeData[k] = v; },
    removeStorageSync: (k) => { delete storeData[k]; },
    onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {},
    requestAnimationFrame: () => 0,
    getMenuButtonBoundingClientRect: () => ({ left: 754, right: 844, top: 8, bottom: 40 }),
    createInnerAudioContext: () => ({ src: '', volume: 1, play() {}, stop() {}, pause() {}, destroy() {} }),
    showKeyboard() {}, hideKeyboard() {}, onKeyboardInput() {}, onKeyboardConfirm() {},
  };
  const win = { innerWidth: 844, innerHeight: 390, addEventListener() {} };
  global.wx = wxStub;
  global.window = win;
  global.requestAnimationFrame = wxStub.requestAnimationFrame;
  try {
    delete require.cache[require.resolve('../game.js')];
    require('../game.js');
    await new Promise(r => setTimeout(r, 120));
    const g = win.__dsf;
    assert.ok(g, 'the device pixel boot must expose the game');
    const main = canvases[0];
    assert.strictEqual(main.width, 2532, 'the backing store carries the device pixels');
    assert.strictEqual(main.height, 1170);
    assert.strictEqual(g.renderScale, 3, 'the frame is drawn in 3x');
    assert.strictEqual(g.autoQuality, false, 'the scale chosen at load time is locked');
    g.updateRenderQuality(200);
    assert.strictEqual(g.renderScale, 3, 'a slow frame cannot lower the locked scale mid-game');
    assert.strictEqual(g.renderer.viewW, 844, 'the layout keeps the logical width');
    assert.strictEqual(g.renderer.viewH, 390);
    assert.strictEqual(g.ui.canvasW, 844, 'the menu keeps the logical width');
    // The context carries the device scale ...
    g.ui.begin();
    assert.deepStrictEqual(transforms[transforms.length - 2].slice(0, 4), [3, 0, 0, 3],
      'the menu background covers the physical canvas');
    assert.deepStrictEqual(transforms[transforms.length - 1].slice(0, 4),
      [g.ui.scale * 3, 0, 0, g.ui.scale * 3], 'the menu content is scaled by the device ratio');
    // ... and the logical picture does not move: the same logical viewport
    // draws the same tiles and picks the same tiles as a 1x screen.
    const reference = new Game(
      { width: 844, height: 390, getContext: () => makeCtx(false) },
      () => {}, g.assets, memoryStorage());
    reference.setViewport(844, 390, 844, 390);
    reference.renderer.offsetY = g.renderer.offsetY;
    reference.renderer.hud = null;
    g.renderer.hud = null;
    const world = stubWorld();
    calls.fill = 0; calls.draw = 0;
    reference.renderer.render(world);
    const referenceFills = calls.fill;
    const referenceDraws = calls.draw;
    calls.fill = 0; calls.draw = 0;
    g.renderer.render(world);
    assert.strictEqual(calls.fill, referenceFills, 'the same logical picture is drawn at every scale');
    assert.strictEqual(calls.draw, referenceDraws);
    assert.deepStrictEqual(g.renderer.visibleTileBounds(), reference.renderer.visibleTileBounds(),
      'the visible tiles do not depend on the render scale');
    // The touch coordinates stay logical: a tap at the same place picks the
    // same tile no matter how many device pixels the frame has.
    assert.deepStrictEqual(g.renderer.screenToWorld(300, 200), reference.renderer.screenToWorld(300, 200),
      'the hit test does not move with the render scale');
    assert.deepStrictEqual(g.ui.toLogical(300, 200), reference.ui.toLogical(300, 200));
  } finally {
    delete global.wx;
    delete global.window;
    delete global.requestAnimationFrame;
  }
  console.log('DPR_OK device pixel canvas, unchanged logical picture and hit tests');
}

// --- The UI textures and the sound bank are downloaded in parallel ---
// Both subpackages are independent, so the boot must fetch them together and
// the progress bar must follow the slower one.
async function parallelSubpackageTest() {
  const requested = [];
  const progress = [];
  // The boot test already downloaded both packages; start from a clean slate.
  clearSubpackageCache();
  const wxStub = {
    createImage: () => {
      const img = { width: 8, height: 8, onload: null, onerror: null };
      let src = '';
      Object.defineProperty(img, 'src', {
        get: () => src,
        set: (v) => { src = v; setTimeout(() => img.onload && img.onload(), 0); },
      });
      return img;
    },
    loadSubpackage: ({ name, success }) => {
      requested.push(name);
      if (success) success();
      return {
        onProgressUpdate(cb) {
          // The sound bank is the bigger download and finishes last.
          // WeChat reports the progress in percent.
          setTimeout(() => cb({ progress: name === 'ui' ? 40 : 80 }), 0);
        },
      };
    },
  };
  global.wx = wxStub;
  try {
    await new Assets('./').load((p) => progress.push(p));
  } finally {
    delete global.wx;
  }
  assert.ok(requested.indexOf('ui') >= 0 && requested.indexOf('audio') >= 0,
    'both subpackages must be requested: ' + requested.join(','));
  // The downloads are reported on a 70% scale: 40% of the ui package and 80%
  // of the sound bank become 28% and 56% of the phase.
  assert.ok(progress.indexOf(28) >= 0, 'the ui download must be reported: ' + progress.join(','));
  assert.ok(progress.indexOf(56) >= 0, 'the sound bank download must be reported: ' + progress.join(','));
  assert.strictEqual(progress[progress.length - 1], 100, 'the phase ends at 100%');
  console.log('PARALLEL_OK ui + audio subpackages download together');
}

wxBoot()
  .then(parallelSubpackageTest)
  .then(wxDeviceBoot)
  .then(() => { dprMathTest(); return dprBoot(); })
  .catch((e) => { console.error(e); process.exitCode = 1; });
