// In-match team voice: authoritative channel registry (server side) + client
// endpoint. Audio travels over the existing WebSocket as small PCM frames;
// the authority derives every participant's team from the room snapshot, so a
// client cannot join another team's channel by forging a frame.
const VOICE_OP = 11;
const VOICE = Object.freeze({
  OP: VOICE_OP,
  CAPACITY: 4,
  SAMPLE_RATE: 16000,
  FRAME_BYTES: 3200, // 100ms of mono 16-bit PCM
  MAX_AUDIO_B64: 12000,
  MAX_QUEUE: 3,
  TYPES: Object.freeze({ FLAGS: 'flags', STATE: 'state', AUDIO: 'audio', NOTICE: 'notice' }),
});

function normalizeFlags(value) {
  const f = value || {};
  return {
    listenOnly: !!f.listenOnly,
    speaking: f.speaking === undefined ? true : !!f.speaking,
    version: Number.isInteger(f.version) && f.version >= 0 ? f.version : 0,
  };
}

function canSpeak(flags) { return !!flags && !!flags.speaking && !flags.listenOnly; }

// The world snapshot is authoritative; fall back to the room's team layout
// only for old/partial snapshots that carry no player teams.
function teamOf(room, client) {
  if (!room) return null;
  const slot = Number(client && client.slot);
  const players = room.world && room.world.players;
  if (Array.isArray(players)) {
    const p = players.find(pl => pl && Number(pl.id) === slot);
    if (p && p.team !== undefined && p.team !== null && String(p.team) !== '') return String(p.team);
  }
  if (!Number.isInteger(slot) || slot < 0) return null;
  const count = Math.max(1, Math.min(8, Number(room.teamCount) || 2));
  return 'TEAM_' + String.fromCharCode(65 + (slot % count));
}

function channelKey(room, client) {
  const team = teamOf(room, client);
  return team === null ? `seat:${client && client.id === undefined ? 'unknown' : client.id}` : `team:${team}`;
}

// ---- server side ----
class VoiceChannelRegistry {
  constructor(options) {
    const o = options || {};
    this.send = o.send || (() => {});
    this.now = o.now || (() => Date.now());
    this.capacity = Math.max(1, Number(o.capacity) || VOICE.CAPACITY);
    this.channels = new Map();
    this.members = new Map();
    this.revision = 0;
  }

  _channel(key, room) {
    let ch = this.channels.get(key);
    if (!ch) {
      ch = { key, room: room || null, active: new Map(), waiting: [], revision: 0 };
      this.channels.set(key, ch);
    }
    if (room) ch.room = room;
    return ch;
  }

  // First four teammates become active; the rest wait and are promoted when
  // an active member leaves. A reconnect reuses the persisted flag state.
  join(clientId, client, room, savedFlags) {
    if (!client || !Number.isInteger(client.slot) || client.slot < 0) {
      this.notice(clientId, 'voice: select a seat first');
      return false;
    }
    if (this.members.has(clientId)) this.leave(clientId, true);
    const key = channelKey(room, client);
    const ch = this._channel(key, room);
    const flags = normalizeFlags({ ...(savedFlags || {}), ...(client.voiceFlags || {}) });
    const m = {
      id: clientId, slot: client.slot, name: client.name || 'Player', room,
      channel: key, flags, active: false, joinedAt: this.now(),
    };
    this.members.set(clientId, m);
    if (ch.active.size < this.capacity) {
      m.active = true;
      ch.active.set(clientId, m);
    } else {
      ch.waiting.push(clientId);
      this.notice(clientId, 'voice channel is full');
    }
    this._broadcastState(ch);
    return m.active;
  }

  // Called when a reconnected client is assigned a (possibly different) seat.
  // A seat in another team must move the member between channels, otherwise
  // stale membership would leak audio after reassignment.
  reseat(clientId, slot) {
    const m = this.members.get(clientId);
    if (!m || !Number.isInteger(slot) || slot < 0 || m.slot === slot) return false;
    const oldCh = this.channels.get(m.channel);
    const nextKey = channelKey(m.room, { ...m, slot });
    if (nextKey !== m.channel) {
      const flags = { ...m.flags };
      const name = m.name;
      const room = m.room;
      this.leave(clientId, true);
      this.join(clientId, { id: clientId, slot, name, room, voiceFlags: flags }, room, flags);
      if (oldCh) this._broadcastState(oldCh);
    } else {
      m.slot = slot;
      if (oldCh) this._broadcastState(oldCh);
    }
    return true;
  }

  leave(clientId, silent) {
    const m = this.members.get(clientId);
    if (!m) return false;
    const ch = this.channels.get(m.channel);
    this.members.delete(clientId);
    if (!ch) return true;
    ch.active.delete(clientId);
    ch.waiting = ch.waiting.filter(id => id !== clientId);
    while (ch.active.size < this.capacity && ch.waiting.length > 0) {
      const nextId = ch.waiting.shift();
      const next = this.members.get(nextId);
      if (next && next.channel === ch.key) {
        next.active = true;
        ch.active.set(nextId, next);
      }
    }
    if (!silent) this._broadcastState(ch);
    return true;
  }

  getFlags(clientId) {
    const m = this.members.get(clientId);
    return m ? { ...m.flags } : null;
  }

  // Both switches are independent: toggling one never writes the other.
  flags(clientId, patch) {
    const m = this.members.get(clientId);
    if (!m) return null;
    const p = patch || {};
    const next = normalizeFlags({
      listenOnly: p.listenOnly === undefined ? m.flags.listenOnly : p.listenOnly,
      speaking: p.speaking === undefined ? m.flags.speaking : p.speaking,
      version: p.version === undefined ? m.flags.version : p.version,
    });
    m.flags = next;
    const ch = this.channels.get(m.channel);
    if (ch) this._broadcastState(ch);
    return { ...next };
  }

  // The sender's team/channel/slot are looked up server-side; the frame's own
  // channel/from fields are ignored, so cross-team delivery cannot be forged.
  audio(clientId, frame) {
    const m = this.members.get(clientId);
    if (!m || !m.active || !canSpeak(m.flags) || !frame) return 0;
    const pcm = frame.pcm;
    if (typeof pcm !== 'string' || pcm.length === 0 || pcm.length > VOICE.MAX_AUDIO_B64
      || !/^[A-Za-z0-9+/=]+$/.test(pcm)) return 0;
    const seq = Number(frame.seq);
    if (!Number.isInteger(seq) || seq < 0 || Number(frame.rate) !== VOICE.SAMPLE_RATE) return 0;
    const ch = this.channels.get(m.channel);
    if (!ch) return 0;
    let sent = 0;
    for (const [id] of ch.active) {
      if (id === clientId) continue;
      this.send(id, { op: VOICE_OP, type: VOICE.TYPES.AUDIO, channel: ch.key,
        from: m.slot, name: m.name, seq, rate: VOICE.SAMPLE_RATE, pcm });
      sent++;
    }
    return sent;
  }

  notice(clientId, text) {
    this.send(clientId, { op: VOICE_OP, type: VOICE.TYPES.NOTICE, text: String(text || '') });
  }

  stateFrame(clientId) {
    const m = this.members.get(clientId);
    if (!m) {
      return { op: VOICE_OP, type: VOICE.TYPES.STATE, channel: '', capacity: this.capacity,
        status: 'offline', self: null, members: [], revision: this.revision };
    }
    const ch = this.channels.get(m.channel) || this._channel(m.channel, m.room);
    const ordered = [...ch.active.values()].concat(ch.waiting.map(id => this.members.get(id)).filter(Boolean))
      .sort((x, y) => (x.slot - y.slot) || (x.id - y.id));
    return {
      op: VOICE_OP, type: VOICE.TYPES.STATE, channel: ch.key,
      team: teamOf(ch.room, m), capacity: this.capacity, status: m.active ? 'active' : 'waiting',
      revision: ch.revision,
      self: { slot: m.slot, listenOnly: m.flags.listenOnly, speaking: m.flags.speaking,
        canSpeak: canSpeak(m.flags), version: m.flags.version, active: m.active },
      members: ordered.map(p => ({ slot: p.slot, name: p.name, active: p.active,
        listenOnly: p.flags.listenOnly, speaking: p.flags.speaking, canSpeak: canSpeak(p.flags) })),
    };
  }

  _broadcastState(ch) {
    ch.revision = ++this.revision;
    for (const id of [...ch.active.keys(), ...ch.waiting]) {
      if (this.members.has(id)) this.send(id, this.stateFrame(id));
    }
  }

  pruneRoom(room) {
    for (const [key, ch] of [...this.channels]) {
      if (ch.room !== room) continue;
      for (const id of [...ch.active.keys(), ...ch.waiting]) this.members.delete(id);
      this.channels.delete(key);
    }
  }
}

// ---- platform adapters ----
function toBytes(value) {
  if (!value) return new Uint8Array(0);
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer) {
    return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(0);
}

function encodeBase64(value, wxHost) {
  const bytes = toBytes(value);
  if (!bytes.length) return '';
  const hostWx = typeof wx !== 'undefined' ? wx : null;
  if (wxHost && hostWx && typeof hostWx.arrayBufferToBase64 === 'function') {
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return hostWx.arrayBufferToBase64(copy.buffer);
  }
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return typeof btoa === 'function' ? btoa(text) : '';
}

function decodeBase64(value, wxHost) {
  const text = String(value || '');
  if (!text) return new Uint8Array(0);
  const hostWx = typeof wx !== 'undefined' ? wx : null;
  if (wxHost && hostWx && typeof hostWx.base64ToArrayBuffer === 'function') {
    return new Uint8Array(hostWx.base64ToArrayBuffer(text));
  }
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'));
  if (typeof atob === 'function') {
    const raw = atob(text);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  return new Uint8Array(0);
}

function wavBuffer(pcm, rate) {
  const data = toBytes(pcm);
  const out = new ArrayBuffer(44 + data.length);
  const v = new DataView(out);
  const ascii = (off, text) => { for (let i = 0; i < text.length; i++) v.setUint8(off + i, text.charCodeAt(i)); };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + data.length, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);   // PCM
  v.setUint16(22, 1, true);   // mono
  v.setUint32(24, rate || VOICE.SAMPLE_RATE, true);
  v.setUint32(28, (rate || VOICE.SAMPLE_RATE) * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, data.length, true);
  new Uint8Array(out, 44).set(data);
  return out;
}

// ---- client side ----
class VoiceClient {
  constructor(options) {
    const o = options || {};
    this.now = o.now || (() => Date.now());
    this.wxHost = o.wxHost === undefined ? (typeof wx !== 'undefined') : !!o.wxHost;
    const host = this.wxHost && typeof wx !== 'undefined' ? wx : null;
    this.sendFrame = null;
    this.getSlot = o.getSlot || (() => -1);
    this.isActive = o.isActive || (() => true);
    this.onState = o.onState || (() => {});
    this.onNotice = o.onNotice || (() => {});
    this.recorder = o.recorder || (host && host.getRecorderManager ? host.getRecorderManager() : null);
    this.audioFactory = o.audioFactory || (host && host.createInnerAudioContext
      ? () => host.createInnerAudioContext() : null);
    this.fs = o.fs || (host && host.getFileSystemManager ? host.getFileSystemManager() : null);
    this.fileRoot = o.fileRoot || (host && host.env && host.env.USER_DATA_PATH) || null;
    this.encode = o.encodeBase64 || ((v) => encodeBase64(v, this.wxHost));
    this.decode = o.decodeBase64 || ((v) => decodeBase64(v, this.wxHost));
    this.flags = { listenOnly: false, speaking: true, version: 0 };
    this.state = { channel: '', team: '', capacity: VOICE.CAPACITY, status: 'offline',
      self: null, members: [], revision: 0 };
    this.slot = -1;
    this.seq = 0;
    this.fileSeq = 0;
    this.recording = false;
    this._authorized = false;
    this.queues = new Map();
    this.heard = new Map();
    if (this.recorder) this._installRecorder();
  }

  _installRecorder() {
    if (typeof this.recorder.onFrameRecorded === 'function') {
      this.recorder.onFrameRecorded((res) => {
        if (!this.recording || !res) return;
        this._sendAudio(res.frameBuffer || res.frame || res.data);
      });
    }
    if (typeof this.recorder.onError === 'function') {
      this.recorder.onError(() => {
        this.recording = false;
        this.onNotice('麦克风不可用');
      });
    }
  }

  attach(sendFrame) {
    this.sendFrame = typeof sendFrame === 'function' ? sendFrame : null;
    this.onSlotChanged();
    return !!this.sendFrame;
  }

  detach() {
    this.stopRecording();
    this.sendFrame = null;
    this.slot = -1;
    this.state = { ...this.state, channel: '', team: '', status: 'offline', self: null, members: [] };
    for (const [id, q] of this.queues) {
      if (q.current) { try { q.current.stop(); q.current.destroy(); } catch (e) { /* closed */ } }
      for (const item of q.items) this._removeFile(item.path);
      this.queues.delete(id);
    }
    this.emitState();
  }

  onSlotChanged(slot) {
    const value = slot === undefined ? this.getSlot() : slot;
    this.slot = Number.isInteger(value) ? value : -1;
    this._sendFlags();
    this.onActiveChanged();
  }

  onActiveChanged() { this._syncRecording(); }

  emitState() { this.onState(this.snapshot()); }

  snapshot() {
    return { ...this.state, self: { ...this.flags, canSpeak: canSpeak(this.flags), active: this.state.status === 'active' } };
  }

  setListenOnly(value) {
    const next = !!value;
    if (next === this.flags.listenOnly) return next;
    this.flags.listenOnly = next;
    this.flags.version++;
    this._sendFlags();
    this._syncRecording();
    this.emitState();
    return next;
  }

  setSpeaking(value) {
    const next = !!value;
    if (next === this.flags.speaking) return next;
    this.flags.speaking = next;
    this.flags.version++;
    this._sendFlags();
    this._syncRecording();
    this.emitState();
    return next;
  }

  toggleListenOnly() { return this.setListenOnly(!this.flags.listenOnly); }
  toggleSpeaking() { return this.setSpeaking(!this.flags.speaking); }
  effectiveSpeaking() { return canSpeak(this.flags); }

  _sendFlags() {
    if (!this.sendFrame || this.slot < 0) return false;
    this.sendFrame({ op: VOICE_OP, type: VOICE.TYPES.FLAGS, ...this.flags });
    return true;
  }

  onFrame(frame) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.type === VOICE.TYPES.STATE) {
      this.state = {
        channel: frame.channel || '', team: frame.team || '',
        capacity: Number(frame.capacity) || VOICE.CAPACITY,
        status: frame.status || 'offline',
        members: Array.isArray(frame.members) ? frame.members : [],
        revision: Number(frame.revision) || 0,
        self: frame.self || null,
      };
      // A newer local toggle must not be rolled back by an older server state.
      if (frame.self && Number(frame.self.version || 0) >= this.flags.version) {
        this.flags = normalizeFlags(frame.self);
      }
      this._syncRecording();
      this.emitState();
    } else if (frame.type === VOICE.TYPES.AUDIO) {
      this._onAudio(frame);
    } else if (frame.type === VOICE.TYPES.NOTICE) {
      this.onNotice(frame.text || '');
    }
  }

  _canSpeak() {
    return !!(this.sendFrame && this.slot >= 0 && this.effectiveSpeaking()
      && this.isActive() && this.state.status === 'active');
  }

  _syncRecording() {
    if (this._canSpeak()) this.startRecording();
    else this.stopRecording();
  }

  startRecording() {
    if (!this.recorder || this.recording || !this._canSpeak()) return false;
    const begin = () => {
      if (this.recording || !this._canSpeak()) return;
      try {
        this.recording = true;
        this.recorder.start({ format: 'pcm', sampleRate: VOICE.SAMPLE_RATE,
          numberOfChannels: 1, frameSize: VOICE.FRAME_BYTES });
      } catch (e) { this.recording = false; }
    };
    if (this.wxHost && typeof wx !== 'undefined' && !this._authorized
      && typeof wx.authorize === 'function') {
      wx.authorize({ scope: 'scope.record', success: () => { this._authorized = true; begin(); },
        fail: () => this.onNotice('需要麦克风权限才能发言') });
    } else begin();
    return true;
  }

  stopRecording() {
    if (!this.recording || !this.recorder) return false;
    this.recording = false;
    try { this.recorder.stop(); } catch (e) { /* closed */ }
    return true;
  }

  _sendAudio(buffer) {
    if (!this._canSpeak()) return false;
    const pcm = this.encode(buffer);
    if (!pcm || pcm.length > VOICE.MAX_AUDIO_B64) return false;
    this.sendFrame({ op: VOICE_OP, type: VOICE.TYPES.AUDIO, channel: this.state.channel,
      from: this.slot, seq: ++this.seq, rate: VOICE.SAMPLE_RATE, pcm });
    return true;
  }

  _onAudio(frame) {
    const from = Number(frame.from);
    const channel = String(frame.channel || '');
    if (!Number.isInteger(from) || from < 0 || from === this.slot) return;
    // Defence in depth: the authority already filters by channel.
    if (this.state.channel && channel && channel !== this.state.channel) return;
    if (Number(frame.rate) !== VOICE.SAMPLE_RATE || typeof frame.pcm !== 'string') return;
    this.heard.set(from, this.now());
    const bytes = this.decode(frame.pcm);
    if (!bytes.length) return;
    this._queueAudio(from, wavBuffer(bytes, VOICE.SAMPLE_RATE), Number(frame.seq) || 0);
  }

  _removeFile(path) {
    if (!path || !this.fs || typeof this.fs.unlinkSync !== 'function') return;
    try { this.fs.unlinkSync(path); } catch (e) { /* already gone */ }
  }

  _queueAudio(from, buffer, seq) {
    if (!this.audioFactory || !this.fs || !this.fileRoot) return;
    let q = this.queues.get(from);
    if (!q) { q = { playing: false, items: [], current: null }; this.queues.set(from, q); }
    while (q.items.length >= VOICE.MAX_QUEUE) this._removeFile(q.items.shift().path);
    const path = `${this.fileRoot}/dsf-voice-${from}-${seq}-${++this.fileSeq}.wav`;
    try {
      this.fs.writeFileSync(path, buffer, 'binary');
    } catch (e) { return; }
    q.items.push({ path, seq });
    if (!q.playing) this._drain(from, q);
  }

  _drain(from, q) {
    const item = q.items.shift();
    if (!item) { q.playing = false; q.current = null; return; }
    q.playing = true;
    let ctx = null;
    try { ctx = this.audioFactory(); } catch (e) { q.playing = false; return; }
    if (!ctx) { q.playing = false; return; }
    q.current = ctx;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { ctx.destroy(); } catch (e) { /* closed */ }
      this._removeFile(item.path);
      if (q.current === ctx) q.current = null;
      this._drain(from, q);
    };
    try {
      ctx.src = item.path;
      ctx.volume = 1;
      if ('obeyMuteSwitch' in ctx) ctx.obeyMuteSwitch = false;
      if (typeof ctx.onEnded === 'function') ctx.onEnded(finish);
      if (typeof ctx.onError === 'function') ctx.onError(finish);
      ctx.play();
    } catch (e) { finish(); }
  }
}

module.exports = {
  VOICE_OP, VOICE, normalizeFlags, canSpeak, teamOf, channelKey,
  VoiceChannelRegistry, VoiceClient, encodeBase64, decodeBase64, wavBuffer,
};
