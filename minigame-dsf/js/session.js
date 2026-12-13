// MultiplayerGameMode / NetworkedUnitCommander equivalent: binds the original
// game loop to the WebSocket session. The client never runs an authoritative
// world fork: local commands are sent to the room authority and only the
// commands echoed in an (ACTION... + SYNC) batch are applied locally.
const { NetClient, NetAuthority, STATE, stateName } = require('./net.js');

// In-memory transport used by the headless protocol gate and by H5 offline demo.
function createLoopbackFactory(hub) {
  return (url) => {
    const id = hub.nextClientId++;
    const socket = {
      _open: true,
      isOpen: () => socket._open,
      send: (frame) => hub.authority.onMessage(id, JSON.parse(JSON.stringify(frame))),
      close: () => { socket._open = false; hub.authority.disconnect(id); },
    };
    hub.clients.set(id, socket);
    return socket;
  };
}

function createLoopbackHub(options) {
  const hub = { clients: new Map(), nextClientId: 1, authority: null };
  hub.authority = new NetAuthority({
    ...(options || {}),
    send: (id, frame) => {
      const s = hub.clients.get(id);
      if (s && s._open && s.onMessage) s.onMessage(JSON.parse(JSON.stringify(frame)));
    },
    close: (id) => {
      const s = hub.clients.get(id);
      if (s) { s._open = false; hub.authority.disconnect(id); if (s.onClose) s.onClose(); }
    },
  });
  hub.factory = createLoopbackFactory(hub);
  return hub;
}

const MATCH_KEY = 'multiplayer.match';
const POLL_MS = 5000; // MultiplayerLobbyScreen scan thread

class MultiplayerSession {
  constructor(game, options) {
    const o = options || {};
    this.game = game;
    this.auth = o.auth || null;
    this.url = o.url || (this.auth ? this.auth.wsUrl() : 'ws://localhost:8090');
    const identity = this.auth ? this.auth.identity() : null;
    this.token = o.token || (identity && identity.token) || `wx-${Math.random().toString(36).slice(2)}`;
    this.name = o.name || (identity && identity.name) || 'Player';
    this.client = new NetClient({
      socketFactory: o.socketFactory || undefined,
      name: this.name, token: this.token,
      typingEnabled: o.typingEnabled !== false,
    });
    this.rooms = [];
    // MultiplayerGameMode keeps the match record on disk for re-entry.
    this.matchRecord = this._readMatchRecord();
    this._pollTimer = null;
    this._originalApply = null;
    this._installed = false;
    this.bind();
  }

  _store() { return this.game && this.game.storage ? this.game.storage : null; }
  _readMatchRecord() {
    const s = this._store();
    if (!s || !s.getItem) return null;
    try {
      const r = JSON.parse(s.getItem(MATCH_KEY) || 'null');
      return r && r.id !== undefined ? { id: r.id, at: Number(r.at) || 0 } : null;
    } catch (e) { return null; }
  }
  _saveMatchRecord(record) {
    const s = this._store();
    if (!s || !s.setItem) return;
    try { s.setItem(MATCH_KEY, JSON.stringify(record)); } catch (e) { /* quota */ }
  }

  bind() {
    const c = this.client, g = this.game, hud = g.hud;
    c.onSnapshot = (f) => this.applySnapshot(f);
    c.onCommand = (cmd) => {
      if (this._originalApply) this._originalApply(cmd);
      else g.world.applyCommand(cmd);
    };
    c.onTick = () => g.world.step();
    c.on('slot', () => {
      // The seat is claimed; READY is a player action (LobbyScreen's ready
      // button) rather than something the connection does implicitly.
      const screen = g.screens && g.screens.lobby;
      if (screen && screen.setRoomState) screen.setRoomState(this.roomState());
    });
    c.on('snapshot', () => {
      // GameSession.selectSlot(): claim the first free seat from the snapshot's
      // names[]. Without this the UI never sets playerIndex and sendCommand
      // (which requires cmd.playerId === playerIndex) silently drops orders.
      const names = c.lobbyState && c.lobbyState.names ? c.lobbyState.names : [];
      let slot = -1;
      for (let i = 0; i < c.slotCount; i++) if (!names[i]) { slot = i; break; }
      if (slot >= 0) c.selectSlot(slot);
    });
    c.on('rooms', (rooms) => {
      this.rooms = rooms;
      const screen = g.screens && g.screens.lobby;
      if (screen && screen.setRooms) screen.setRooms(rooms);
    });
    c.on('roomCreated', (frame) => {
      c.joinRoom(frame.id);
      this.listRooms();
    });
    c.on('room', (room) => {
      const screen = g.screens && g.screens.lobby;
      if (screen && screen.setRoomDetail) screen.setRoomDetail(room);
    });
    c.on('roomUpdated', (frame) => {
      const screen = g.screens && g.screens.lobby;
      if (screen && screen.setRoomDetail) screen.setRoomDetail(frame.room);
      this.listRooms();
    });
    c.on('authError', (text) => this._report(text));
    c.on('chat', (text) => hud.pushChat(text));
    c.on('typing', (text) => hud.setChatState({ typing: text }));
    c.on('sync', (sync) => {
      this.syncHud(sync);
      const screen = g.screens && g.screens.lobby;
      if (screen && screen.setRoomState) screen.setRoomState(this.roomState());
    });
    c.on('abandoned', () => {
      this.matchRecord = { id: this.client.roomId, at: Date.now() };
      g.setState('lobby');
    });
    c.on('error', () => { /* unknown opcode: whole frame already dropped */ });
  }

  _report(text) {
    const screen = this.game.screens && this.game.screens.lobby;
    if (screen && screen.setStatus) screen.setStatus(text);
    else if (this.game.ui && this.game.ui.showToast) this.game.ui.showToast(text, Date.now());
  }

  roomState() {
    const c = this.client;
    const s = c.getLobbyState();
    return {
      connected: this.game.state === 'playing' && s.isPlaying() ? c.slotCount : s.connected,
      names: s.names || [], state: stateName(s.state), slot: c.playerIndex,
      ready: c.readySent, slotCount: c.slotCount,
      roomId: c.roomId, loggedIn: !!(this.auth && this.auth.session.isLoggedIn()),
      username: this.auth ? this.auth.session.username : '',
    };
  }

  syncHud(sync) {
    const c = this.client;
    const s = c.getLobbyState();
    this.game.hud.setChatState({
      visible: true,
      channel: s.isPlaying() ? 'In Game' : (s.state === STATE.PAUSED ? 'Paused' : 'Waiting'),
      players: s.isPlaying() ? c.slotCount : s.connected,
      lines: c.getRecentChat(3),
      typing: c.getTypingText(),
    });
  }

  // NetworkedUnitCommander: all local input goes through the same command ids.
  install() {
    const g = this.game, c = this.client;
    if (g.world._networked) {
      g.net = c;
      g.sessionMode = 'multiplayer';
      if (g.hud.setVoiceState) g.hud.setVoiceState({ visible: true, notice: '' });
      return;
    }
    this._originalApply = g.world.applyCommand.bind(g.world);
    g.world.applyCommand = (frame) => c.sendCommand(frame);
    g.world._networked = true;
    g.net = c;
    g.sessionMode = 'multiplayer';
    this._installed = true;
    this.game.hud.setChatState({ visible: true, minimized: true, channel: 'Offline', players: 0 });
    if (g.hud.setVoiceState) g.hud.setVoiceState({ visible: true, notice: '' });
  }

  applySnapshot(frame) {
    const g = this.game;
    const r = g.saveStore.inflate(frame.world);
    if (!r) return false;
    g.world = r.world;
    g.mapName = r.mapName;
    g.ai = [];
    g.acc = 0;
    g.renderer.selected.clear();
    g.renderer.buildMode = null;
    g.renderer.cameraX = g.world.width / 2;
    g.renderer.cameraY = g.world.height / 2;
    // Rebind the command override onto the freshly loaded world.
    this.install();
    return true;
  }

  connect(roomId) {
    try {
      this.client.connect(this.url, roomId);
      this.install();
    } catch (e) {
      // Headless / offline: no transport available, lobby stays readable.
      if (typeof console !== 'undefined' && console.warn) console.warn('[DSF] net connect failed', e && e.message);
      return false;
    }
    return this.client;
  }

  // Lobby directory: create uploads the complete world (rules + map).
  listRooms() { this.client.listRooms(); return this.rooms; }

  _applyJoinToken(body) {
    if (!this.auth || !body || !body.joinToken) return;
    this.auth.session.setGameToken(body.joinToken, body.playerName);
    this.token = body.joinToken;
    this.client.setIdentity(body.playerName || this.name, body.joinToken);
  }

  // MultiplayerGameMode.createRoom(): REST control plane first (Bearer JWT),
  // then JOIN the returned room; the WS lobby CREATE is the offline fallback.
  async host(spec) {
    const s = spec || {}, g = this.game;
    const mapName = s.mapName || g.skirmishSetup.map;
    if (!this._connected()) this.connect(null);
    if (!g.loadMap(mapName)) return false;
    const snapshot = g.saveStore.snapshot(g.world, mapName, 'multiplayer');
    const roomName = s.roomName || `Game: ${this.name}`;
    const payload = {
      roomName, mapLabel: s.mapLabel || mapName, mapName,
      slotCount: s.slotCount || 2, teamCount: s.teamCount || 2,
      world: snapshot, password: s.password || '',
    };
    if (this.auth && this.auth.session.isLoggedIn()) {
      try {
        const r = await this.auth.createRoom(payload);
        if (r.ok) {
          this._applyJoinToken(r.body);
          this.client.joinRoom(r.body.roomId, payload.password);
          this.matchRecord = { id: r.body.roomId, at: Date.now() };
          this._saveMatchRecord(this.matchRecord);
          this.listRooms();
          return true;
        }
        this._report(r.error);
        return false;
      } catch (e) { this._report(String(e && e.message || e)); return false; }
    }
    this.client.createRoom({ ...payload, secret: payload.password });
    return true;
  }

  // BackendClient.joinRoom(): REST validates the password/capacity and hands
  // out the game token, then the WS handshake carries "name \u0001 gameToken".
  async join(room, password) {
    const id = typeof room === 'object' ? room.id : room;
    if (!this._connected()) this.connect(null);
    if (this.auth && this.auth.session.isLoggedIn()) {
      try {
        const r = await this.auth.joinRoom(id, password);
        if (!r.ok) { this._report(r.error); return false; }
        this._applyJoinToken(r.body);
      } catch (e) { this._report(String(e && e.message || e)); return false; }
    }
    this.client.joinRoom(id, password);
    this.matchRecord = { id, at: Date.now() };
    this._saveMatchRecord(this.matchRecord);
    return true;
  }

  setReady(ready) { return this.client.setReady(ready); }
  selectSlot(slot) { return this.client.selectSlot(slot); }
  admin(type, extra) { return this.client.admin(type, extra); }

  // MultiplayerLobbyScreen polls the directory every 5 seconds.
  startPolling() {
    if (this._pollTimer || typeof setInterval === 'undefined') return;
    this.listRooms();
    this._pollTimer = setInterval(() => this.listRooms(), POLL_MS);
    // Headless gates run in Node: a polling interval must not keep the process
    // alive. WeChat returns a number here, so unref is a no-op on device.
    if (this._pollTimer && typeof this._pollTimer.unref === 'function') this._pollTimer.unref();
  }
  stopPolling() {
    if (this._pollTimer && typeof clearInterval !== 'undefined') clearInterval(this._pollTimer);
    this._pollTimer = null;
  }

  _connected() { return this.client.isConnected(); }

  // GameScreen.update(): once the snapshot has been rebuilt and a seat has been
  // assigned, the local world is ready; the client drives the fixed step.
  update(now) {
    if (this.client.playerIndex >= 0 && !this.client.isWorldReady()) this.client.markWorldReady();
    return this.client.update(now);
  }

  disconnect() {
    this.stopPolling();
    this.client.close();
    this.game.net = null;
    this.game.sessionMode = null;
    if (this._originalApply && this.game.world._networked) {
      this.game.world.applyCommand = this._originalApply;
      delete this.game.world._networked;
      this._originalApply = null;
      this._installed = false;
    }
    this.game.hud.setChatState({ visible: false, lines: [], typing: '' });
    if (this.game.hud.setVoiceState) {
      this.game.hud.setVoiceState({ visible: false, channel: '', status: 'offline', self: null, members: [], notice: '' });
    }
    if (this.game.voice) this.game.voice.detach();
  }

  status() {
    const c = this.client;
    return {
      state: stateName(c.getLobbyState().state), connected: c.isConnected(),
      slot: c.playerIndex, ready: c.readySent, worldReady: c.isWorldReady(),
      latency: Math.round(c.latency.avg), quality: c.latency.quality(Date.now()),
      rooms: this.rooms.length, abandoned: c.isAbandoned(), roomId: c.roomId,
      loggedIn: !!(this.auth && this.auth.session.isLoggedIn()),
      username: this.auth ? this.auth.session.username : '',
    };
  }
}

module.exports = { MultiplayerSession, createLoopbackHub, createLoopbackFactory, POLL_MS, MATCH_KEY };
