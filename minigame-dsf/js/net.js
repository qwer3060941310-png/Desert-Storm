// WebSocket equivalent of net/wire/Wire.java, ClientWireCodec and the
// session/client/* classes. The TCP byte stream is replaced by one JSON frame
// per WebSocket message; op numbers, state values, command ids, lockstep timing,
// snapshot-once semantics, chat/typing rules and the 120s reconnect grace are
// kept at their original values.
const { COMMAND_NAMES, COMMAND_IDS, encodeCommand, decodeCommand } = require('./commands.js');

const OP = Object.freeze({
  PING: 0, JOIN: 1, LOAD: 2, ACTION: 3, CHAT: 4, PLAYER: 5,
  LOADED: 6, READY: 7, SYNC: 8, ADMIN: 9, TYPING: 10,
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
    this.now = o.now || (() => Date.now());
    this.name = o.name || 'Player';
    this.token = o.token || '';
    this.typingEnabled = o.typingEnabled !== false;
    this.listeners = new Map();
    this.socket = null;
    this.url = null;
    this.roomId = null;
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
    const socket = this.socketFactory(url);
    this.socket = socket;
    socket.onMessage = (frame) => this.receive(frame);
    socket.onClose = () => this.reconnect.onDisconnected(this.now());
    this.worldLoading = true;
    this.worldReady = false;
    // PlayerConnection.handshake(): JOIN is the first frame, LOAD follows.
    this.send({ op: OP.JOIN, roomId: this.roomId });
    this.send({ op: OP.LOAD, name: encodeName(this.name, this.token) });
    return this;
  }

  reopen() {
    const ok = this.isConnected();
    if (!ok) this.connect(this.url, this.roomId);
    return this.isConnected();
  }

  send(frame) { if (this.isConnected()) this.socket.send(frame); }
  close() { if (this.socket && this.socket.close) this.socket.close(); this.socket = null; }

  receive(frame) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.ch === 'lobby') {
      if (frame.op === LOBBY.LIST) { this.rooms = frame.rooms || []; this.emit('rooms', this.rooms); }
      else if (frame.op === LOBBY.CREATE) this.emit('roomCreated', frame);
      else if (frame.op === LOBBY.GET) this.emit('room', frame.room);
      return;
    }
    switch (frame.op) {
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
        this.emit('chat', frame.text);
        break;
      case OP.TYPING:
        if (typeof frame.name === 'string') {
          this.typing.note(frame.name, this.now());
          this.emit('typing', this.typing.text(this.now()));
        }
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

  // Re-send JOIN + LOAD on room entry / reconnect (GameClient.openConnection()).
  joinRoom(id) {
    this.roomId = id;
    this.worldLoading = true;
    this.worldReady = false;
    this.send({ op: OP.JOIN, roomId: id, nameToken: encodeName(this.name, this.token) });
    this.send({ op: OP.LOAD, name: encodeName(this.name, this.token) });
    return true;
  }

  listRooms() { this.send({ ch: 'lobby', op: LOBBY.LIST, productId: 'operationstormfront_dsf' }); return this.rooms; }
  getRoom(id) { this.send({ ch: 'lobby', op: LOBBY.GET, productId: 'operationstormfront_dsf', id }); }
  createRoom(spec) { this.send({ ch: 'lobby', op: LOBBY.CREATE, productId: 'operationstormfront_dsf', ...(spec || {}) }); }
  admin(type, extra) { this.send({ op: OP.ADMIN, type, ...(extra || {}) }); }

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

function defaultSocketFactory(url) {
  if (typeof wx !== 'undefined' && wx.connectSocket) {
    const socket = wx.connectSocket({ url });
    const s = {
      isOpen: () => !!s._open,
      send: (frame) => { if (s._open) wx.sendSocketMessage({ data: JSON.stringify(frame), fail: () => {} }); },
      close: () => wx.closeSocket({}),
    };
    s._open = true;
    wx.onSocketMessage((res) => { try { if (s.onMessage) s.onMessage(JSON.parse(res.data)); } catch (e) { /* ignore */ } });
    wx.onSocketClose(() => { s._open = false; if (s.onClose) s.onClose(); });
    wx.onSocketError(() => { s._open = false; if (s.onClose) s.onClose(); });
    return s;
  }
  if (typeof WebSocket !== 'undefined') {
    const ws = new WebSocket(url);
    return {
      isOpen: () => ws.readyState === 1,
      send: (frame) => { if (ws.readyState === 1) ws.send(JSON.stringify(frame)); },
      close: () => ws.close(),
      set onMessage(fn) { ws.onmessage = (e) => { try { fn(JSON.parse(e.data)); } catch (err) { /* ignore */ } }; },
      set onClose(fn) { ws.onclose = fn; },
    };
  }
  throw new Error('no WebSocket transport available');
}

// ---- server-side room authority (transport + directory only) ----
class NetAuthority {
  constructor(options) {
    const o = options || {};
    this.send = o.send || (() => {});
    this.close = o.close || (() => {});
    this.now = o.now || (() => Date.now());
    this.rooms = new Map();
    this.clients = new Map();
    this.nextRoomId = 1;
    this.tickMs = WIRE.TICK_MS;
  }

  roomList() {
    return [...this.rooms.values()]
      .filter(r => r.state === STATE.WAITING)
      .map(r => ({
        id: r.id, version: 1, productId: 'operationstormfront_dsf',
        title: r.name, label: `4|${r.label}, ${r.players.size}/${r.slotCount} Players, ${r.teamCount} Teams, Desktop`,
        portOpen: true, timestamp: r.createdAt,
      }));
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
      id, name: s.roomName || `Game: ${s.name || 'Player'}`,
      label: s.mapLabel || `${s.mapName || 'skirmish001'}, ${s.slotCount || 2} Players, 2 Teams`,
      mapName: s.mapName || 'skirmish001', slotCount: Math.max(2, s.slotCount || 2),
      teamCount: s.teamCount || 2, world: s.world || null, hostKey: s.hostKey || '',
      secret: s.secret || '', players: new Map(), state: STATE.WAITING,
      pending: [], createdAt: this.now(), abandoned: false,
    };
    this.rooms.set(id, room);
    this.send(clientId, { ch: 'lobby', op: LOBBY.CREATE, id, host: 'ws', port: 0 });
    this.chat(room, `Game: ${room.name} created.`);
    return room;
  }

  onMessage(clientId, frame) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.ch === 'lobby') {
      if (frame.op === LOBBY.LIST) this.send(clientId, { ch: 'lobby', op: LOBBY.LIST, rooms: this.roomList() });
      else if (frame.op === LOBBY.GET) {
        const r = this.rooms.get(frame.id);
        this.send(clientId, { ch: 'lobby', op: LOBBY.GET, room: r ? this.roomList().find(x => x.id === r.id) : null });
      } else if (frame.op === LOBBY.CREATE) this.createRoom(clientId, frame);
      return;
    }
    const c = this.clients.get(clientId);
    switch (frame.op) {
      case OP.PING: this.send(clientId, { op: OP.PING }); this.close(clientId); break;
      case OP.JOIN: {
        const room = this.rooms.get(frame.roomId) || [...this.rooms.values()][0];
        if (!room) { this.chat({ players: new Map() }, 'No game found'); return; }
        const name = decodeName(frame.nameToken || frame.name);
        const p = {
          id: clientId, name: name.name, token: name.token, slot: -1, ready: false,
          typingCapable: false, disconnectedAt: 0, lastChatAt: 0, room,
        };
        this.clients.set(clientId, p);
        room.players.set(clientId, p);
        this.send(clientId, { op: OP.JOIN, ok: true, roomId: room.id });
        break;
      }
      case OP.LOAD: {
        if (!c || !c.room) return;
        const { name, token } = decodeName(frame.name);
        c.name = name; c.token = token;
        // Full snapshot only; no incremental state sync afterwards.
        this.send(clientId, { op: OP.LOAD, world: c.room.world, names: this.names(c.room) });
        break;
      }
      case OP.LOADED:
        if (c) this.send(clientId, this.syncFrame(c.room));
        break;
      case OP.PLAYER: {
        if (!c) return;
        const slot = Math.max(0, Math.min(c.room.slotCount - 1, Number(frame.slot) || 0));
        for (const p of c.room.players.values()) if (p !== c && p.slot === slot) p.slot = -1;
        c.slot = slot;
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
        if (!c || c.slot < 0) return;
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
      case OP.ADMIN: {
        if (!c || (c.room.secret && frame.secret !== c.room.secret)) return;
        if (frame.type === 'PING') this.send(clientId, { op: OP.ADMIN, ok: true, players: c.room.players.size, gameTime: this.now() });
        else if (frame.type === 'KICK') {
          const victim = [...c.room.players.values()].find(p => p.name === frame.uid);
          if (victim) { this.chat(c.room, `${victim.name} was kicked.`); this.close(victim.id); }
        } else if (frame.type === 'CLOSE') {
          this.chat(c.room, 'Game closed by host.');
          c.room.abandoned = true;
          for (const p of c.room.players.values()) this.close(p.id);
        }
        break;
      }
      default:
        // Do not desynchronise: an unknown frame is dropped as a whole.
        break;
    }
  }

  // Only the server decides WAITING/PAUSED/PLAYING.
  adjudicate(room) {
    const players = [...room.players.values()];
    const allReady = players.length >= 2 && players.every(p => p.slot >= 0 && p.ready);
    const next = allReady ? STATE.PLAYING : (room.state === STATE.PLAYING ? STATE.PAUSED : STATE.WAITING);
    if (next !== room.state) {
      room.state = next;
      this.chat(room, allReady ? 'All players are ready.' : 'Waiting for players...');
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
    for (const room of this.rooms.values()) {
      const alive = [...room.players.values()].filter(p => now - p.disconnectedAt <= WIRE.RECONNECT_GRACE_MS || !p.disconnectedAt);
      if (room.players.size > 1 && alive.length <= 1 && room.players.size > alive.length) {
        room.abandoned = true;
        this.chat(room, 'opponent_forfeit');
      }
    }
  }

  disconnect(clientId) {
    const c = this.clients.get(clientId);
    if (!c) return;
    c.room.players.delete(clientId);
    c.disconnectedAt = this.now();
    this.clients.delete(clientId);
    if (c.room.state === STATE.PLAYING) c.room.state = STATE.PAUSED;
    this.chat(c.room, `${c.name} has disconnected.`);
    this.broadcast(c.room, this.syncFrame(c.room));
  }
}

module.exports = {
  OP, STATE, LOBBY, WIRE, COMMAND_FIELDS,
  stateName, isKnownState, encodeName, decodeName, sanitizeChat, actionOwner, validateCommand,
  LobbyState, LatencyMonitor, ReconnectController, ChatLog, TypingTracker,
  NetClient, NetAuthority, defaultSocketFactory,
};
