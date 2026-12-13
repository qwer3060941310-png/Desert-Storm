// WebSocket equivalent of net/wire/Wire.java, ClientWireCodec and the
// session/client/* classes. The TCP byte stream is replaced by one JSON frame
// per WebSocket message; op numbers, state values, command ids, lockstep timing,
// snapshot-once semantics, chat/typing rules and the 120s reconnect grace are
// kept at their original values.
const { COMMAND_NAMES, COMMAND_IDS, encodeCommand, decodeCommand } = require('./commands.js');
const { VOICE_OP, VOICE, VoiceChannelRegistry } = require('./voice.js');

const OP = Object.freeze({
  PING: 0, JOIN: 1, LOAD: 2, ACTION: 3, CHAT: 4, PLAYER: 5,
  LOADED: 6, READY: 7, SYNC: 8, ADMIN: 9, TYPING: 10, VOICE: VOICE_OP,
});
const STATE = Object.freeze({ WAITING: 0, PAUSED: 1, PLAYING: 2 });
const LOBBY = Object.freeze({ CREATE: 0, UPDATE: 1, GET: 2, LIST: 3 });
const WIRE = Object.freeze({
  STEP_MS: 33, STEPS_PER_TICK: 3, TICK_MS: 99, WORLD_TIMEOUT_MS: 15000,
  TYPING_MIN_INTERVAL_MS: 2000, TYPING_TIMEOUT_MS: 5000,
  CHAT_MIN_INTERVAL_MS: 1000, CHAT_MAX_LENGTH: 200,
  RECONNECT_GRACE_MS: 120000, PROBE_INTERVAL_MS: 2000, GRACE_SLACK_MS: 2000,
  NAME_TOKEN_SEPARATOR: '\u0001', EXPECTED_TICK_MS: 99, SILENT_LOSS_MS: 297,
});
// Field layout of GameCommand.commandClasses (idx 0..20), playerId always first.
const COMMAND_FIELDS = Object.freeze([
  ['playerId', 'unitId'],
  ['playerId', 'unitIds'],
  ['playerId', 'unitId'],
  ['playerId', 'unitId', 'unitTypeId'],
  ['playerId', 'unitId'],
  ['playerId', 'unitId', 'targetUnitId'],
  ['playerId', 'unitId', 'targetX', 'targetY'],
  ['playerId', 'unitId', 'rallyX', 'rallyY'],
  ['playerId', 'unitId'],
  ['playerId', 'unitIds'],
  ['playerId', 'unitIds'],
  ['playerId', 'groupId', 'unitIds'],
  ['playerId', 'unitId'],
  ['playerId', 'unitIds'],
  ['playerId', 'unitIds', 'targetUnitId'],
  ['playerId', 'unitIds', 'targetX', 'targetY'],
  ['playerId', 'unitId', 'targetUnitId'],
  ['playerId', 'unitId', 'targetX', 'targetY'],
  ['playerId', 'unitId'],
  ['playerId', 'unitId'],
  ['playerId', 'unitIds'],
]);

function stateName(s) { return s === STATE.PLAYING ? 'PLAYING' : (s === STATE.PAUSED ? 'PAUSED' : 'WAITING'); }
function isKnownState(s) { return s === STATE.WAITING || s === STATE.PAUSED || s === STATE.PLAYING; }
function encodeName(name, token) { return `${name || 'Player'}${WIRE.NAME_TOKEN_SEPARATOR}${token || ''}`; }
function decodeName(encoded) {
  const p = String(encoded || '').split(WIRE.NAME_TOKEN_SEPARATOR);
  return { name: p[0] || 'Player', token: p[1] || '' };
}
function sanitizeChat(text) {
  return String(text == null ? '' : text).replace(/[\r\n\u0001]/g, ' ').trim().slice(0, WIRE.CHAT_MAX_LENGTH);
}
function actionOwner(frame) { return frame && frame.cmd ? frame.cmd.playerId : null; }

// Reject malformed / out-of-range commands before they reach the world.
function validateCommand(frame) {
  if (!frame || typeof frame !== 'object') throw new Error('command must be an object');
  const id = frame.id;
  if (!Number.isInteger(id) || id < 0 || id >= COMMAND_NAMES.length) throw new Error('unknown command id');
  const fields = COMMAND_FIELDS[id];
  for (const key of Object.keys(frame)) {
    if (key !== 'id' && fields.indexOf(key) < 0) throw new Error(`unexpected field ${key}`);
  }
  for (const key of fields) {
    const v = frame[key];
    if (key === 'unitIds') {
      if (!Array.isArray(v) || v.some(n => !Number.isInteger(n))) throw new Error('unitIds must be int[]');
    } else if (key === 'targetX' || key === 'targetY' || key === 'rallyX' || key === 'rallyY') {
      if (typeof v !== 'number' || !isFinite(v)) throw new Error(`${key} must be finite`);
    } else if (!Number.isInteger(v)) throw new Error(`${key} must be int`);
  }
  return frame;
}

class LobbyState {
  constructor() { this.reset(); }
  reset() { this.state = STATE.WAITING; this.connected = 0; this.names = []; }
  apply(sync) {
    this.state = isKnownState(sync.state) ? sync.state : STATE.WAITING;
    if (this.state !== STATE.PLAYING) {
      this.connected = sync.connected || 0;
      this.names = Array.isArray(sync.names) ? sync.names.slice() : [];
    }
  }
  isPlaying() { return this.state === STATE.PLAYING; }
}

class LatencyMonitor {
  constructor() { this.avg = WIRE.EXPECTED_TICK_MS; this.lastSyncAt = 0; }
  onSync(now) {
    if (this.lastSyncAt) this.avg = 0.8 * this.avg + 0.2 * (now - this.lastSyncAt);
    this.lastSyncAt = now;
  }
  sinceLastSyncMs(now) { return this.lastSyncAt ? now - this.lastSyncAt : 0; }
  isSilentLoss(now) { return this.lastSyncAt > 0 && this.sinceLastSyncMs(now) > WIRE.SILENT_LOSS_MS; }
  quality(now) {
    if (this.isSilentLoss(now)) return 'LOST';
    if (this.avg <= WIRE.EXPECTED_TICK_MS * 1.5) return 'GOOD';
    if (this.avg <= WIRE.SILENT_LOSS_MS) return 'FAIR';
    return 'POOR';
  }
}

class ReconnectController {
  constructor() {
    this.state = 'OBSERVING';
    this.disconnectedAt = 0;
    this.lastProbeAt = 0;
  }
  onDisconnected(now) {
    if (this.state === 'OBSERVING') { this.state = 'WAITING'; this.disconnectedAt = now; }
  }
  isAbandoned() { return this.state === 'ABANDONED'; }
  step(now, reopen) {
    if (this.state !== 'WAITING' && this.state !== 'RECONNECTING') return false;
    if (now - this.disconnectedAt >= WIRE.RECONNECT_GRACE_MS + WIRE.GRACE_SLACK_MS) {
      this.state = 'ABANDONED';
      return false;
    }
    if (now - this.lastProbeAt < WIRE.PROBE_INTERVAL_MS) return false;
    this.lastProbeAt = now;
    this.state = 'RECONNECTING';
    const ok = reopen();
    this.state = ok ? 'OBSERVING' : 'WAITING';
    if (ok) this.disconnectedAt = 0;
    return ok;
  }
}

class ChatLog {
  constructor() { this.entries = []; this.revision = 0; }
  append(text, now) {
    const clean = sanitizeChat(text);
    if (!clean) return null;
    this.entries.push({ text: clean, at: now });
    this.revision++;
    this.prune(now);
    if (this.entries.length > 64) this.entries.splice(0, this.entries.length - 64);
    return clean;
  }
  prune(now) { this.entries = this.entries.filter(e => now - e.at <= 20000); }
  recent(max, now) {
    this.prune(now);
    return this.entries.slice(-Math.max(1, max)).reverse().map(e => e.text);
  }
}

class TypingTracker {
  constructor() { this.byName = new Map(); this.revision = 0; }
  note(name, now) {
    const key = String(name || '');
    if (!key || this.byName.get(key) === now) return;
    this.byName.set(key, now);
    this.revision++;
    if (this.byName.size > 16) this.byName.delete(this.byName.keys().next().value);
  }
  prune(now) {
    for (const [k, t] of this.byName) if (now - t > WIRE.TYPING_TIMEOUT_MS) this.byName.delete(k);
  }
  text(now) {
    this.prune(now);
    const names = [...this.byName.keys()];
    if (names.length === 0) return '';
    return names.length === 1 ? `${names[0]} typing...` : `${names.length} typing...`;
  }
}

// ---- client ----
class NetClient {
  constructor(options) {
    const o = options || {};
    this.socketFactory = o.socketFactory || defaultSocketFactory;
    // Pin the platform at construction time: a reconnect/boot probe can run
    // after a test's wx stub (or an H5 tab's globals) are no longer in scope.
    this.wxHost = o.wxHost === undefined ? (typeof wx !== 'undefined') : !!o.wxHost;
    this.now = o.now || (() => Date.now());
    this.name = o.name || 'Player';
    this.token = o.token || '';
    this.typingEnabled = o.typingEnabled !== false;
    this.listeners = new Map();
    this.socket = null;
    // PlayerConnection.handshake() sends JOIN + LOAD immediately, but a WeChat
    // socket is not writable until onSocketOpen. Frames queue here and flush in
    // order on open, so the handshake is never lost on a real device.
    this.outbox = [];
    this.url = null;
    this.roomId = null;
    this.secret = '';
    this.joinToken = '';
    this.playerIndex = -1;
    this.claimedSlot = null;
    this.readySent = false;
    this.slotCount = 0;
    this.worldLoading = false;
    this.worldReady = false;
    this.lobbyState = new LobbyState();
    this.latency = new LatencyMonitor();
    this.reconnect = new ReconnectController();
    this.chatLog = new ChatLog();
    this.typing = new TypingTracker();
    this.pending = [];
    this.nextTickTime = null;
    this.ticksRemaining = 0;
    this.lastChatAt = 0;
    this.lastTypingAt = 0;
    this.rooms = [];
    this.onTick = null;
    this.onCommand = null;
    this.onSnapshot = null;
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
    return this;
  }
  emit(event, payload) {
    for (const fn of this.listeners.get(event) || []) fn(payload);
  }
  isConnected() { return !!(this.socket && this.socket.isOpen && this.socket.isOpen()); }

  connect(url, roomId) {
    this.url = url;
    this.roomId = roomId === undefined ? null : roomId;
    const socket = this.socketFactory(url, this.wxHost);
    this.socket = socket;
    socket.onMessage = (frame) => this.receive(frame);
    socket.onClose = () => this.reconnect.onDisconnected(this.now());
    socket.onOpen = () => this.flush();
    this.worldLoading = true;
    this.worldReady = false;
    // PlayerConnection.handshake(): JOIN is the first frame, LOAD follows.
    this.send({ op: OP.JOIN, roomId: this.roomId, nameToken: encodeName(this.name, this.token) });
    this.send({ op: OP.LOAD, name: encodeName(this.name, this.token) });
    return this;
  }

  reopen() {
    if (this.isConnected()) return true;
    this.connect(this.url, this.roomId);
    // Socket may still be opening. The silent-loss guard re-arms the probe if
    // no SYNC ever arrives, so reporting "attempt started" is safe.
    return !!this.socket;
  }

  flush() {
    if (!this.socket || !this.isConnected()) return;
    const queued = this.outbox.splice(0);
    for (const frame of queued) this.socket.send(frame);
  }

  send(frame) {
    if (!this.socket) return;
    if (this.isConnected()) { this.flush(); this.socket.send(frame); }
    else this.outbox.push(frame);
  }

  close() {
    if (this.socket && this.socket.close) this.socket.close();
    this.socket = null;
    this.outbox = [];
  }

  receive(frame) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.ch === 'lobby') {
      if (frame.code === -1) { this.emit('error', new Error(frame.error || 'lobby error')); return; }
      if (frame.op === LOBBY.LIST) { this.rooms = frame.rooms || []; this.emit('rooms', this.rooms); }
      else if (frame.op === LOBBY.CREATE) this.emit('roomCreated', frame);
      else if (frame.op === LOBBY.GET) this.emit('room', frame.room);
      else if (frame.op === LOBBY.UPDATE) this.emit('roomUpdated', frame);
      return;
    }
    switch (frame.op) {
      case OP.JOIN:
        this.emit('roomJoined', frame);
        break;
      case OP.LOAD: {
        this.slotCount = (frame.names || []).length;
        this.playerIndex = -1;
        this.lobbyState.reset();
        this.worldLoading = false;
        this.worldReady = false;
        this.pending = [];
        this.nextTickTime = null;
        this.ticksRemaining = 0;
        if (this.onSnapshot) this.onSnapshot(frame);
        this.emit('snapshot', frame);
        this.send({ op: OP.LOADED });
        // Capability declaration: any TYPING frame opts this connection in.
        this.send({ op: OP.TYPING, on: false });
        if (this.claimedSlot !== null) this.send({ op: OP.PLAYER, slot: this.claimedSlot, name: encodeName(this.name, this.token) });
        if (this.readySent) this.send({ op: OP.READY, ready: true });
        break;
      }
      case OP.PLAYER:
        this.playerIndex = frame.slot;
        this.emit('slot', frame.slot);
        break;
      case OP.ACTION:
        this.pending.push({ kind: 'action', cmd: frame.cmd });
        break;
      case OP.SYNC:
        this.pending.push({ kind: 'sync', frame });
        break;
      case OP.CHAT:
        this.chatLog.append(frame.text, this.now());
        if (/^(invalid session token|session token expired|wrong matchId|already connected|you have forfeited this match|room is full|room is not waiting|wrong room password|room not found)/.test(frame.text || '')) {
          this.emit('authError', frame.text);
        }
        this.emit('chat', frame.text);
        break;
      case OP.TYPING:
        if (typeof frame.name === 'string') {
          this.typing.note(frame.name, this.now());
          this.emit('typing', this.typing.text(this.now()));
        }
        break;
      case OP.VOICE:
        this.emit('voice', frame);
        break;
      case OP.ADMIN:
        this.emit('admin', frame);
        break;
      default:
        // WebSocket has message boundaries: drop the whole unknown frame.
        this.emit('error', new Error('unknown opcode ' + frame.op));
        break;
    }
  }

  markWorldReady() { this.worldReady = true; }

  selectSlot(slot) {
    this.claimedSlot = slot;
    this.send({ op: OP.PLAYER, slot, name: encodeName(this.name, this.token) });
    return true;
  }

  setReady(ready) {
    this.readySent = !!ready;
    this.send({ op: OP.READY, ready: this.readySent });
    return this.readySent;
  }

  // NetworkedUnitCommander: only the claimed player's commands are accepted.
  sendCommand(frame) {
    if (this.playerIndex < 0) return false;
    const cmd = encodeCommand(frame);
    validateCommand(cmd);
    if (cmd.playerId !== this.playerIndex) return false;
    this.send({ op: OP.ACTION, cmd });
    return true;
  }

  sendChat(text) {
    const clean = sanitizeChat(text);
    if (!clean) return false;
    const now = this.now();
    if (now - this.lastChatAt < WIRE.CHAT_MIN_INTERVAL_MS) return false;
    this.lastChatAt = now;
    this.send({ op: OP.CHAT, text: clean });
    return true;
  }

  notifyTyping() {
    if (!this.typingEnabled) return false;
    const now = this.now();
    if (now - this.lastTypingAt < WIRE.TYPING_MIN_INTERVAL_MS) return false;
    this.lastTypingAt = now;
    this.send({ op: OP.TYPING, on: true });
    return true;
  }

  // Team voice frames are relayed by the authority; the client never decides
  // who is allowed to hear them.
  sendVoice(frame) {
    if (!frame || typeof frame !== 'object') return false;
    this.send({ op: OP.VOICE, ...frame });
    return true;
  }

  // CloudMatchClient.applyIdentity(): the original handshake has no auth field,
  // so the display name carries "name \u0001 gameToken".
  setIdentity(name, token) {
    this.name = name || 'Player';
    this.token = token || '';
  }

  // Re-send JOIN + LOAD on room entry / reconnect (GameClient.openConnection()).
  joinRoom(id, password) {
    this.roomId = id;
    this.secret = password || '';
    this.worldLoading = true;
    this.worldReady = false;
    this.send({ op: OP.JOIN, roomId: id, nameToken: encodeName(this.name, this.token),
      ...(this.secret ? { password: this.secret } : {}) });
    this.send({ op: OP.LOAD, name: encodeName(this.name, this.token) });
    return true;
  }

  listRooms() { this.send({ ch: 'lobby', op: LOBBY.LIST, productId: 'operationstormfront_dsf' }); return this.rooms; }
  getRoom(id) { this.send({ ch: 'lobby', op: LOBBY.GET, productId: 'operationstormfront_dsf', id }); }
  createRoom(spec) { this.send({ ch: 'lobby', op: LOBBY.CREATE, productId: 'operationstormfront_dsf', ...(spec || {}) }); }
  updateRoom(spec) { this.send({ ch: 'lobby', op: LOBBY.UPDATE, productId: 'operationstormfront_dsf', ...(spec || {}) }); }
  admin(type, extra) {
    this.send({ op: OP.ADMIN, type, ...(this.secret ? { secret: this.secret } : {}), ...(extra || {}) });
  }
  sendPing() { this.send({ op: OP.PING }); }

  // GameClient.drainBatches(): (ACTION... + SYNC) is one atomic batch.
  drain() {
    while (true) {
      const end = this.pending.findIndex(p => p.kind === 'sync');
      if (end < 0) return;
      const batch = this.pending.splice(0, end + 1);
      const sync = batch[batch.length - 1].frame;
      for (const p of batch) {
        if (p.kind !== 'action') continue;
        try {
          const cmd = decodeCommand(validateCommand(p.cmd));
          if (this.onCommand) this.onCommand(cmd);
          this.emit('command', cmd);
        } catch (e) { this.emit('error', e); }
      }
      this.lobbyState.apply(sync);
      this.latency.onSync(this.now());
      this.emit('sync', sync);
      if (this.lobbyState.isPlaying()) this.ticksRemaining = WIRE.STEPS_PER_TICK;
      else this.ticksRemaining = 0;
    }
  }

  // GameClient.update(): fixed 33ms steps driven by SYNC ticks.
  update(nowArg) {
    const now = nowArg === undefined ? this.now() : nowArg;
    if (this.reconnect.state !== 'OBSERVING') {
      this.reconnect.step(now, () => this.reopen());
      if (this.reconnect.isAbandoned()) this.emit('abandoned');
    }
    if (this.latency.isSilentLoss(now)) this.reconnect.onDisconnected(now);
    if (this.worldLoading || !this.worldReady) return false;
    this.drain();
    if (this.nextTickTime === null) this.nextTickTime = now;
    let steps = 0;
    while (this.ticksRemaining > 0 && now >= this.nextTickTime && steps < 8) {
      if (this.onTick) this.onTick();
      this.ticksRemaining--;
      this.nextTickTime += WIRE.STEP_MS;
      steps++;
    }
    return this.lobbyState.isPlaying();
  }

  getChatRevision() { return this.chatLog.revision; }
  getRecentChat(max) { return this.chatLog.recent(max === undefined ? 3 : max, this.now()); }
  getTypingText() { return this.typing.text(this.now()); }
  getLobbyState() { return this.lobbyState; }
  isWorldReady() { return this.worldReady; }
  isAbandoned() { return this.reconnect.isAbandoned(); }
}

function defaultSocketFactory(url, wxHost) {
  const useWx = wxHost === undefined ? (typeof wx !== 'undefined') : wxHost;
  if (useWx) {
    // A wx host without connectSocket (headless wx boot stubs) must not fall
    // through to the Node/browser WebSocket global.
    if (typeof wx === 'undefined' || !wx.connectSocket) throw new Error('wx.connectSocket unavailable');
    wx.connectSocket({ url });
    const s = {
      _open: false, onOpen: null, onMessage: null, onClose: null,
      isOpen: () => !!s._open,
      send: (frame) => { if (s._open) wx.sendSocketMessage({ data: JSON.stringify(frame), fail: () => {} }); },
      close: () => wx.closeSocket({}),
    };
    // wx.connectSocket resolves asynchronously; frames sent before onSocketOpen
    // are queued by NetClient and flushed from here.
    wx.onSocketOpen(() => { s._open = true; if (s.onOpen) s.onOpen(); });
    wx.onSocketMessage((res) => { try { if (s.onMessage) s.onMessage(JSON.parse(res.data)); } catch (e) { /* ignore */ } });
    wx.onSocketClose(() => { s._open = false; if (s.onClose) s.onClose(); });
    wx.onSocketError(() => { s._open = false; if (s.onClose) s.onClose(); });
    return s;
  }
  // Browser H5 preview only. Node has a global WebSocket too, but headless
  // gates must stay offline (MultiplayerSession.connect already degrades to a
  // readable lobby when no transport exists).
  if (typeof WebSocket !== 'undefined'
    && (typeof window !== 'undefined' || typeof document !== 'undefined')) {
    const ws = new WebSocket(url);
    const s = {
      onOpen: null, onMessage: null, onClose: null,
      isOpen: () => ws.readyState === 1,
      send: (frame) => { if (ws.readyState === 1) ws.send(JSON.stringify(frame)); },
      close: () => ws.close(),
    };
    ws.onopen = () => { if (s.onOpen) s.onOpen(); };
    ws.onmessage = (e) => { try { if (s.onMessage) s.onMessage(JSON.parse(e.data)); } catch (err) { /* ignore */ } };
    ws.onclose = () => { if (s.onClose) s.onClose(); };
    ws.onerror = () => { if (s.onClose) s.onClose(); };
    return s;
  }
  throw new Error('no WebSocket transport available');
}

// ---- server-side room authority (directory + roster + state adjudication) ----
// Equivalent of GameSession + Roster + MatchMakingServer: only this side decides
// WAITING/PAUSED/PLAYING, admits players, owns the roster and the lockstep tick.
class NetAuthority {
  constructor(options) {
    const o = options || {};
    this.send = o.send || (() => {});
    this.close = o.close || (() => {});
    this.now = o.now || (() => Date.now());
    // Roster mode "signed" is injected by the backend (crypto stays server-side);
    // without it the authority runs "open" (headless gate / offline demo).
    this.authenticate = typeof o.authenticate === 'function' ? o.authenticate : null;
    this.requireToken = !!this.authenticate && o.requireToken !== false;
    this.rooms = new Map();
    this.clients = new Map();
    this.voice = new VoiceChannelRegistry({ send: (id, frame) => this.send(id, frame), now: this.now });
    this.nextRoomId = 1;
    this.tickMs = WIRE.TICK_MS;
  }

  online(room) { return [...room.players.values()]; }

  roomInfo(room) {
    return {
      id: room.id, version: 1, productId: 'operationstormfront_dsf',
      title: room.name, label: `4|${room.label}, ${this.online(room).length}/${room.slotCount} Players, ${room.teamCount} Teams, Desktop`,
      portOpen: true, timestamp: room.createdAt,
      ...(room.secret ? { locked: true } : {}),
      ...(room.host ? { host: room.host, port: room.port } : {}),
    };
  }

  // MultiplayerLobbyScreen: only WAITING, not-yet-full rooms are listed;
  // starting a match removes it from the directory.
  roomList() {
    return [...this.rooms.values()]
      .filter(r => r.state === STATE.WAITING && !r.abandoned
        && this.online(r).length < r.slotCount)
      .map(r => this.roomInfo(r));
  }

  names(room) {
    const out = new Array(room.slotCount).fill(null);
    for (const p of room.players.values()) if (p.slot >= 0 && p.slot < out.length) out[p.slot] = p.name;
    return out;
  }

  syncFrame(room) {
    const f = { op: OP.SYNC, state: room.state };
    if (room.state !== STATE.PLAYING) {
      f.connected = room.players.size;
      f.names = this.names(room);
    }
    return f;
  }

  broadcast(room, frame, except) {
    for (const p of room.players.values()) if (p.id !== except) this.send(p.id, frame);
  }

  chat(room, text) {
    const clean = sanitizeChat(text);
    if (clean) this.broadcast(room, { op: OP.CHAT, text: clean });
  }

  createRoom(clientId, spec) {
    const s = spec || {};
    const id = this.nextRoomId++;
    const room = {
      id, name: s.roomName || `Game: ${s.ownerName || s.name || 'Player'}`,
      label: s.mapLabel || `${s.mapName || 'skirmish001'}, ${s.slotCount || 2} Players, 2 Teams`,
      mapName: s.mapName || 'skirmish001', slotCount: Math.max(2, Math.min(8, s.slotCount || 2)),
      teamCount: s.teamCount || 2, world: s.world === undefined ? null : s.world,
      hostKey: s.hostKey || '', secret: s.secret || s.password || '',
      ownerId: s.ownerId || '', ownerName: s.ownerName || '',
      host: s.host || 'ws', port: s.port || 0, joinToken: s.joinToken || '',
      players: new Map(), roster: new Map(), state: STATE.WAITING,
      pending: [], createdAt: this.now(), abandoned: false, tickCount: 0,
    };
    this.rooms.set(id, room);
    if (clientId !== null && clientId !== undefined) {
      this.send(clientId, { ch: 'lobby', op: LOBBY.CREATE, id,
        host: room.host, port: room.port, joinToken: room.joinToken });
    }
    this.chat(room, `Game: ${room.name} created.`);
    return room;
  }

  updateRoom(clientId, frame) {
    const room = this.rooms.get(Number(frame.id));
    if (!room) { this.send(clientId, { ch: 'lobby', op: LOBBY.UPDATE, code: -1, error: 'room not found' }); return; }
    if (room.hostKey && frame.hostKey !== room.hostKey) {
      this.send(clientId, { ch: 'lobby', op: LOBBY.UPDATE, code: -1, error: 'host only' }); return;
    }
    for (const key of ['roomName', 'mapLabel', 'mapName', 'slotCount', 'teamCount', 'secret']) {
      if (frame[key] !== undefined) {
        const target = { roomName: 'name', mapLabel: 'label', mapName: 'mapName',
          slotCount: 'slotCount', teamCount: 'teamCount', secret: 'secret' }[key];
        room[target] = key === 'slotCount' ? Math.max(2, Math.min(8, Number(frame[key]) || 2)) : frame[key];
      }
    }
    this.send(clientId, { ch: 'lobby', op: LOBBY.UPDATE, room: this.roomInfo(room) });
    this.broadcast(room, this.syncFrame(room));
  }

  // GameSession.admit() + Roster.authenticate(): token, capacity, password,
  // reconnect grace and the "you have forfeited this match" rule all live here.
  admit(clientId, frame) {
    const room = this.rooms.get(Number(frame.roomId));
    if (!room) { this.send(clientId, { op: OP.CHAT, text: 'room not found' }); return; }
    const { name, token } = decodeName(frame.nameToken || frame.name);
    let auth = { ok: true, payload: { playerId: token || name, team: -1, slot: -1 } };
    if (this.requireToken) {
      auth = this.authenticate(token, room) || { ok: false, reason: 'invalid session token' };
      // "lobby" tokens are valid for the directory but not for a match.
      if (auth.ok && String(auth.payload.matchId) !== String(room.id)) auth = { ok: false, reason: 'wrong matchId' };
    }
    if (!auth.ok) { this.send(clientId, { op: OP.CHAT, text: auth.reason || 'invalid session token' }); return; }
    const uid = String(auth.payload.playerId || token || name);
    const now = this.now();
    let entry = room.roster.get(uid);
    const reconnect = !!(entry && entry.leftAt > 0 && now - entry.leftAt <= WIRE.RECONNECT_GRACE_MS);
    if ((room.abandoned || room.state === STATE.PLAYING) && !reconnect) {
      this.send(clientId, { op: OP.CHAT, text: 'room is not waiting' }); return;
    }
    if (entry && entry.abandoned) {
      this.send(clientId, { op: OP.CHAT, text: 'you have forfeited this match' }); return;
    }
    if (entry && entry.online) {
      this.send(clientId, { op: OP.CHAT, text: 'already connected' }); return;
    }
    // Re-attaching the same connection (JOIN after reconnect) is not a second
    // player: detach without broadcasting a disconnect notice.
    const existing = this.clients.get(clientId);
    if (existing) this.detach(clientId, existing, false);
    if (this.online(room).length >= room.slotCount) {
      this.send(clientId, { op: OP.CHAT, text: 'room is full' }); return;
    }
    if (room.secret && String(frame.password || '') !== room.secret) {
      this.send(clientId, { op: OP.CHAT, text: 'wrong room password' }); return;
    }
    if (!entry) {
      entry = {
        uid, playerId: uid, name, token, team: auth.payload.team === undefined ? -1 : auth.payload.team,
        slot: -1, assignedSlot: -1, online: false, firstSeen: now, leftAt: 0, abandoned: false,
      };
      room.roster.set(uid, entry);
    }
    entry.online = true; entry.leftAt = 0; entry.name = name; entry.token = token;
    const p = {
      id: clientId, name, token, uid, slot: entry.assignedSlot >= 0 ? entry.assignedSlot : -1,
      ready: false, typingCapable: false, disconnectedAt: 0, lastChatAt: 0, room, online: true,
      voiceFlags: entry.voiceFlags ? { ...entry.voiceFlags } : undefined,
    };
    this.clients.set(clientId, p);
    room.players.set(clientId, p);
    this.send(clientId, { op: OP.JOIN, ok: true, roomId: room.id, slotCount: room.slotCount,
      host: room.host, port: room.port, state: room.state });
    // The restored seat is sent with the snapshot (OP.LOAD), not before it:
    // the client's LOAD handler resets playerIndex, so an early PLAYER frame
    // would be erased on reconnect.
    // A re-admission during play pauses the match (GameSession.admit).
    if (room.state === STATE.PLAYING) {
      room.state = STATE.PAUSED;
      this.chat(room, 'Waiting for players...');
    }
    this.broadcast(room, this.syncFrame(room));
    // Slot selection follows LOAD; the client re-sends voice flags on 'slot'.
    if (p.slot >= 0) this.voice.join(clientId, p, room, p.voiceFlags);
  }

  detach(clientId, c, notify) {
    if (!c) return;
    const savedVoice = this.voice.getFlags(clientId);
    c.room.players.delete(clientId);
    this.clients.delete(clientId);
    const entry = c.room.roster.get(c.uid);
    if (entry) {
      entry.online = false;
      entry.leftAt = this.now();
      if (savedVoice) entry.voiceFlags = savedVoice;
    }
    this.voice.leave(clientId);
    c.online = false;
    c.disconnectedAt = this.now();
    if (c.room.state === STATE.PLAYING) c.room.state = STATE.PAUSED;
    if (notify !== false) {
      this.chat(c.room, `${c.name} has disconnected.`);
      this.broadcast(c.room, this.syncFrame(c.room));
    }
  }

  onMessage(clientId, frame) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.ch === 'lobby') {
      if (frame.op === LOBBY.LIST) this.send(clientId, { ch: 'lobby', op: LOBBY.LIST, rooms: this.roomList() });
      else if (frame.op === LOBBY.GET) {
        const r = this.rooms.get(Number(frame.id));
        this.send(clientId, { ch: 'lobby', op: LOBBY.GET, room: r ? this.roomInfo(r) : null });
      } else if (frame.op === LOBBY.CREATE) this.createRoom(clientId, frame);
      else if (frame.op === LOBBY.UPDATE) this.updateRoom(clientId, frame);
      return;
    }
    const c = this.clients.get(clientId);
    switch (frame.op) {
      case OP.PING: this.send(clientId, { op: OP.PING }); this.close(clientId); break;
      case OP.JOIN:
        this.admit(clientId, frame);
        break;
      case OP.LOAD: {
        if (!c || !c.room) return;
        const { name, token } = decodeName(frame.name);
        c.name = name; c.token = token;
        // Full snapshot only; no incremental state sync afterwards.
        this.send(clientId, { op: OP.LOAD, world: c.room.world, names: this.names(c.room) });
        if (c.slot >= 0) this.send(clientId, { op: OP.PLAYER, slot: c.slot });
        break;
      }
      case OP.LOADED:
        if (c) this.send(clientId, this.syncFrame(c.room));
        break;
      case OP.PLAYER: {
        if (!c) return;
        // GameSession.selectSlot(): occupy the requested seat, otherwise shove
        // the player to the first free seat; never evict another connection.
        const taken = (s) => this.online(c.room).some(p => p !== c && p.slot === s);
        let slot = Math.max(0, Math.min(c.room.slotCount - 1, Number(frame.slot) || 0));
        if (taken(slot)) {
          slot = -1;
          for (let i = 0; i < c.room.slotCount; i++) if (!taken(i)) { slot = i; break; }
          if (slot < 0) { this.send(clientId, { op: OP.CHAT, text: 'room is full' }); return; }
        }
        c.slot = slot;
        const e = c.room.roster.get(c.uid);
        if (e) { e.slot = slot; e.assignedSlot = slot; }
        if (!this.voice.reseat(clientId, slot)) {
          this.voice.join(clientId, c, c.room, c.voiceFlags);
        }
        this.send(clientId, { op: OP.PLAYER, slot });
        this.broadcast(c.room, this.syncFrame(c.room));
        break;
      }
      case OP.READY: {
        if (!c) return;
        c.ready = !!frame.ready;
        this.adjudicate(c.room);
        break;
      }
      case OP.ACTION: {
        if (!c || c.slot < 0 || c.room.state !== STATE.PLAYING) return;
        let cmd;
        try { cmd = validateCommand(frame.cmd); } catch (e) { this.send(clientId, { op: OP.CHAT, text: 'Invalid command rejected' }); return; }
        if (actionOwner(frame) !== c.slot) return; // Wire.actionOwner() check
        c.room.pending.push(cmd);
        break;
      }
      case OP.CHAT: {
        if (!c) return;
        const clean = sanitizeChat(frame.text);
        const now = this.now();
        if (!clean || now - c.lastChatAt < WIRE.CHAT_MIN_INTERVAL_MS) return;
        c.lastChatAt = now;
        this.broadcast(c.room, { op: OP.CHAT, text: `${c.name}: ${clean}` });
        break;
      }
      case OP.TYPING: {
        if (!c) return;
        c.typingCapable = true;
        if (frame.on !== true) return;
        for (const p of c.room.players.values()) {
          if (p !== c && p.typingCapable) this.send(p.id, { op: OP.TYPING, name: c.name });
        }
        break;
      }
      case OP.VOICE: {
        if (!c) return;
        if (frame.type === VOICE.TYPES.AUDIO) this.voice.audio(clientId, frame);
        else if (frame.type === VOICE.TYPES.FLAGS) {
          if (!this.voice.flags(clientId, frame)) this.voice.join(clientId, c, c.room, c.voiceFlags);
        } else if (frame.type === 'join') this.voice.join(clientId, c, c.room, c.voiceFlags);
        break;
      }
      case OP.ADMIN: {
        // AdminChannel: the host key (or the room secret) guards PING/KICK/CLOSE.
        if (!c || (c.room.secret && frame.secret !== c.room.secret)) return;
        if (c.room.hostKey && c.uid !== c.room.ownerId) return;
        if (frame.type === 'PING') this.send(clientId, { op: OP.ADMIN, ok: true, players: this.online(c.room).length, gameTime: this.now() });
        else if (frame.type === 'KICK') {
          const victim = this.online(c.room).find(p => p.name === frame.uid || p.uid === frame.uid);
          if (victim) { this.chat(c.room, `${victim.name} was kicked.`); this.close(victim.id); }
        } else if (frame.type === 'CLOSE') {
          this.chat(c.room, 'Game closed by host.');
          c.room.abandoned = true;
          for (const p of this.online(c.room)) this.close(p.id);
        }
        break;
      }
      default:
        // Do not desynchronise: an unknown frame is dropped as a whole.
        break;
    }
  }

  // GameSession.onReadyChanged(): only the server decides WAITING/PAUSED/PLAYING.
  adjudicate(room) {
    const players = this.online(room);
    const ready = players.filter(p => p.slot >= 0 && p.ready).length;
    let next = room.state;
    if (room.state === STATE.PLAYING) {
      if (ready < players.length) next = STATE.PAUSED;
    } else if (players.length >= 2 && ready === players.length) {
      next = STATE.PLAYING;
    }
    // PAUSED keeps waiting for everyone to be ready again (it never falls back
    // to WAITING); WAITING only leaves once two or more seated players are ready.
    if (next !== room.state) {
      room.state = next;
      this.chat(room, next === STATE.PLAYING ? 'All players are ready.' : 'Waiting for players...');
    }
    this.broadcast(room, this.syncFrame(room));
  }

  tick() {
    for (const room of this.rooms.values()) {
      if (room.abandoned) continue;
      if (room.state !== STATE.PLAYING) continue;
      const batch = room.pending.splice(0);
      for (const cmd of batch) this.broadcast(room, { op: OP.ACTION, cmd });
      // ACTIONs then SYNC: the client drains on the SYNC boundary.
      this.broadcast(room, this.syncFrame(room));
      room.tickCount = (room.tickCount || 0) + 1;
    }
  }

  checkLifecycle(now) {
    for (const room of [...this.rooms.values()]) {
      const entries = [...room.roster.values()];
      const alive = entries.filter(e => e.online || (e.leftAt > 0 && now - e.leftAt <= WIRE.RECONNECT_GRACE_MS));
      if (!room.abandoned && entries.length > 1 && alive.length <= 1 && entries.length > alive.length) {
        room.abandoned = true;
        for (const e of entries) if (alive.indexOf(e) < 0) e.abandoned = true;
        this.chat(room, alive.length === 0 ? 'all_forfeit' : 'opponent_forfeit');
      }
      // Rooms with no surviving entry are removed so the directory never leaks.
      if (room.abandoned && this.online(room).length === 0
        && entries.every(e => !e.online && e.leftAt > 0 && now - e.leftAt > WIRE.RECONNECT_GRACE_MS)) {
        this.voice.pruneRoom(room);
        this.rooms.delete(room.id);
      }
    }
  }

  disconnect(clientId) { this.detach(clientId, this.clients.get(clientId)); }
}

module.exports = {
  OP, STATE, LOBBY, WIRE, COMMAND_FIELDS,
  stateName, isKnownState, encodeName, decodeName, sanitizeChat, actionOwner, validateCommand,
  LobbyState, LatencyMonitor, ReconnectController, ChatLog, TypingTracker,
  NetClient, NetAuthority, defaultSocketFactory, VOICE,
};
