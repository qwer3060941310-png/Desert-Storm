// MultiplayerGameMode / NetworkedUnitCommander equivalent: binds the original
// game loop to the WebSocket session. The client never runs an authoritative
// world fork: local commands are sent to the room authority and only the
// commands echoed in an (ACTION... + SYNC) batch are applied locally.
const { NetClient, NetAuthority, STATE, stateName } = require('./net.js');
const { friendlyAuthError } = require('./auth.js');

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
const HOSTED_KEY = 'multiplayer.hosted';
const POLL_MS = 5000; // MultiplayerLobbyScreen scan thread
// A close is followed by an in-flight directory reply that can still contain
// the old room. Ignore that id briefly so the lobby never flashes it again.
const CLOSED_ROOM_TTL_MS = 5 * 60 * 1000;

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
    this.closedRooms = new Map();
    // MultiplayerGameMode keeps the match record on disk for re-entry.
    this.matchRecord = this._readMatchRecord();
    // A room this account created stays listed while it is WAITING; remember
    // its id so the lobby can still close it after leaving the match.
    this.hostedRoomId = this._readHostedRoom();
    this._pollTimer = null;
    this._originalApply = null;
    this._installed = false;
    this._resultReported = false;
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

  _readHostedRoom() {
    const s = this._store();
    if (!s || !s.getItem) return null;
    try {
      const raw = s.getItem(HOSTED_KEY);
      if (!raw) return null;
      const id = JSON.parse(raw);
      return id === null ? null : (Number.isFinite(Number(id)) ? Number(id) : String(id));
    } catch (e) { return null; }
  }

  _saveHostedRoom(id) {
    const s = this._store();
    if (!s || !s.setItem) return;
    try {
      if (id === null || id === undefined || id === '') s.removeItem ? s.removeItem(HOSTED_KEY) : s.setItem(HOSTED_KEY, '');
      else s.setItem(HOSTED_KEY, JSON.stringify(id));
    } catch (e) { /* quota */ }
  }

  _rememberClosedRoom(id) {
    if (id === null || id === undefined) return;
    this.closedRooms.set(String(id), Date.now());
  }

  _forgetClosedRoom(id) {
    if (id === null || id === undefined) return;
    this.closedRooms.delete(String(id));
  }

  // Filter stale directory entries after a close; both the WS LOBBY.LIST and
  // the REST fallback go through here so a late reply cannot resurrect a room.
  _visibleRooms(rooms) {
    if (!this.closedRooms.size) return rooms || [];
    const now = Date.now();
    for (const [id, at] of this.closedRooms) {
      if (now - at > CLOSED_ROOM_TTL_MS) this.closedRooms.delete(id);
    }
    if (!this.closedRooms.size) return rooms || [];
    return (rooms || []).filter(r => !this.closedRooms.has(String(r.id)));
  }

  _showRooms(rooms) {
    this.rooms = this._visibleRooms(rooms);
    const screen = this.game.screens && this.game.screens.lobby;
    if (screen && screen.setRooms) screen.setRooms(this.rooms);
  }

  bind() {
    const c = this.client, g = this.game, hud = g.hud;
    c.onSnapshot = (f) => this.applySnapshot(f);
    c.onCommand = (cmd) => {
      if (this._originalApply) this._originalApply(cmd);
      else g.world.applyCommand(cmd);
    };
    c.onTick = () => {
      g.world.step();
      // Lockstep clients agree on the outcome; whoever is still connected
      // reports it once so the backend can settle the match.
      if (g.world.gameOver) this.reportResult();
    };
    c.on('slot', () => {
      // The seat is claimed; READY is a player action (LobbyScreen's ready
      // button) rather than something the connection does implicitly.
      const screen = g.screens && g.screens.lobby;
      if (screen && screen.setRoomState) screen.setRoomState(this.roomState());
    });
    c.on('snapshot', () => {
      // Default to the first free seat so the host/guest can play immediately.
      // This is only a default: the lobby's seat buttons call selectSlot() and
      // let any player move to another free seat, as in the retail lobby.
      const names = c.lobbyState && c.lobbyState.names ? c.lobbyState.names : [];
      let slot = -1;
      for (let i = 0; i < c.slotCount; i++) if (!names[i]) { slot = i; break; }
      if (slot >= 0) c.selectSlot(slot);
    });
    c.on('rooms', (rooms) => this._showRooms(rooms));
    c.on('roomCreated', (frame) => {
      this._forgetClosedRoom(frame.id);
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
    c.on('authError', (text) => {
      // connect() opens a lobby-only socket with JOIN {roomId:null}; the
      // authority's "room not found" notice is expected, not a login failure.
      if (/^room not found$/.test(text) && c.roomId == null) return;
      this._report(text);
    });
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
    let s = friendlyAuthError(text);
    if (!s) return;
    // The backend answers in English; the lobby strip is short, so name the
    // actionable reason in the player's language.
    if (/^(unauthorized|invalid session token|session token expired)$/i.test(s)) s = '登录已过期，请重新登录';
    const screen = this.game.screens && this.game.screens.lobby;
    if (screen && screen.setStatus) screen.setStatus(s, true);
    // A toast is visible even on a narrow phone where the status strip wraps.
    if (this.game.ui && this.game.ui.showToast) this.game.ui.showToast(s, Date.now());
  }

  roomState() {
    const c = this.client;
    const s = c.getLobbyState();
    const names = s.names || [];
    const worldPlayers = (c.worldSnapshot && c.worldSnapshot.players) || [];
    const seats = [];
    for (let i = 0; i < c.slotCount; i++) {
      const p = worldPlayers.find(pl => pl && Number(pl.id) === i) || {};
      seats.push({
        slot: i,
        name: names[i] || '',
        nation: p.nation || '',
        team: p.team == null ? '' : String(p.team),
      });
    }
    return {
      connected: this.game.state === 'playing' && s.isPlaying() ? c.slotCount : s.connected,
      names, seats, state: stateName(s.state), slot: c.playerIndex,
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
      channel: s.isPlaying() ? '对局中' : (s.state === STATE.PAUSED ? '已暂停' : '等待中'),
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
    this.game.hud.setChatState({ visible: true, minimized: true, channel: '离线', players: 0 });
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
      // Re-arm the voice endpoint after a disconnect. Listeners are installed
      // once in Game.ensureMultiplayer, so only the sender is rebound here.
      if (this.game.voice && this.game._voiceAttached && !this.game.voice.sendFrame) {
        const net = this.client;
        this.game.voice.attach(f => net.sendVoice(f));
      }
    } catch (e) {
      // Headless / offline: no transport available, lobby stays readable.
      if (typeof console !== 'undefined' && console.warn) console.warn('[DSF] net connect failed', e && e.message);
      return false;
    }
    return this.client;
  }

  // Lobby directory: the WS LOBBY.LIST frame is the live source, but a device
  // whose socket domain is blocked can still browse/create over REST. Without
  // the fallback a freshly created room never shows up in the lobby.
  listRooms() {
    this.client.listRooms();
    if (this.auth && this.auth.session.isLoggedIn() && typeof this.auth.listRooms === 'function') {
      Promise.resolve(this.auth.listRooms()).then((r) => {
        if (!r || !r.ok || !Array.isArray(r.body.rooms) || this._connected()) return;
        this._showRooms(r.body.rooms);
      }).catch(() => { /* WS list stays authoritative */ });
    }
    return this.rooms;
  }

  _applyJoinToken(body) {
    if (!this.auth || !body || !body.joinToken) return;
    this.auth.session.setGameToken(body.joinToken, body.playerName);
    this.token = body.joinToken;
    this.client.setIdentity(body.playerName || this.name, body.joinToken);
  }

  // Settle once per match: winner team plus every seat's team, so the backend
  // can map seats back to accounts. Fire-and-forget; the room state is final.
  resultTeams() {
    const w = this.game && this.game.world;
    if (!w || !Array.isArray(w.players)) return [];
    return w.players
      .filter(p => p && Number.isInteger(p.id))
      .map(p => ({ slot: p.id, team: Number.isInteger(p.team) ? p.team : -1 }));
  }

  reportResult() {
    if (this._resultReported) return false;
    const g = this.game, c = this.client, w = g && g.world;
    if (!this.auth || !c || c.roomId == null || !w || !w.gameOver) return false;
    if (typeof this.auth.reportResult !== 'function') return false;
    const over = w.gameOver;
    let winnerTeam = over.winnerTeam;
    if (!Number.isInteger(winnerTeam)) {
      const ids = over.winnerIds || (over.winnerId != null ? [over.winnerId] : []);
      const first = ids.length ? w.player(ids[0]) : null;
      winnerTeam = first && Number.isInteger(first.team) ? first.team : -1;
    }
    this._resultReported = true;
    const body = {
      winnerTeam,
      duration: Number.isFinite(w.time) ? Math.max(0, Math.round(w.time)) : 0,
      endReason: 'normal',
      teams: this.resultTeams(),
    };
    Promise.resolve(this.auth.reportResult(c.roomId, body)).catch(() => { /* settled server-side */ });
    return true;
  }

  // MultiplayerGameMode.createRoom(): REST control plane first (Bearer JWT),
  // then JOIN the returned room; the WS lobby CREATE is the offline fallback.
  async host(spec) {
    const s = spec || {}, g = this.game;
    const mapName = s.mapName || g.skirmishSetup.map;
    const slotCount = Math.max(2, Math.min(8, Math.floor(Number(s.slotCount) || 2)));
    // null = Default (keep the map's teams), 0 = None (free-for-all),
    // n = n camps assigned by slot % n as in the retail setup screen.
    const rawTeams = s.setup && s.setup.teams;
    const teamCount = rawTeams === 0 ? 0
      : (Number(rawTeams) > 0 ? Math.min(slotCount, Math.floor(Number(rawTeams))) : null);
    if (!this._connected()) this.connect(null);
    // The setup panel keeps its fog/economy/difficulty rows, but nations,
    // teams, starting positions and unit owners are fixed in the snapshot
    // before anyone joins. Every seat is Human; no seat runs a local AI.
    if (!g.loadMap(mapName)) { this._report('地图加载失败，无法创建房间'); return false; }
    const seats = g.world.setupMultiplayerSeats(slotCount, teamCount, s.setup || {});
    const roomTeams = g.world.campCount == null ? 0 : g.world.campCount;
    // loadMap() swapped in a fresh world; rebind the commander to its
    // applyCommand so no order runs locally before the LOAD snapshot arrives.
    this.install();
    const snapshot = g.saveStore.snapshot(g.world, mapName, 'multiplayer');
    const roomName = s.roomName || `Game: ${this.name}`;
    const mapLabel = seats === slotCount ? (s.mapLabel || mapName)
      : `${s.mapLabel || mapName}, ${seats} Players, ${roomTeams} Teams`;
    const payload = {
      roomName, mapLabel, mapName,
      slotCount: seats, teamCount: roomTeams,
      world: snapshot, password: s.password || '',
    };
    if (this.auth && this.auth.session.isLoggedIn()) {
      try {
        const r = await this.auth.createRoom(payload);
        if (r.ok) {
          this._applyJoinToken(r.body);
          this._forgetClosedRoom(r.body.roomId);
          this.client.joinRoom(r.body.roomId, payload.password);
          this.hostedRoomId = r.body.roomId;
          this._saveHostedRoom(this.hostedRoomId);
          this.matchRecord = { id: r.body.roomId, at: Date.now() };
          this._saveMatchRecord(this.matchRecord);
          this._resultReported = false;
          this.listRooms();
          return true;
        }
        this._report(r.error);
        if (r.status === 401 || /unauthorized|expired/i.test(String(r.error || ''))) {
          if (g.setState) g.setState('login');
        }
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
    this._resultReported = false;
    return true;
  }

  setReady(ready) { return this.client.setReady(ready); }
  selectSlot(slot) { return this.client.selectSlot(slot); }
  admin(type, extra) { return this.client.admin(type, extra); }

  // Retire a room the player hosted. The REST /leave call is the authoritative
  // close for an account room; admin CLOSE is the offline/WS-only fallback.
  // Both paths release the local endpoint so a closed room never lingers in
  // the directory or keeps polling after the host decides to leave.
  async closeRoom(roomId) {
    // Only a live socket identifies the room we are attached to. A stale
    // roomId after disconnect must never hijack the close target.
    const liveRoom = this.client.isConnected && this.client.isConnected()
      ? this.client.roomId : null;
    let id = roomId;
    if (id === undefined || id === null) {
      id = liveRoom !== null && liveRoom !== undefined ? liveRoom : this.hostedRoomId;
    }
    if (id === undefined || id === null) return false;
    const connected = liveRoom !== null && liveRoom !== undefined
      && Number(liveRoom) === Number(id);
    let closed = false;
    if (this.auth && typeof this.auth.closeRoom === 'function' && this.auth.session.isLoggedIn()) {
      try {
        const r = await this.auth.closeRoom(id);
        if (!r.ok) { this._report(r.error); return false; }
        // The local backend reports `closed:false` when the caller is not the
        // owner. Never paint "room closed" over a server-side no-op.
        if (r.body && r.body.closed === false) {
          this._report('关闭失败：该房间不是你创建的');
          return false;
        }
        closed = true;
      } catch (e) { this._report(String(e && e.message || e)); return false; }
    } else if (connected) {
      this.admin('CLOSE');
      closed = true;
    }
    if (!closed) { this._report('没有可关闭的房间'); return false; }
    // Closing an owned room from the lobby must not drop the player from a
    // different live match, but a stale id with no socket at all is cleared.
    if (connected) this.disconnect();
    if (connected || !this._connected()) this.client.roomId = null;
    if (this.hostedRoomId !== null && this.hostedRoomId !== undefined
      && Number(this.hostedRoomId) === Number(id)) {
      this.hostedRoomId = null;
      this._saveHostedRoom(null);
    }
    this._rememberClosedRoom(id);
    this._showRooms(this.rooms);
    this.listRooms();
    return true;
  }

  // MultiplayerLobbyScreen polls the directory every 5 seconds.
  startPolling() {
    if (this._pollTimer || typeof setInterval === 'undefined') return;
    this.listRooms();
    this.pingPresence();
    this._pollTimer = setInterval(() => this.listRooms(), POLL_MS);
    // hoduan leases expire after 90s; 30s keeps the lobby seat visibly online.
    this._presenceTimer = setInterval(() => this.pingPresence(), 30000);
    // Headless gates run in Node: a polling interval must not keep the process
    // alive. WeChat returns a number here, so unref is a no-op on device.
    if (this._pollTimer && typeof this._pollTimer.unref === 'function') this._pollTimer.unref();
    if (this._presenceTimer && typeof this._presenceTimer.unref === 'function') this._presenceTimer.unref();
  }
  stopPolling() {
    if (this._pollTimer && typeof clearInterval !== 'undefined') clearInterval(this._pollTimer);
    if (this._presenceTimer && typeof clearInterval !== 'undefined') clearInterval(this._presenceTimer);
    this._pollTimer = null;
    this._presenceTimer = null;
  }

  pingPresence() {
    if (!this.auth || typeof this.auth.presence !== 'function') return;
    if (!this.auth.session || !this.auth.session.isLoggedIn()) return;
    Promise.resolve(this.auth.presence()).catch(() => { /* lease retried next tick */ });
  }

  _connected() { return this.client.isConnected(); }

  // GameScreen.update(): once the snapshot has been rebuilt and a seat has been
  // assigned, the local world is ready; the client drives the fixed step.
  update(now) {
    if (this.client.playerIndex >= 0 && !this.client.isWorldReady()) this.client.markWorldReady();
    // REST create/join enters the match directly, skipping the lobby's manual
    // ready button. Without this the authority never sees OP.READY and keeps the
    // room in WAITING forever, so a full room (2/2) never starts the match.
    if (this.client.playerIndex >= 0 && !this.client.readySent) this.client.setReady(true);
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
      hostedRoomId: this.hostedRoomId,
      loggedIn: !!(this.auth && this.auth.session.isLoggedIn()),
      username: this.auth ? this.auth.session.username : '',
    };
  }
}

module.exports = { MultiplayerSession, createLoopbackHub, createLoopbackFactory, POLL_MS, MATCH_KEY, HOSTED_KEY };
