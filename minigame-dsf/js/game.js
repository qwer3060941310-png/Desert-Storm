// Main game orchestrator: UI state machine, fixed-timestep loop, input, AI, rendering.
// Platform-agnostic: requires a canvas-like object with addEventListener or
// lets the entry point call the pointer handlers directly (WeChat mini game).
const { World, DT, normalizeDifficulty } = require('./world.js');
const { AIController } = require('./ai.js');
const { Renderer } = require('./render.js');
const { Assets, peekLoadErrors } = require('./sprites.js');
const { UNIT_TYPES, Domain } = require('./data.js');
const { UI, MenuBackground } = require('./ui.js');
const { createScreens } = require('./screens.js');
const { MAPS } = require('./maps.js');
const { CampaignProgress, SkirmishProgress } = require('./progress.js');
const { SaveStore, platformStorage } = require('./save.js');
const { SKIRMISH_MAPS, DIFFICULTIES, TUTORIAL_MAP, MISSIONS } = require('./content.js');
const { TutorialHintBox } = require('./tutorial.js');
const { Hud } = require('./hud.js');
const { MultiplayerSession } = require('./session.js');
const { AuthClient, AuthSession } = require('./auth.js');
const { GameAudio, PACKAGE_AUDIO_BASE } = require('./audio.js');
const { VoiceClient } = require('./voice.js');
const { isEnemyOf } = require('./commander.js');
const { computeRenderScale, nextLowerScale, renderScaleForQuality, pixelRatioOf } = require('./display.js');
const msg = require('./i18n.js');

const LOCAL_PLAYER = 0;
const STATES = ['splash', 'menu', 'lobby', 'campaign', 'skirmish', 'options', 'manual', 'credits', 'load', 'tutorial', 'playing', 'login'];
// BaseMenuScreen subclasses keep a looping menu theme alive while navigating
// between them. "splash" is the LogoScreen (short intro jingle) and "playing"
// is the GameScreen (battle playlist), so neither belongs here.
const MENU_STATES = ['menu', 'lobby', 'campaign', 'skirmish', 'options', 'manual', 'credits', 'load', 'tutorial', 'login'];
// GameScreen: GameScene.MissionTerminated -> GameScene.ScoreDialog spectate delay.
const RESULT_DIALOG_DELAY_MS = 2000;
// The sound bank used to ship without any audio source, so every saved
// configuration carries an empty base. Bump this whenever the meaning of
// the audio settings changes so old configurations are migrated to the
// packaged bank instead of staying silent.
const AUDIO_BASE_VERSION = 3;
// The performance guard watches the frame time over this many frames before
// it decides that the device cannot afford the device pixel ratio.
const QUALITY_SAMPLE_FRAMES = 90;
// A frame slower than this (milliseconds) means the render scale is too high.
const QUALITY_SLOW_FRAME_MS = 24;

class Game {
  constructor(canvas, raf, assets, storage) {
    this.mapName = SKIRMISH_MAPS[0];
    this.world = new World(MAPS[this.mapName]);
    // requestAnimationFrame injected by the platform entry (wx or browser/node)
    this._raf = raf || ((fn) => setTimeout(() => fn(Date.now()), 33));
    this.assets = assets || null;
    this.renderer = new Renderer(canvas, this.assets);
    this.ai = this.world.players.filter(p => p.id !== this.humanId()).map(p => new AIController(this.world, p.id));
    this.acc = 0;
    this.lastTime = null;
    this.lastFrameMs = null;
    this.running = false;
    this.dragStart = null;
    this.dragMoved = false;
    // GameScreen box selection: a drag on empty ground draws a rectangle and
    // selects the own mobile units inside it. touchScroll=false (the original
    // touch default) makes drag = box-select; with it on, drag pans the map.
    this.boxStart = null;
    this.boxEnd = null;
    this.boxSelecting = false;
    this.state = 'splash';
    // UserConfig equivalent, persisted across launches.
    const defaults = {
      worldSpeed: 1, musicVolume: 0.7, sfxVolume: 0.7, showAI: false,
      renderDetails: true, showTutorial: true, statistics: true, touchScroll: true,
      typingEnabled: true, language: 'zh', audioEnabled: true,
      audioBase: PACKAGE_AUDIO_BASE, audioBaseVersion: AUDIO_BASE_VERSION,
      // auto = the device pixel ratio with a performance guard, the other
      // levels pin the render scale so the player can trade sharpness for
      // the frame rate (see js/display.js).
      renderQuality: 'auto',
      // UserConfig: control-plane address, login gate and token requirement.
      multiplayer_backend_url: 'http://localhost:8090',
      multiplayer_skip_login: false, multiplayer_require_token: true,
      rememberLogin: true,
    };
    const store = storage || platformStorage();
    let saved = null;
    try { saved = store.getItem ? JSON.parse(store.getItem('user.config') || 'null') : null; }
    catch (e) { saved = null; }
    this.storage = store;
    this.settings = { ...defaults, ...(saved && typeof saved === 'object' ? saved : {}) };
    // AuthSession mirrors osf_session.json; AuthClient owns the JWT/refresh
    // flow and the REST control plane (login, profile, game token, rooms).
    this.auth = new AuthClient(new AuthSession(store), { settings: this.settings });
    // Keep the canvas at native device resolution: a saved smooth/auto setting
    // used to fall back to 1x on 3x phones and blur the whole picture.
    this.settings.renderQuality = 'high';
    // Migrate a configuration saved before the audio switch existed: the
    // options screen only offers "audio on/off" now, the packaged bank is
    // the one and only source.
    const savedVersion = saved && typeof saved === 'object' ? saved.audioBaseVersion : undefined;
    if (savedVersion !== AUDIO_BASE_VERSION) {
      this.settings.audioEnabled = defaults.audioEnabled;
      this.settings.audioBase = defaults.audioBase;
      this.settings.audioBaseVersion = AUDIO_BASE_VERSION;
    }
    this.audio = new GameAudio({
      settings: this.settings,
      base: this.settings.audioEnabled ? this.settings.audioBase : '',
    });
    this.skirmishSetup = { map: SKIRMISH_MAPS[0], players: 2, difficulty: DIFFICULTIES[0] };
    this.campaign = new CampaignProgress(store);
    this.skirmish = new SkirmishProgress(store);
    this.saveStore = new SaveStore(store);
    this.session = null;
    this._sessionResolved = false;
    this.sessionMessage = null;
    this.sessionVictory = null;
    this.gameOverAt = null;
    this.tutorial = null;

    this.ui = new UI(canvas, this.assets);
    this.menuBackground = new MenuBackground();
    this.hud = new Hud(this.ui, this);
    this.hud.showAI = this.settings.showAI;
    this.hud.minimapVisible = this.settings.renderDetails;
    this.hud.minimapExpanded = this.settings.renderDetails;
    this.renderer.hud = this.hud;
    // Team voice is only live during a networked match; the authority owns
    // channel membership, this endpoint owns the local recorder/players.
    this.voice = new VoiceClient({
      wxHost: typeof wx !== 'undefined',
      getSlot: () => this.humanId(),
      isActive: () => this.state === 'playing' && !!this.net && this.net.getLobbyState().isPlaying(),
      onState: (state) => this.hud.setVoiceState(state),
      onNotice: (text) => this.hud.setVoiceState({ notice: text }),
    });
    this._voiceAttached = false;
    this.renderer.game = this;
    this.renderer.showAiDebug = this.settings.showAI;
    this.renderer.renderDetails = this.settings.renderDetails;
    this.safeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    this.briefingText = null;
    this._touches = new Map();
    this._pinch = null;
    this.screens = createScreens(this.ui, this.menuBackground, this);
    // The logical viewport: the layout, the projection and the hit tests use
    // these pixels, the canvas backing store is the physical size.
    this.viewW = 1280;
    this.viewH = 720;
    this.devicePixelRatio = 1;
    this.renderScale = 1;
    this.targetRenderScale = 1;
    this.autoQuality = true;
    this._frameCost = 0;
    this._frameCount = 0;
    this.setViewport(1280, 720);

    // Selection panels open only after the player taps a unit or building.
    this.renderer.selected.clear();
    this.multiplayer = null;
    this.sessionMode = null;
    this.orderScene = false; // GameScene.Move: keep selection, collapse panels
    this.net = null;
    // The first-launch loading artwork; the splash screen fades it out.
    this.loadingOverlay = null;
  }

  ensureMultiplayer(options) {
    if (!this.multiplayer) {
      this.multiplayer = new MultiplayerSession(this, {
        ...(options || {}), auth: this.auth, typingEnabled: this.settings.typingEnabled,
      });
    }
    if (!this._voiceAttached) {
      const c = this.multiplayer.client;
      c.on('voice', (frame) => this.voice.onFrame(frame));
      c.on('slot', (slot) => this.voice.onSlotChanged(slot));
      this.voice.attach((frame) => c.sendVoice(frame));
      this._voiceAttached = true;
    }
    return this.multiplayer;
  }

  // The local commander's seat is a room slot in multiplayer (playerIndex),
  // not necessarily 0. NetClient.sendCommand requires playerId === playerIndex.
  humanId() {
    return this.net && this.net.playerIndex >= 0 ? this.net.playerIndex : LOCAL_PLAYER;
  }

  // UserConfig setter: persist and apply every dependent subsystem.
  setSetting(key, value) {
    this.settings[key] = value;
    if (this.audio) {
      // The switch is the only audio control: off mutes every clip, on
      // restores the packaged sound bank.
      this.audio.setBase(this.settings.audioEnabled ? this.settings.audioBase : '');
      this.audio.setVolumes(this.settings);
    }
    this.hud.showAI = this.settings.showAI;
    this.renderer.showAiDebug = this.settings.showAI;
    this.renderer.renderDetails = this.settings.renderDetails;
    if (key === 'renderDetails') {
      this.hud.minimapVisible = !!value;
      this.hud.minimapExpanded = !!value;
    }
    if (key === 'renderQuality') this.applyRenderQuality(value);
    if (key === 'typingEnabled' && this.multiplayer) this.multiplayer.client.typingEnabled = !!value;
    if (key === 'multiplayer_backend_url' && this.auth) this.auth.baseUrl = String(value).trim().replace(/\/+$/, '');
    try { if (this.storage && this.storage.setItem) this.storage.setItem('user.config', JSON.stringify(this.settings)); }
    catch (e) { /* quota */ }
    return value;
  }

  // ListBoxListener -> UserConfig.setAudioVolume/setMusicVolume: ten 10% steps.
  adjustVolume(key, delta) {
    const current = Number(this.settings[key]);
    const value = Math.max(0, Math.min(1,
      Math.round(((Number.isFinite(current) ? current : 0) + delta) * 10) / 10));
    return this.setSetting(key, value);
  }

  // WeChat capsule / safeArea avoidance (platform-equivalent adaptation).
  setSafeArea(area, w, h) {
    let capsule = null;
    if (typeof wx !== 'undefined' && wx.getMenuButtonBoundingClientRect) {
      try { capsule = wx.getMenuButtonBoundingClientRect(); } catch (e) { /* ignore */ }
    }
    const i = { top: 0, right: 0, bottom: 0, left: 0 };
    if (area) {
      i.top = Math.max(0, area.top || 0);
      i.left = Math.max(0, area.left || 0);
      i.right = Math.max(0, (w || this.ui.canvasW) - (area.right || w));
      i.bottom = Math.max(0, (h || this.ui.canvasH) - (area.bottom || h));
    }
    if (capsule) {
      i.top = Math.max(i.top, (capsule.bottom || 0) + 4);
      i.right = Math.max(i.right, (w || this.ui.canvasW) - (capsule.left || w) + 4);
    }
    this.safeInsets = i;
    this.hud.layout(this.ui.canvasW, this.ui.canvasH, i);
  }

  setViewport(w, h, inputW, inputH) {
    this.viewW = w;
    this.viewH = h;
    this.renderer.resize(w, h);
    this.ui.setViewport(w, h, inputW || w, inputH || h);
    this.hud.layout(w, h, this.safeInsets);
    for (const key of Object.keys(this.screens)) {
      if (key !== 'playing') this.screens[key].layout(this.ui.w, this.ui.h);
    }
  }

  // The device pixel ratio the frame is rendered with. The backing store
  // becomes "logical size x scale" and every draw call is scaled by the same
  // factor, so the picture is drawn in physical pixels while the layout and
  // the hit tests stay in logical pixels.
  setRenderScale(scale) {
    const s = Number(scale);
    if (!Number.isFinite(s) || s <= 0) return this.renderScale;
    this.renderScale = s;
    this.renderer.setRenderScale(s);
    this.ui.setRenderScale(s);
    this.setViewport(this.viewW, this.viewH);
    return s;
  }

  // The render scale the quality setting asks for. "auto" renders at the
  // device pixel ratio and may step down when the device cannot keep up.
  applyRenderQuality(quality) {
    const dpr = pixelRatioOf(this.devicePixelRatio);
    const w = this.viewW || 1280;
    const h = this.viewH || 720;
    this.autoQuality = quality === 'auto';
    const target = renderScaleForQuality(quality, dpr, w, h);
    this.targetRenderScale = target;
    this.setRenderScale(target);
    return target;
  }

  // Decide the render scale before the game starts, while the loading artwork
  // is still on screen. A phone that cannot hold the device pixel ratio is
  // detected here by rendering a few full-size frames off screen; the chosen
  // scale is then locked so the picture never goes soft mid-battle (the old
  // runtime guard lowered it after 90 frames and never raised it again).
  warmupRenderQuality() {
    const quality = this.settings.renderQuality || 'auto';
    this.applyRenderQuality(quality);
    if (quality !== 'auto') { this.autoQuality = false; return this.renderScale; }
    const chosen = this.probeRenderScale(this.renderScale);
    this.setRenderScale(chosen);
    this.autoQuality = false; // locked: no in-game downgrade
    return chosen;
  }

  probeRenderScale(start) {
    const make = (typeof wx !== 'undefined' && wx.createCanvas) ? () => wx.createCanvas()
      : (typeof document !== 'undefined' && document.createElement)
        ? () => document.createElement('canvas') : null;
    if (!make) return start;
    const c = make();
    const ctx = c.getContext && c.getContext('2d');
    if (!ctx) return start;
    const sizes = [];
    for (const s of [start, 2, 1.5, 1]) if (s <= start + 1e-6 && sizes.indexOf(s) < 0) sizes.push(s);
    for (const s of sizes) {
      c.width = Math.max(1, Math.round(this.viewW * s));
      c.height = Math.max(1, Math.round(this.viewH * s));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#159291';
      const t0 = Date.now();
      for (let i = 0; i < 10; i++) ctx.fillRect(0, 0, c.width, c.height);
      if ((Date.now() - t0) / 10 <= QUALITY_SLOW_FRAME_MS) return s;
    }
    return 1;
  }

  // The performance guard: the device pixel ratio costs fill rate, so a
  // phone that cannot hold the frame rate steps the render scale down until
  // the picture fits again.
  updateRenderQuality(frameMs) {
    if (!this.autoQuality) return;
    const ms = Number(frameMs);
    // A pause (the app went to the background) is not a rendering cost.
    if (!Number.isFinite(ms) || ms <= 0 || ms > 100) return;
    this._frameCost += ms;
    this._frameCount++;
    if (this._frameCount < QUALITY_SAMPLE_FRAMES) return;
    const average = this._frameCost / this._frameCount;
    this._frameCost = 0;
    this._frameCount = 0;
    if (average > QUALITY_SLOW_FRAME_MS && this.renderScale > 1) {
      const lower = nextLowerScale(this.renderScale);
      if (lower > 0 && lower < this.renderScale) {
        this.setRenderScale(lower);
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[DSF] render scale lowered to', lower, 'frame', average.toFixed(1), 'ms');
        }
      }
    }
    // The scale is never raised again on its own: a device that cannot hold
    // the device pixel ratio would only oscillate. The quality setting in
    // the options screen restores it.
  }

  uiPoint(x, y) { return this.ui.toLogical(x, y); }

  // SessionMode.loadWorld(): swap in the selected official map and rebind AI.
  loadMap(name, options) {
    const map = MAPS[name];
    if (!map) return false;
    this.mapName = name;
    this.world = new World(map);
    if (options !== undefined && options !== null) {
      if (typeof options === 'string' || typeof options === 'number') this.world.applyDifficulty(options, this.humanId());
      else this.world.applySkirmishSetup(options, this.humanId());
    }
    this.ai = this.world.players.filter(p => p.id !== this.humanId()).map(p => new AIController(this.world, p.id));
    this.acc = 0;
    this.renderer.selected.clear();
    this.renderer.buildMode = null;
    this.renderer.cameraX = this.world.width / 2;
    this.renderer.cameraY = this.world.height / 2;
    return true;
  }

  // SessionMode.startSession(): bind a session and write its start save.
  startSession(kind, mapName) {
    // CampaignGameMode.createMissionWorld(): WorldSerializer.load() followed by
    // world.setupDefaultPlayers(campaign difficulty). Skirmish uses its setup
    // value; the tutorial always runs at Normal.
    const options = kind === 'campaign' ? this.campaign.getDifficulty()
      : kind === 'skirmish' ? this.skirmishSetup : 'Normal';
    if (!this.loadMap(mapName, options)) return false;
    this.session = kind;
    this._sessionResolved = false;
    this.sessionMessage = null;
    this.sessionVictory = null;
    this.tutorial = kind === 'tutorial' ? new TutorialHintBox() : null;
    this.renderer.tutorial = this.tutorial;
    this.renderer.sessionMessage = null;
    this.bindWorldEvents();
    this.saveStore.saveWorld(this.world, mapName, kind);
    if (kind === 'skirmish') this.skirmish.recordStart();
    if (this.tutorial) {
      // Step 0 (welcome) is confirmed by [Next], then the mission briefing's
      // BriefingAcceptListener fires AcceptMission; InitComplete is emitted
      // once the map is ready (see setState('playing')).
      this.notifyTutorial();
      this.notifyTutorial('AcceptMission');
    } else {
      // MissionBriefingDialog (tutorial sessions use TutorialHintBox instead).
      const m = MISSIONS.find(x => x.map === mapName);
      this.briefingText = m ? m.description : 'Mission Briefing';
      this.hud.briefingOpen = true;
    }
    return true;
  }

  loadSavedWorld(kind) {
    const r = this.saveStore.loadWorld(kind);
    if (!r) return false;
    this.mapName = r.mapName;
    this.session = r.session;
    this._sessionResolved = false;
    this.sessionMessage = null;
    this.sessionVictory = null;
    this.world = r.world;
    this.ai = this.world.players.filter(p => p.id !== this.humanId()).map(p => new AIController(this.world, p.id));
    this.acc = 0;
    this.renderer.selected.clear();
    this.renderer.buildMode = null;
    this.tutorial = r.session === 'tutorial' ? new TutorialHintBox() : null;
    this.renderer.tutorial = this.tutorial;
    this.bindWorldEvents();
    if (this.tutorial) {
      this.notifyTutorial();
      this.notifyTutorial('AcceptMission');
    }
    return true;
  }

  startTutorial() { return this.startSession('tutorial', TUTORIAL_MAP); }

  // StepSequencePlayer.advance(): only the current step's expected event counts.
  notifyTutorial(event) {
    if (!this.tutorial) return false;
    const changed = event === undefined ? this.tutorial.advance() : this.tutorial.advance(event);
    if (changed) this.renderer.tutorial = this.tutorial;
    return changed;
  }

  // GameScreen/TutorialHintBox: world outcomes drive tutorial step events.
  bindWorldEvents() {
    const w = this.world;
    const sound = (evt, a, b, extra) => {
      if (!this.audio) return;
      this.audio.onEvent(evt, a, b, {
        playerId: this.humanId(), gameTime: w.time, renderDetails: this.settings.renderDetails,
        alivePlayers: w.players.filter(p => p.alive).length,
        incomePerBuilding: (w.player(this.humanId()) || {}).income || 0, ...(extra || {}),
      });
    };
    w.on('onCapture', (a, b) => { sound('onCapture', a, b); this.notifyTutorial('CapturedNeutral'); this.notifyTutorial('DestroyEnemyFixed'); });
    w.on('onEmbark', () => { this.notifyTutorial('LoadGroundIntoMobileHost'); this.notifyTutorial('LandMobileHost'); });
    w.on('onConstruct', (a, b) => { sound('onConstruct', a, b); this.notifyTutorial('BuildGround'); });
    w.on('onDestroy', (a, b) => { sound('onDestroy', a, b, { immobile: !!(a && UNIT_TYPES[a.typeId] && UNIT_TYPES[a.typeId].speed === 0) }); this.notifyTutorial('DestroyEnemyFixed'); });
    w.on('onHit', (a, b) => sound('onHit', a, b));
    // GameEventSoundListener.onVolleyFired(): the projectile clip is chosen
    // by AmmoType, so pass the ammo id in the audio context.
    w.on('onVolleyFired', (a) => sound('onVolleyFired', a, null, { ammo: a.volley ? a.volley.ammo : undefined }));
    w.on('onFlagTaken', (a) => sound('onFlagTaken', a));
    w.on('onFlagLost', (a) => sound('onFlagLost', a));
  }

  // SessionMode.getVictoryMessage()/getDefeatMessage() + save-slot cleanup.
  finishSession() {
    if (this._sessionResolved) return;
    this._sessionResolved = true;
    const w = this.world, over = w.gameOver || {};
    const ids = over.winnerIds || (over.winnerId != null ? [over.winnerId] : []);
    const won = ids.indexOf(this.humanId()) >= 0 || over.winnerTeam === (w.player(this.humanId()) || {}).team;
    const text = (key, fallback, arg) => {
      const s = msg[key] || fallback;
      return arg === undefined ? s : s.replace(/\{0\}/g, String(arg));
    };
    if (this.session === 'campaign') {
      // GameScreen adds the mission player's statistics to UserConfig's career
      // totals before calling CampaignGameMode.getVictoryMessage().
      const missionStats = w.player(this.humanId()) ? w.player(this.humanId()).stats : null;
      const stats = this.campaign.addMissionStats(missionStats);
      const points = won ? this.campaign.victory(stats) : (this.campaign.defeat(), 0);
      this.sessionMessage = won
        ? text('CampaignSuccessETC', 'You have successfully completed the mission! Points awarded: {0}.', points)
        : text('CampaignFailureETC', 'You have failed the mission! Try again...');
    } else if (this.session === 'skirmish') {
      if (won) this.skirmish.recordVictory();
      this.sessionMessage = won ? text('SkirmishSuccessETC', 'You have successfully completed the objective.')
        : text('SkirmishFailureETC', 'You have been defeated!');
    } else if (this.session === 'tutorial') {
      this.sessionMessage = won ? text('TutorialSuccessETC', 'That concludes the tutorial!')
        : text('TutorialFailureETC', 'The tutorial was not completed!');
    }
    this.sessionVictory = won;
    this.renderer.sessionMessage = this.sessionMessage;
    if (this.audio) {
      if (won) this.audio.playVictoryMusic();
      else this.audio.playDefeatMusic();
    }
    if (this.session) this.saveStore.deleteSavedWorld(this.session);
  }

  loadUI(onProgress) { return this.ui.load(onProgress); }

  // Resource load failures, so a screen that falls back to a placeholder can
  // name the assets that could not be decoded instead of looking finished.
  loadErrors() {
    const errors = peekLoadErrors();
    for (const name of ['texture_units.png', 'texture_gui.png', 'texture_tiles.png']) {
      if (this.assets && !this.assets.images[name]) {
        const hit = errors.some(e => e.indexOf(name) >= 0);
        if (!hit) errors.push(name + ': 未加载');
      }
    }
    return errors;
  }

  setState(next) {
    if (STATES.indexOf(next) < 0) throw new Error('unknown game state: ' + next);
    if (this.state === 'playing' && next !== 'playing') {
      this.renderer.selected.clear();
      this.renderer.targeted.clear();
      this.renderer.hovered.clear();
      this.renderer.buildMode = null;
      // The battle music stops with the mission; the outcome jingles are
      // separate clips and keep playing.
      if (this.audio) this.audio.pauseMusic();
      // SessionMode.saveWorld(): only updates an existing save slot.
      if (this.saveStore.hasSavedWorld(this.session)) this.saveStore.saveWorld(this.world, this.mapName, this.session);
    }
    if (next === 'playing') {
      this.gameOverAt = null;
      this.orderScene = false;
      this.renderer.buildMode = null;
      this.dragStart = null;
      this.dragMoved = false;
      this.acc = 0;
      this.renderer.selected.clear();
      this.renderer.targeted.clear();
      this.renderer.hovered.clear();
      // GameAudio.playMusic(): the mission runs with a shuffled battle track.
      // The menu theme is paused first so the two never overlap.
      if (this.audio) {
        this.audio.pauseMenuMusic();
        this.audio.playMusic();
      }
      // GameScreen Loading -> Default: background map init is complete.
      this.notifyTutorial('InitComplete');
    } else if (MENU_STATES.indexOf(next) >= 0 && this.audio) {
      // BaseMenuScreen: its theme keeps playing while moving between menus,
      // and resumes when a mission ends and returns to the lobby/menu.
      this.audio.playMenuMusic();
    }
    if (next === 'load' && this.screens.load.refreshSlots) this.screens.load.refreshSlots();
    // MultiplayerLobbyScreen scans the directory on a 5s background thread;
    // only the lobby state keeps it alive.
    if (this.multiplayer) {
      if (next === 'lobby') this.multiplayer.startPolling();
      else this.multiplayer.stopPolling();
    }
    if (next === 'lobby' && this.screens.lobby.refresh) this.screens.lobby.refresh();
    this.hud.menuOpen = false;
    this.hud.confirm = null;
    this.hud.scoreOpen = false;
    this.state = next;
    if (this.voice) {
      this.hud.voice.visible = next === 'playing' && this.sessionMode === 'multiplayer';
      this.voice.onActiveChanged();
    }
    if (next === 'campaign') this.screens.campaign.enter();
    if (next === 'skirmish') this.screens.skirmish.enter();
    for (const key of Object.keys(this.screens)) this.screens[key].resetButtons();
  }

  handleUIAction(action) {
    if (!action) return;
    if (STATES.indexOf(action) >= 0) this.setState(action);
  }

  // Account gate opens right after the loading overlay, before the main menu.
  // LoginScreen keeps an "offline entry" button, so an unreachable backend or
  // an absent session can never block single-player play.
  showLoginGate() {
    this.setState('login');
    return Promise.resolve(true);
  }

  zoomTo(level) {
    const z = level >= 0.75 ? 1 : 0.5;
    this.hud.zoom = z;
    this.renderer.scale = 128 * z; // Java cameraZoom 0.5 / 1.0 on a 128px tile
    this.notifyTutorial('MoveMap');
    return z;
  }

  zoom(delta) { return this.zoomTo(delta > 0 ? 1 : 0.5); }

  // GameScreen.handleInput(): a successful map order keeps selectedUnits (the
  // guard-position marker is drawn from that set, so clearing it hid the target
  // until the player tapped the unit again) and switches to GameScene.Move,
  // which collapses the panels. A rejected order falls back to Default/Build
  // and clears the selection, exactly like the original.
  closeSelectionAfterOrder(keepSelection = false) {
    // A map order must also drop the hover/target marks: an unowned building
    // stayed lit simply because the pointer was still over it after the tap.
    this.renderer.hovered.clear();
    this.renderer.targeted.clear();
    if (!keepSelection) this.renderer.selected.clear();
    this.renderer.orderMode = null;
    this.hud.groupExpanded = false;
    this.hud.selectedGroup = -1;
    this.orderScene = keepSelection;
    this.notifyTutorial('ClosePanel');
  }

  // HUD listener equivalents (GameScreen.handleInput + the *Listener classes).
  handleHudAction(a) {
    if (!a) return false;
    if (this.audio) this.audio.playClick();
    const w = this.world, r = this.renderer, hud = this.hud;
    const ids = [...r.selected];
    const cmd = (frame) => w.applyCommand({ playerId: this.humanId(), ...frame });
    switch (a.type) {
      case 'menu': hud.menuOpen = true; return true;
      case 'resume': hud.menuOpen = false; return true;
      case 'restartConfirm': hud.menuOpen = false; hud.confirm = 'restart'; return true;
      case 'quitConfirm': hud.menuOpen = false; hud.confirm = 'quit'; return true;
      case 'cancel': hud.confirm = null; return true;
      case 'sfxDown': this.adjustVolume('sfxVolume', -0.1); return true;
      case 'sfxUp': this.adjustVolume('sfxVolume', 0.1); return true;
      case 'musicDown': this.adjustVolume('musicVolume', -0.1); return true;
      case 'musicUp': this.adjustVolume('musicVolume', 0.1); return true;
      case 'restart':
        hud.confirm = null;
        return this.startSession(this.session || 'skirmish', this.mapName);
      case 'quit': hud.confirm = null; this.setState('menu'); return true;
      case 'score': hud.scoreOpen = true; return true;
      // GameOverDismissListener: GameScene.ExitToMenu -> MainMenuScreen.
      case 'closeScore': hud.scoreOpen = false; this.setState('menu'); return true;
      case 'briefingAccept':
        hud.briefingOpen = false;
        this.notifyTutorial('InitComplete');
        return true;
      case 'closePanel':
        r.selected.clear(); r.orderMode = null;
        hud.groupExpanded = false; hud.selectedGroup = -1;
        return true;
      case 'tutorialNext': return this.notifyTutorial();
      case 'minimapCollapse': hud.minimapExpanded = false; hud.minimapVisible = false; return true;
      case 'minimapExpand': hud.minimapExpanded = true; hud.minimapVisible = true; return true;
      case 'zoom': this.zoomTo(a.level); return true;
      case 'minimap':
        r.cameraX = a.x; r.cameraY = a.y; this.notifyTutorial('MoveMap'); return true;
      case 'groupToggle':
        r.selected.clear();
        hud.groupExpanded = !hud.groupExpanded;
        hud.selectedGroup = -1;
        return true;
      case 'boxModeToggle':
        // Original UserConfig.isTouchScroll(): off => drag draws a selection
        // box instead of panning the camera.
        this.setSetting('touchScroll', !this.settings.touchScroll);
        this.boxStart = null; this.boxEnd = null; this.boxSelecting = false;
        return true;
      case 'groupSelect': {
        const i = a.index;
        if (hud.selectedGroup === i && hud.groups[i].length > 0) {
          let sx = 0, sy = 0, n = 0;
          for (const id of hud.groups[i]) {
            const u = w.unitById(id);
            if (u) { sx += u.x; sy += u.y; n++; }
          }
          if (n) { r.cameraX = sx / n; r.cameraY = sy / n; }
          return true;
        }
        if (ids.length > 0 && hud.groups[i].length === 0) {
          const movers = ids.filter(id => {
            const u = w.unitById(id);
            return u && UNIT_TYPES[u.typeId].speed > 0;
          });
          if (movers.length) cmd({ type: 'FormSquadCommand', unitIds: movers });
          hud.assignGroup(i);
          return true;
        }
        hud.selectGroup(i);
        return true;
      }
      case 'build':
        cmd({ type: 'BuildUnitCommand', unitId: a.baseId, unitTypeId: a.typeId });
        this.notifyTutorial('BuildGround');
        this.notifyTutorial('ClosePanel');
        return true;
      case 'slot': {
        // BuildPanelListener: an in-production slot cancels that build, a
        // finished slot selects the docked unit (GameScene.Build), and only a
        // later map click moves it out of the base.
        const sub = a.unitId != null ? w.unitById(a.unitId) : null;
        if (sub && sub.count > 0) {
          if (sub.count === UNIT_TYPES[sub.typeId].cost) {
            cmd({ type: 'CancelBuildCommand', unitId: sub.id });
          }
          return true;
        }
        if (sub) {
          r.selected.clear(); r.selected.add(sub.id);
          r.orderMode = 'deploy';
          hud.groupExpanded = false; hud.selectedGroup = -1;
          this.notifyTutorial('ClosePanel');
          this.notifyTutorial('MoveMap');
          this.notifyTutorial('SelectGround');
        }
        return true;
      }
      case 'unitOrder': {
        const u = ids.length === 1 ? w.unitById(ids[0]) : null;
        if (a.code === 0 || a.code === 1) { r.orderMode = a.code === 1 ? 'patrol' : 'attack'; return true; }
        if (a.code === 2) { if (u) cmd({ type: 'RepairCommand', unitId: u.id }); return true; }
        if (a.code === 3) {
          if (u && u.hostedIn !== null) cmd({ type: 'ToggleHostedAutoCommand', unitId: u.id });
          else if (u) cmd({ type: 'SetAutoCommand', unitId: u.id });
          return true;
        }
        if (a.code === 4) { if (u) cmd({ type: 'StopCommand', unitId: u.id }); return true; }
        return false;
      }
      case 'squadOrder':
        if (a.code === 0) { r.orderMode = 'attack'; return true; }
        if (a.code === 1) cmd({ type: 'FormSquadCommand', unitIds: ids });
        else if (a.code === 2) cmd({ type: 'RepairUnitsCommand', unitIds: ids });
        else if (a.code === 3) cmd({ type: 'StopUnitsCommand', unitIds: ids });
        return true;
      case 'auto':
        // BuildPanelListener: toggleHostedAuto(unit); squad: toggleHostedAutoUnits.
        if (hud.panel === 'squad') cmd({ type: 'ToggleHostedAutoGroupCommand', unitIds: ids });
        else if (ids.length === 1) cmd({ type: 'ToggleHostedAutoCommand', unitId: ids[0] });
        return true;
      case 'deploy': {
        // SelectionPanelBase 10000: the Move side menu selects every finished
        // sub-unit in the base; the next map click is their deployment order.
        // Units still in production stay in their slots (they cannot be ordered).
        const host = ids.length === 1 ? w.unitById(ids[0]) : null;
        if (host) {
          r.selected.clear();
          for (const sid of host.subUnits || []) {
            const sub = w.unitById(sid);
            if (sub && sub.count === 0 && sub.hostedIn === host.id
                && !UNIT_TYPES[sub.typeId].isGeneral) r.selected.add(sid);
          }
          if (r.selected.size > 0) r.orderMode = 'deploy';
          hud.groupExpanded = false;
        }
        return true;
      }
      case 'rally': r.orderMode = 'rally'; return true;
      case 'ungroup': cmd({ type: 'LeaveSquadUnitsCommand', unitIds: ids }); return true;
      case 'chatToggle':
        hud.chat.minimized = !hud.chat.minimized;
        if (!hud.chat.minimized) hud.chat.unread = 0;
        return true;
      case 'voiceToggle': hud.voice.expanded = !hud.voice.expanded; return true;
      case 'voiceListen': if (this.voice) this.voice.toggleListenOnly(); return true;
      case 'voiceSpeak': if (this.voice) this.voice.toggleSpeaking(); return true;
      case 'chatSend': return this.sendChat();
      default: return false;
    }
  }

  sendChat() {
    const c = this.hud.chat;
    const text = String(c.input || '').trim();
    if (!text) return false;
    const net = this.net;
    const ok = net && typeof net.sendChat === 'function' && net.sendChat(text);
    if (ok) {
      c.input = '';
      c.feedback = '';
    } else {
      c.feedback = 'Not sent (offline)';
      c.feedbackUntil = Date.now() + 1800;
    }
    return !!ok;
  }

  // Generic TextField equivalent: wx.showKeyboard has no password type, so a
  // masked field only renders bullets while holding the real value in memory.
  // Used by ChatHud and the login/register/lobby forms.
  openTextInput(options) {
    const o = options || {};
    if (typeof wx !== 'undefined' && wx.showKeyboard && wx.onKeyboardInput) {
      wx.showKeyboard({
        defaultValue: o.defaultValue || '', maxLength: o.maxLength || 120,
        multiple: false, confirmHold: false,
      });
      wx.onKeyboardInput((res) => { if (o.onInput) o.onInput(res.value || ''); });
      wx.onKeyboardConfirm((res) => {
        const value = (res && res.value) || o.value || '';
        if (wx.hideKeyboard) wx.hideKeyboard({});
        if (o.onConfirm) o.onConfirm(value);
      });
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.prompt === 'function') {
      const v = window.prompt(o.prompt || '', o.value || o.defaultValue || '');
      if (v !== null && o.onConfirm) o.onConfirm(v);
      return v !== null;
    }
    return false;
  }

  // WeChat keyboard for ChatHud's text field (platform-equivalent input).
  openChatInput() {
    const c = this.hud.chat;
    const opened = this.openTextInput({
      defaultValue: c.input || '', value: c.input || '', maxLength: 120, prompt: 'Chat',
      onInput: (v) => { c.input = v; },
      onConfirm: (v) => { c.input = v; this.sendChat(); },
    });
    if (opened && this.net && typeof this.net.notifyTyping === 'function') this.net.notifyTyping();
    return opened;
  }

  selectAllMilitary() {
    this.renderer.selected.clear();
    for (const u of this.world.units) {
      // Units still inside a base are not on the map and cannot be selected.
      if (u.owner === this.humanId() && !this.world.isDestroyed(u) && u.hostedIn === null
          && UNIT_TYPES[u.typeId].speed > 0) {
        this.renderer.selected.add(u.id);
      }
    }
  }

  start(now) {
    this.running = true;
    this.lastTime = null; // set on first frame to avoid epoch-vs-RAF clock mismatch
    this.lastFrameMs = null;
    const loop = (t) => {
      if (!this.running) return;
      if (this.lastTime === null) this.lastTime = t;
      if (this.lastFrameMs === null) this.lastFrameMs = t;
      let dt = (t - this.lastTime) / 1000;
      const frameMs = t - this.lastFrameMs;
      this.lastTime = t;
      this.lastFrameMs = t;
      if (dt < 0) dt = 0;
      if (dt > 0.25) dt = 0.25; // clamp big pauses
      // The device pixel ratio costs fill rate: keep an eye on the frame time
      // and lower the render scale when the device cannot keep up.
      // GameScreen.gameTimeMillis: raw frame delta, not the fixed-step world
      // clock. Every animated sprite/ring in Renderer reads this accumulator.
      this.renderer.gameTimeMillis += Math.max(0, frameMs);
      this.updateRenderQuality(frameMs);
      if (this.state === 'playing') {
        if (this.sessionMode === 'multiplayer' && this.net) {
          // GameClient.update(): SYNC batches drive the fixed 33ms steps.
          this.net.update(Date.now());
        } else {
          this.acc += dt * this.settings.worldSpeed;
          let steps = 0;
          while (this.acc >= DT && steps < 8) {
            this.world.step();
            for (const a of this.ai) a.update();
            this.acc -= DT;
            steps++;
          }
          if (this.world.gameOver && !this._sessionResolved) this.finishSession();
        }
        // MissionTerminated shows the VICTORY/DEFEAT banner; the score dialog
        // replaces it automatically after RESULT_DIALOG_DELAY_MS.
        if (this.world.gameOver) {
          if (this.gameOverAt === null) this.gameOverAt = t;
          if (!this.hud.scoreOpen && t - this.gameOverAt >= RESULT_DIALOG_DELAY_MS) {
            this.hud.scoreOpen = true;
          }
        } else this.gameOverAt = null;
        this.renderer.render(this.world);
      } else {
        this.acc = 0;
        this.drawScreen(frameMs, t);
      }
      if (this.audio) {
        this.audio.updateMusic();
        // Income is paid once every 80 game seconds (WorldSimulator).
        const cycle = Math.floor(this.world.time / 80);
        if (this.state === 'playing' && cycle !== this._lastIncomeCycle) {
          if (this._lastIncomeCycle !== undefined) {
            this.audio.onEvent('onGameTick', null, null, {
              renderDetails: this.settings.renderDetails,
              incomePerBuilding: (this.world.player(this.humanId()) || {}).income || 0,
              hasBuilding: this.world.units.some(u => u.owner === this.humanId() && UNIT_TYPES[u.typeId].building),
            });
          }
          this._lastIncomeCycle = cycle;
        }
      }
      this._raf(loop);
    };
    this._raf(loop);
  }

  drawScreen(deltaMs, now) {
    const ui = this.ui;
    ui.begin();
    const screen = this.screens[this.state];
    if (screen) screen.draw(deltaMs);
    else ui.text('Desert Stormfront', 40, ui.h / 2, { color: '#e2e8f0' });
    ui.drawToast(now);
    // The first-launch artwork fades out over whatever screen is on top. It
    // is drawn in device pixels, the same space as the boot loop, so the bar
    // does not jump when the two phases meet.
    const overlay = this.loadingOverlay;
    if (overlay) {
      const alpha = overlay.update(deltaMs);
      if (alpha > 0) {
        // The artwork is drawn in logical pixels; the context carries the
        // device scale so the loading screen is as sharp as the game.
        const s = ui.renderScale || 1;
        ui.ctx.setTransform(s, 0, 0, s, 0, 0);
        overlay.draw(ui.ctx, ui.canvasW, ui.canvasH, alpha);
      } else {
        this.loadingOverlay = null;
      }
    }
  }

  stop() { this.running = false; }

  // ---- pointer input ----
  // GameScreen.hoveredUnits suppresses anything hidden by fog. Remembered
  // structures stay visible through world.isUnitVisible; hidden mobile units
  // must never be hovered, selected or targeted.
  unitVisibleToPlayer(u) {
    const p = this.world.player(this.humanId());
    if (!p || typeof this.world.isUnitVisible !== 'function') return true;
    return this.world.isUnitVisible(p, u);
  }

  // GameScreen.update(): owner != player -> playInvalid() + a 0.2s click marker.
  markInvalidClick(picked, sx, sy) {
    if (this.audio && typeof this.audio.playInvalid === 'function') this.audio.playInvalid();
    const r = this.renderer;
    r.clickMarkerUntil = this.world.time + 0.2;
    r.clickedUnitId = picked ? picked.id : null;
    if (picked) {
      const p = r.worldToScreen(picked.x, picked.y);
      r.clickMarkerX = p[0]; r.clickMarkerY = p[1];
    } else {
      const [wx, wy] = r.screenToWorld(sx, sy);
      const p = r.worldToScreen(Math.floor(wx) + 0.5, Math.floor(wy) + 0.5);
      r.clickMarkerX = p[0]; r.clickMarkerY = p[1];
    }
  }

  // The unit under a map click. A tap lands on the drawn sprite, not on its
  // ground tile, so test the actual sprite rectangles first and keep the
  // original 1.2-tile ground-distance test as a fallback.
  pickUnit(wx, wy, sx, sy) {
    const r = this.renderer;
    if (sx !== undefined && sy !== undefined) {
      const z = r.scale / 128;
      let best = null, bestD = Infinity;
      for (let i = this.world.units.length - 1; i >= 0; i--) {
        const u = this.world.units[i];
        if (this.world.isDestroyed(u) || u.hostedIn !== null || !this.unitVisibleToPlayer(u)) continue;
        const t = UNIT_TYPES[u.typeId];
        const [ux, uy] = r.worldToScreen(u.x, u.y);
        let rects = null;
        if (r.useSprites && r.assets && r.assets.units) {
          const set = r.assets.units[t.key];
          const item = set && (set.items[u.dir] || set.items[u.dir | 1] || set.items.find(Boolean));
          if (item) {
            const frames = (item.frames || []).concat(item.timed || []);
            if (frames.length) rects = frames.map(f => [ux + f.x * z, uy + f.y * z, f.w * z, f.h * z]);
          }
        }
        if (!rects || !rects.length) {
          const w = (t.speed === 0 ? 44 : 24 + Math.round(t.size * 40)) * z;
          const h = (t.speed === 0 ? 44 : 34 + Math.round(t.size * 30)) * z;
          rects = [[ux - w / 2, uy - h * 0.78, w, h]];
        }
        for (const [x, y, w, h] of rects) {
          if (sx < x || sx > x + w || sy < y || sy > y + h) continue;
          const d = Math.abs(sx - (x + w / 2)) / Math.max(w, 1)
            + Math.abs(sy - (y + h / 2)) / Math.max(h, 1);
          if (d < bestD) { bestD = d; best = u; }
        }
      }
      if (best) return best;
    }
    let picked = null, bd = 1.2;
    for (const u of this.world.units) {
      if (this.world.isDestroyed(u) || u.hostedIn !== null || !this.unitVisibleToPlayer(u)) continue;
      const d = Math.hypot(u.x - wx, u.y - wy);
      if (d < bd) { bd = d; picked = u; }
    }
    return picked;
  }

  // GameScreen.hoveredUnits: the unit the pointer is on. The original fills
  // the list on pointer down (a tap, not a drag) and draws the yellow ring on
  // the hovered mobile unit; a unit that is already selected is never added.
  updateHover(sx, sy) {
    const hovered = this.renderer.hovered;
    hovered.clear();
    if (this.hud.isPointOnHud(sx, sy)) return;
    const [wx, wy] = this.renderer.screenToWorld(sx, sy);
    const picked = this.pickUnit(wx, wy, sx, sy);
    if (picked && !this.renderer.selected.has(picked.id)) hovered.add(picked.id);
  }

  pointerDown(sx, sy) {
    if (this.state !== 'playing') {
      const screen = this.screens[this.state];
      if (screen) {
        const p = this.uiPoint(sx, sy);
        screen.pointerDown(p[0], p[1]);
      }
      return;
    }
    this.dragStart = [sx, sy];
    this.dragMoved = false;
    this.updateHover(sx, sy);
    const hit = this.hud.hit(sx, sy);
    this._hudPress = hit || null;
    if (hit) this.hud.pressed = { comp: hit.comp, data: hit.data };
    // A drag from empty ground in box mode starts a selection rectangle, not
    // a camera pan. HUD presses and pending order modes keep their behaviour.
    if (!hit && !this.renderer.orderMode && !this.renderer.buildMode
        && this.settings.touchScroll === false) {
      this.boxStart = [sx, sy];
      this.boxEnd = [sx, sy];
      this.boxSelecting = false;
    } else {
      this.boxStart = null; this.boxEnd = null; this.boxSelecting = false;
    }
  }

  pointerMove(sx, sy) {
    if (this.state !== 'playing') {
      const screen = this.screens[this.state];
      if (screen) {
        const p = this.uiPoint(sx, sy);
        screen.pointerMove(p[0], p[1]);
      }
      return;
    }
    if (this._hudPress) return; // HUD button press never pans the map
    if (!this.dragStart) {
      // No button held: a plain mouse move, so the hover ring follows the
      // pointer like the hover mark of the original.
      this.updateHover(sx, sy);
      return;
    }
    const dx = sx - this.dragStart[0];
    const dy = sy - this.dragStart[1];
    if (Math.abs(dx) + Math.abs(dy) > 8) this.dragMoved = true;
    if (this.boxStart) {
      // Box mode: grow the selection rectangle and mark the units it covers.
      this.boxEnd = [sx, sy];
      if (this.dragMoved) this.boxSelecting = true;
      this.updateBoxHover();
      return;
    }
    if (this.dragMoved) {
      // pan camera: convert screen delta to world delta
      const [wx0, wy0] = this.renderer.screenToWorld(this.dragStart[0], this.dragStart[1]);
      const [wx1, wy1] = this.renderer.screenToWorld(sx, sy);
      this.renderer.cameraX -= (wx1 - wx0);
      this.renderer.cameraY -= (wy1 - wy0);
      this.dragStart = [sx, sy];
      this.notifyTutorial('MoveMap');
      this.renderer.hovered.clear();
    } else {
      this.updateHover(sx, sy);
    }
  }

  // GameScreen box selection: own, mobile, deployed, non-flying units whose
  // screen position lies inside the dragged rectangle are hovered, then
  // committed as the selection when the finger is released.
  updateBoxHover() {
    const r = this.renderer;
    r.hovered.clear();
    if (!this.boxSelecting || !this.boxStart || !this.boxEnd) return;
    const x0 = Math.min(this.boxStart[0], this.boxEnd[0]);
    const x1 = Math.max(this.boxStart[0], this.boxEnd[0]);
    const y0 = Math.min(this.boxStart[1], this.boxEnd[1]);
    const y1 = Math.max(this.boxStart[1], this.boxEnd[1]);
    const pl = this.world.player(0);
    if (!pl) return;
    for (const u of this.world.units) {
      if (u.owner !== 0 || this.world.isDestroyed(u) || u.hostedIn !== null || u.count !== 0) continue;
      const t = UNIT_TYPES[u.typeId];
      if (t.speed === 0 || t.domain === Domain.Air || !this.unitVisibleToPlayer(u)) continue;
      const [sx, sy] = r.worldToScreen(u.x, u.y);
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) r.hovered.add(u.id);
    }
  }

  pointerUp(sx, sy) {
    if (this.state !== 'playing') {
      const screen = this.screens[this.state];
      if (screen) {
        const p = this.uiPoint(sx, sy);
        this.handleUIAction(screen.pointerUp(p[0], p[1]));
      }
      return;
    }
    const pressed = this._hudPress;
    this._hudPress = null;
    this.hud.pressed = null;
    if (this.boxStart) {
      const wasSelecting = this.boxSelecting;
      const boxed = [...this.renderer.hovered];
      this.boxStart = null; this.boxEnd = null; this.boxSelecting = false;
      this.dragStart = null; this.dragMoved = false;
      if (wasSelecting) {
        this.renderer.selected.clear();
        for (const id of boxed) this.renderer.selected.add(id);
        this.renderer.targeted.clear();
        this.notifyTutorial('SelectGround');
        this.notifyTutorial('ClosePanel');
        if (boxed.length > 1) this.audio && this.audio.playSquadReady && this.audio.playSquadReady();
        // A completed box selection is a one-shot action: restore drag-to-pan
        // so the next drag never starts another rectangle by surprise.
        this.setSetting('touchScroll', true);
        return;
      }
      // A tap (no rectangle) still flows through to the normal pick logic.
    }
    if (this.dragMoved) { this.dragStart = null; return; }
    this.dragStart = null;
    if (pressed) {
      const hit = this.hud.hit(sx, sy);
      if (hit && hit.comp === pressed.comp && hit.data === pressed.data) {
        this.handleHudAction(this.hud.action(hit, this.world));
      }
      return;
    }

    // MinimapPanel click -> recenter camera (before the HUD occlusion check).
    const mm = this.hud.hitMinimap(sx, sy, this.world);
    if (mm) { this.handleHudAction({ type: 'minimap', ...mm }); return; }
    // ChatHud input field (WeChat keyboard / H5 prompt).
    if (this.hud.hitChatInput(sx, sy)) { this.openChatInput(); return; }
    // GameScreen.isPointOnHud(): world must not react under HUD widgets.
    if (this.hud.isPointOnHud(sx, sy)) return;

    // Legacy Renderer-only widgets (when Game is driven without the HUD tree).
    if (this.tutorial && this.tutorial.isWaitingForConfirmation()
        && this.renderer.hitTutorialNext(sx, sy)) {
      this.notifyTutorial();
      return;
    }
    const btn = this.renderer.hitBuildButton(sx, sy);
    if (btn) {
      this.renderer.buildMode = { buildingId: btn.selBaseId, typeId: btn.typeId };
      this.notifyTutorial('BuildGround');
      return;
    }

    const [wx, wy] = this.renderer.screenToWorld(sx, sy);

    // UnitPanelListener / MultiSelectPanelListener pending order modes.
    if (this.renderer.orderMode) {
      const mode = this.renderer.orderMode;
      this.renderer.orderMode = null;
      const ids = [...this.renderer.selected];
      const emit = (frame) => this.world.applyCommand({ playerId: this.humanId(), ...frame });
      const picked = this.pickUnit(wx, wy, sx, sy);
      let placed = false;
      if (mode === 'rally') {
        if (picked && picked.owner !== this.humanId()) placed = emit({ type: 'StopUnitsCommand', unitIds: ids });
        else if (ids.length === 1) {
          placed = emit({ type: 'SetRallyPointCommand', unitId: ids[0], rallyX: wx, rallyY: wy });
          if (!placed) this.markInvalidClick(null, sx, sy);
        }
        this.notifyTutorial('MoveGroundToEnemyFixed');
        this.closeSelectionAfterOrder(placed);
        return;
      }
      // Teammates are never attack targets (Player.isEnemyOf); neutral units
      // are still targetable so a capturing unit can walk up to a neutral base.
      if (picked && (picked.owner < 0 || isEnemyOf(this.world, this.humanId(), picked.owner))) {
        if (ids.length === 1) placed = emit({ type: 'AttackUnitCommand', unitId: ids[0], targetUnitId: picked.id });
        else if (ids.length > 1) placed = emit({ type: 'TargetUnitUnitsCommand', unitIds: ids, targetUnitId: picked.id });
      } else if (ids.length === 1) {
        // 'deploy' is GameScene.Build after picking a finished panel slot: the
        // map click sends the docked unit out with a plain move order.
        placed = emit(mode === 'patrol' || mode === 'deploy'
          ? { type: 'MoveToCommand', unitId: ids[0], targetX: wx, targetY: wy }
          : { type: 'AttackGroundCommand', unitId: ids[0], targetX: wx, targetY: wy });
      } else if (ids.length > 1) {
        placed = emit({ type: 'MoveFormationCommand', unitIds: ids, targetX: wx, targetY: wy });
      }
      if (!placed) this.markInvalidClick(null, sx, sy);
      this.notifyTutorial('MoveGroundToEnemyFixed');
      this.closeSelectionAfterOrder(placed);
      return;
    }

    // if in build mode: queue unit at the selected base and clear build mode
    if (this.renderer.buildMode) {
      const bm = this.renderer.buildMode;
      this.world.applyCommand({
        type: 'BuildUnitCommand', playerId: this.humanId(),
        unitId: bm.buildingId, unitTypeId: bm.typeId,
      });
      this.renderer.buildMode = null;
      this.notifyTutorial('BuildGround');
      this.notifyTutorial('ClosePanel');
      return;
    }

    // Pick the unit under the tap (sprite first), then select or target it.
    const picked = this.pickUnit(wx, wy, sx, sy);
    if (picked && picked.owner === this.humanId()) {
      // shift not available on touch: single tap selects the unit
      this.renderer.selected.clear();
      this.renderer.selected.add(picked.id);
      this.renderer.targeted.clear();
      this.renderer.hovered.clear();
      this.notifyTutorial('SelectGround');
      this.notifyTutorial('SelectGroundInMobileHost');
      this.notifyTutorial('ClosePanel');
      return;
    }

    const ids = [...this.renderer.selected];
    if (picked && picked.owner !== this.humanId()) {
      // GameScreen: owner != player means "cannot select" -> invalid sound +
      // 0.2s marker. With an army selected, enemy/neutral units are targets
      // instead (teammates never are), so that path still issues the order.
      const targetable = picked.owner < 0 || isEnemyOf(this.world, this.humanId(), picked.owner);
      if (ids.length > 0 && targetable) {
        const type = ids.length === 1 ? 'AttackUnitCommand' : 'TargetUnitUnitsCommand';
        const frame = { type, playerId: this.humanId(), targetUnitId: picked.id };
        if (ids.length === 1) frame.unitId = ids[0];
        else frame.unitIds = ids;
        this.world.applyCommand(frame);
        this.notifyTutorial('MoveGroundToEnemyFixed');
        this.notifyTutorial('MoveGroundToMobileHost');
        this.notifyTutorial('MoveMobileHost');
      } else {
        this.markInvalidClick(picked, sx, sy);
      }
      this.renderer.hovered.clear();
      return;
    }

    // command selected units to move to the clicked ground
    this.notifyTutorial('MoveGroundToEnemyFixed');
    this.notifyTutorial('MoveGroundToMobileHost');
    this.notifyTutorial('MoveMobileHost');
    let placed = false;
    if (ids.length === 1) {
      placed = this.world.applyCommand({
        type: 'MoveToCommand', playerId: this.humanId(),
        unitId: ids[0], targetX: wx, targetY: wy,
      });
    } else if (ids.length > 1) {
      placed = this.world.applyCommand({
        type: 'MoveFormationCommand', playerId: this.humanId(),
        unitIds: ids, targetX: wx, targetY: wy,
      });
    }
    if (!placed && ids.length > 0) this.markInvalidClick(null, sx, sy);
    this.closeSelectionAfterOrder(placed);
    // Tapping empty ground must not pre-select the army: the left panel is
    // shown only after the player taps a unit/building.
  }

  // ---- WeChat multi-touch (wx.onTouch*) ----
  touchList(list) {
    const m = new Map();
    (list || []).forEach((t, i) => {
      const id = t.identifier === undefined ? `p${i}` : t.identifier;
      m.set(id, { x: t.clientX, y: t.clientY });
    });
    return m;
  }

  pinchDistance(map) {
    const p = [...map.values()].slice(0, 2);
    return p.length === 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
  }

  touchStart(list) {
    this._touches = this.touchList(list);
    if (this._touches.size >= 2) {
      this._pinch = { dist: this.pinchDistance(this._touches), zoom: this.hud.zoom };
      this._hudPress = null; this.hud.pressed = null; this.dragStart = null;
      this.boxStart = null; this.boxEnd = null; this.boxSelecting = false;
      return;
    }
    const p = [...this._touches.values()][0];
    if (p) this.pointerDown(p.x, p.y);
  }

  touchMove(list) {
    this._touches = this.touchList(list);
    if (this._touches.size >= 2 && this._pinch) {
      const d = this.pinchDistance(this._touches);
      const ratio = d / Math.max(1, this._pinch.dist);
      // Java cameraZoom only has 0.5 / 1.0; pinch crosses the 0.75 threshold.
      if (ratio >= 1.25) this.zoomTo(1);
      else if (ratio <= 0.8) this.zoomTo(0.5);
      return;
    }
    const p = [...this._touches.values()][0];
    if (p) this.pointerMove(p.x, p.y);
  }

  touchEnd(list, changed) {
    const before = this._touches.size;
    this._touches = this.touchList(list);
    if (before >= 2) {
      this._pinch = null;
      const p = [...this._touches.values()][0];
      if (p) { this.dragStart = [p.x, p.y]; this.dragMoved = false; }
      this.boxStart = null; this.boxEnd = null; this.boxSelecting = false;
      return;
    }
    const p = (changed && changed[0]) || [...this._touches.values()][0];
    if (p) this.pointerUp(p.clientX !== undefined ? p.clientX : p.x, p.clientY !== undefined ? p.clientY : p.y);
    this._touches = this.touchList(list);
  }
}

module.exports = { Game, STATES };
