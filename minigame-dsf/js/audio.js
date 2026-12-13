// GameAudio / GameEventSoundListener equivalent. The original bank is ~32MB,
// larger than the WeChat total-package cap, so the shipped clips live in the
// "audio" subpackage (see tools/pack-audio.js) and the rest can be fetched
// from a configurable remote base. All semantics (clip names, event->cue
// mapping, playlist shuffle, volumes, cooldowns) match
// src/com/desertstormfront/audio/GameAudio.java.
const { AMMO } = require('./data.js');
const { AUDIO_FILES } = require('./audio-manifest.js');

// WeChat resolves local resources against the code package root, so the
// packaged bank is addressed as "audio/<file>" - a "./audio/<file>" spelling
// only resolves inside the DevTools simulator and stays silent on a device.
const PACKAGE_AUDIO_BASE = 'audio/';

const MUSIC_FILES = Object.freeze([
  'music_ingame_black_monolith.mp3', 'music_ingame_call_for_heroes.mp3',
  'music_ingame_dark_lords.mp3', 'music_ingame_demigod.mp3',
  'music_ingame_divine_power.mp3', 'music_ingame_doomed_to_agony.mp3',
  'music_ingame_down_to_nothing.mp3', 'music_ingame_fist_of_might.mp3',
  'music_ingame_glorious_victory.mp3', 'music_ingame_glory_hunters.mp3',
  'music_ingame_heroic_tale.mp3', 'music_ingame_impossible_rise.mp3',
  'music_ingame_into_the_fray.mp3', 'music_ingame_kings_valor.mp3',
  'music_ingame_spirit_of_light.mp3', 'music_ingame_vast_lands.mp3',
]);

// BaseMenuScreen plays one looping theme on every menu/lobby screen; battle
// music is a separate shuffled playlist owned by GameScreen.
const MENU_MUSIC = 'music_inmenu.mp3';

const SFX = Object.freeze({
  time: 'audio_time.wav', click: 'audio_click.wav',
  unitReady: 'audio_unit_ready.wav', constructing: 'audio_constructing.wav',
  unitConstructed: 'audio_unit_constructed.wav', structureReady: 'audio_structure_ready.wav',
  squadReady: 'audio_squad_ready.wav', invalid: 'audio_invalid.wav',
  structureLost: 'audio_structure_lost.wav', impact: 'audio_impact.wav',
  explosion: 'audio_explosion.wav', structureCaptured: 'audio_structure_captured.wav',
  flagLost: 'audio_flag_lost.wav', flagTaken: 'audio_flag_taken.wav',
  underAttack: 'audio_under_attack.wav', playerEliminated: 'audio_player_eliminated.wav',
  unitLost: 'audio_unit_lost.wav', income: 'audio_income.wav',
  missionTerminated: 'audio_mission_terminated.wav',
});
const OK_CLIPS = Object.freeze([0, 1, 2, 3, 4, 5].map(i => `audio_ok_${i}.wav`));
const PROJECTILE_CLIPS = Object.freeze(AMMO.map(a => `audio_projectile_${a.key.toLowerCase()}.wav`));
const ALL_SFX = Object.freeze([...new Set([
  ...Object.values(SFX), ...OK_CLIPS, ...PROJECTILE_CLIPS,
])]);
const OUTCOME = Object.freeze({
  victory: ['music_success_song.mp3', 'music_success_text.mp3'],
  defeat: ['music_failure_song.mp3', 'music_failure_text.mp3'],
});

function defaultAudioFactory(url) {
  if (typeof wx !== 'undefined' && wx.createInnerAudioContext) {
    enableMuteSwitchBypass();
    const a = wx.createInnerAudioContext();
    // iOS keeps the context silent while the phone is on mute; a strategy
    // game should still be heard, so the mute switch must not gate it.
    try { a.obeyMuteSwitch = false; } catch (e) { /* ignore */ }
    a.src = encodeURI(url);
    return a;
  }
  if (typeof Audio !== 'undefined') {
    const a = new Audio(encodeURI(url));
    return a;
  }
  return null;
}

// wx.setInnerAudioOption() applies to every inner audio context of the app.
let muteSwitchOptionSet = false;
function enableMuteSwitchBypass() {
  if (muteSwitchOptionSet) return;
  muteSwitchOptionSet = true;
  if (typeof wx !== 'undefined' && wx.setInnerAudioOption) {
    try { wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true }); }
    catch (e) { /* older base library */ }
  }
}

// A base is either a remote prefix ("https://cdn/x/") or the packaged bank
// ("audio/"). Both are stored with a trailing slash so the clip name can be
// appended directly.
function normalizeBase(base) {
  let b = String(base === undefined || base === null ? '' : base).trim();
  if (!b) return '';
  b = b.replace(/^\.\//, '');
  if (b.charAt(b.length - 1) !== '/') b += '/';
  return b;
}

function isPackageBase(base) { return normalizeBase(base) === PACKAGE_AUDIO_BASE; }

class GameAudio {
  constructor(options) {
    const o = options || {};
    this.settings = o.settings || {};
    const base = o.base !== undefined ? o.base : this.settings.audioBase;
    // The packaged sound bank is the default source; an explicit empty base
    // still means "muted".
    this.base = normalizeBase(base === undefined || base === null ? PACKAGE_AUDIO_BASE : base);
    this.audioFactory = o.audioFactory || defaultAudioFactory;
    this.now = o.now || (() => Date.now());
    this.random = o.random || Math.random;
    this.clips = new Map();
    this.played = [];              // headless gate observes the event mapping
    this.playlist = [];
    this.musicIndex = 0;
    this.music = null;
    this.musicEnded = false;
    this.musicPlaying = false;
    this.menuMusic = null;
    this.menuMusicPlaying = false;
    this.timeWarningPlayed = false;
    this.lastUnderAttackAt = -1e9;
    this.lastImpactAt = -1e9;
    this.okIndex = 0;
    this.buildPlaylist();
  }

  // null = every clip may exist (remote base), a Set = the clips that are
  // really inside the package (empty when the game is muted).
  availableFiles() {
    if (!this.base) return new Set();
    if (isPackageBase(this.base)) return new Set(AUDIO_FILES);
    return null;
  }

  // MusicPlaylist holds the battle tracks; only the ones that actually ship
  // can be played from the package, the rest stay available over a CDN.
  buildPlaylist() {
    const avail = this.availableFiles();
    const list = avail ? MUSIC_FILES.filter(f => avail.has(f)) : MUSIC_FILES.slice();
    this.playlist = list;
    this.shuffle();
    return this.playlist;
  }

  shuffle() {
    // MusicPlaylist.shuffle(): deterministic Fisher-Yates with an injectable RNG.
    for (let i = this.playlist.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      const t = this.playlist[i]; this.playlist[i] = this.playlist[j]; this.playlist[j] = t;
    }
    this.musicIndex = 0;
    return this.playlist;
  }

  url(file) {
    return this.base + file;
  }

  // AudioClip.play(): one reusable context per clip, volume from UserConfig.
  // Clips that are not in the package are never handed to InnerAudioContext,
  // otherwise WeChat logs "readFile:fail <file> not found" on every cue.
  clip(file, music) {
    if (this.clips.has(file)) return this.clips.get(file);
    const avail = this.availableFiles();
    const known = avail === null || avail.has(file);
    const src = this.base && known ? this.url(file) : null;
    let a = null;
    if (src) {
      try { a = this.audioFactory(src); } catch (e) { a = null; }
    }
    const entry = { file, audio: a };
    if (a) {
      try { a.volume = music ? (this.settings.musicVolume || 0) : (this.settings.sfxVolume || 0); } catch (e) { /* ignore */ }
      // A missing or unreachable clip must fail once, not on every cue.
      if (typeof a.onError === 'function') {
        try {
          a.onError(() => {
            entry.audio = null;
            if (music) this.musicEnded = true;
            if (a.destroy) a.destroy();
          });
        } catch (e) { /* ignore */ }
      }
      // MusicPlaylist.update() advances the track when the current one ended.
      if (music && typeof a.onEnded === 'function') {
        try { a.onEnded(() => { this.musicEnded = true; }); } catch (e) { /* ignore */ }
      }
    }
    this.clips.set(file, entry);
    return entry;
  }

  // Changing the audio source invalidates every cached context (its src is
  // fixed at creation time), so they must be destroyed and rebuilt.
  setBase(base) {
    const next = normalizeBase(base);
    if (next === this.base) return this.base;
    this.base = next;
    for (const e of this.clips.values()) {
      if (e.audio && typeof e.audio.destroy === 'function') {
        try { e.audio.destroy(); } catch (e) { /* ignore */ }
      }
    }
    this.clips.clear();
    this.music = null;
    this.musicEnded = false;
    this.menuMusic = null;
    this.menuMusicPlaying = false;
    this.buildPlaylist();
    return this.base;
  }

  play(file, music) {
    if (!file) return false;
    const e = this.clip(file, music);
    const vol = music ? (this.settings.musicVolume || 0) : (this.settings.sfxVolume || 0);
    if (e.audio) {
      try {
        e.audio.volume = vol;
        // libGDX Sound.play() restarts the clip; on WeChat a stopped
        // context has to be rewound before it plays again.
        if (e.audio.stop) e.audio.stop();
        if (e.audio.seek) { try { e.audio.seek(0); } catch (err) { /* ignore */ } }
        if (e.audio.play) {
          const p = e.audio.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch (err) { /* remote clip unavailable */ }
    }
    this.played.push({ file, music: !!music, at: this.now() });
    // The log only exists for the headless gate; keep it bounded so a long
    // match cannot grow it without limit.
    if (this.played.length > 256) this.played.splice(0, this.played.length - 256);
    return true;
  }

  setVolumes(s) {
    if (s.musicVolume !== undefined) this.settings.musicVolume = s.musicVolume;
    if (s.sfxVolume !== undefined) this.settings.sfxVolume = s.sfxVolume;
    for (const [file, e] of this.clips) {
      const music = /\.(mp3)$/.test(file);
      if (e.audio) {
        try { e.audio.volume = music ? (this.settings.musicVolume || 0) : (this.settings.sfxVolume || 0); } catch (err) { /* ignore */ }
      }
    }
  }

  // Named cues (GameAudio.java:101-226).
  playTimeWarning() { if (!this.timeWarningPlayed) { this.timeWarningPlayed = true; return this.play(SFX.time); } return false; }
  playUnitReady() { return this.play(SFX.unitReady); }
  playStructureReady() { return this.play(SFX.structureReady); }
  playSquadReady() { return this.play(SFX.squadReady); }
  playOk() { return this.play(OK_CLIPS[Math.floor(this.random() * OK_CLIPS.length)]); }
  playInvalid() { return this.play(SFX.invalid); }
  playConstructing() { return this.play(SFX.constructing); }
  playUnitConstructed() { return this.play(SFX.unitConstructed); }
  playStructureCaptured() { return this.play(SFX.structureCaptured); }
  playStructureLost() { return this.play(SFX.structureLost); }
  playExplosion() { return this.play(SFX.explosion); }
  playUnitLost() { return this.play(SFX.unitLost); }
  playImpact() { return this.play(SFX.impact); }
  playProjectile(ammo) { return this.play(PROJECTILE_CLIPS[ammo]); }
  playFlagTaken() { return this.play(SFX.flagTaken); }
  playFlagLost() { return this.play(SFX.flagLost); }
  playIncome() { return this.play(SFX.income); }
  playPlayerEliminated() { return this.play(SFX.playerEliminated); }
  playMissionTerminated() { return this.play(SFX.missionTerminated); }
  playClick() { return this.play(SFX.click); }
  playUnderAttack(gameTime) {
    // GameAudio.playUnderAttack(): at most once per 10 game seconds.
    if (gameTime - this.lastUnderAttackAt < 10) return false;
    this.lastUnderAttackAt = gameTime;
    return this.play(SFX.underAttack);
  }
  playVictoryMusic() { return this.playOutcome('victory'); }
  playDefeatMusic() { return this.playOutcome('defeat'); }
  playOutcome(kind) {
    this.pauseMusic();
    const files = OUTCOME[kind] || OUTCOME.defeat;
    this.play(files[0], true);
    this.play(files[1]);
    return files;
  }

  playMusic() {
    if (!this.playlist.length) return null;
    this.musicPlaying = true;
    if (!this.music) {
      const file = this.playlist[this.musicIndex];
      this.music = this.clip(file, true);
      this.musicEnded = false;
    }
    if (this.music.audio) {
      try {
        this.music.audio.loop = false;
        this.music.audio.volume = this.settings.musicVolume || 0;
        const p = this.music.audio.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) { /* ignore */ }
    }
    this.played.push({ file: this.music.file, music: true, at: this.now() });
    return this.music.file;
  }
  pauseMusic() {
    this.musicPlaying = false;
    if (this.music && this.music.audio) { try { this.music.audio.pause && this.music.audio.pause(); } catch (e) { /* ignore */ } }
  }
  // BaseMenuScreen: one looping menu theme shared by every menu screen. It
  // owns its own context so the battle playlist keeps a separate state; an
  // already-playing theme is not restarted when moving between menus.
  playMenuMusic() {
    if (!this.base) return null;
    const avail = this.availableFiles();
    if (avail && !avail.has(MENU_MUSIC)) return null;
    if (this.menuMusicPlaying) return MENU_MUSIC;
    this.menuMusicPlaying = true;
    if (!this.menuMusic) this.menuMusic = this.clip(MENU_MUSIC, true);
    if (this.menuMusic.audio) {
      try {
        this.menuMusic.audio.loop = true;
        this.menuMusic.audio.volume = this.settings.musicVolume || 0;
        const p = this.menuMusic.audio.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) { /* ignore */ }
    }
    this.played.push({ file: MENU_MUSIC, music: true, at: this.now() });
    return MENU_MUSIC;
  }
  pauseMenuMusic() {
    this.menuMusicPlaying = false;
    if (this.menuMusic && this.menuMusic.audio) {
      try { this.menuMusic.audio.pause && this.menuMusic.audio.pause(); } catch (e) { /* ignore */ }
    }
  }
  // MusicPlaylist.update(): switch to the next shuffled track when one ends.
  // The context reports the end through onEnded, so the track is not skipped
  // on every frame of the game loop.
  updateMusic() {
    if (!this.musicPlaying) return null;
    const m = this.music;
    if (!m) return this.playMusic();
    if (this.musicEnded) {
      this.musicEnded = false;
      this.musicIndex = (this.musicIndex + 1) % this.playlist.length;
      this.music = null;
      return this.playMusic();
    }
    if (!m.audio) return m.file; // silent or unavailable clip: nothing to advance
    return m.file;
  }

  // GameEventSoundListener mapping; payloads follow World.emit(evt, a, b).
  onEvent(evt, a, b, ctx) {
    const c = ctx || {};
    const renderDetails = c.renderDetails !== false;
    const own = (u) => u && c.playerId !== undefined && u.owner === c.playerId;
    const time = c.gameTime || 0;
    switch (evt) {
      case 'onPlayerEliminated':
        if (c.alivePlayers >= 2 && renderDetails) this.playPlayerEliminated();
        break;
      case 'onConstruct':
        if (own(a)) this.playUnitConstructed();
        break;
      case 'onCapture':
        if (own(a)) this.playStructureCaptured();
        break;
      case 'onDestroy':
        if (a && c.immobile) this.playStructureLost();
        else if (own(a) || (b && b.owner === c.playerId) || own(b)) {
          this.playExplosion();
          if (own(a) && renderDetails) this.playUnitLost();
        }
        break;
      case 'onHit':
        if (own(a) && renderDetails) this.playUnderAttack(time);
        if (own(a) || (b && b.owner === c.playerId)) this.playImpact();
        break;
      case 'onVolleyFired':
        if (c.ammo !== undefined) this.playProjectile(c.ammo);
        break;
      case 'onFlagTaken': this.playFlagTaken(); break;
      case 'onFlagLost': this.playFlagLost(); break;
      case 'onGameTick':
        if (renderDetails && c.incomePerBuilding > 0 && c.hasBuilding) this.playIncome();
        break;
      case 'move': this.playOk(); break;
      case 'build': this.playConstructing(); break;
      case 'select': this.playUnitReady(); break;
      case 'structureSelect': this.playStructureReady(); break;
      case 'squadSelect': this.playSquadReady(); break;
      case 'invalid': this.playInvalid(); break;
      case 'victory': this.playVictoryMusic(); break;
      case 'defeat': this.playDefeatMusic(); break;
      case 'terminated': this.playMissionTerminated(); break;
      default: break;
    }
  }

  soundNames() { return ALL_SFX; }
  musicNames() { return MUSIC_FILES; }
}

module.exports = {
  GameAudio, MUSIC_FILES, MENU_MUSIC, SFX, OK_CLIPS, PROJECTILE_CLIPS, ALL_SFX, OUTCOME,
  defaultAudioFactory, normalizeBase, isPackageBase, PACKAGE_AUDIO_BASE,
};
