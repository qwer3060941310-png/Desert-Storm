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

class MultiplayerSession {
  constructor(game, options) {
    const o = options || {};
    this.game = game;
    this.url = o.url || 'ws://localhost:8090';
    this.token = o.token || `wx-${Math.random().toString(36).slice(2)}`;
    this.client = new NetClient({
      socketFactory: o.socketFactory || undefined,
      name: o.name || 'Player', token: this.token,
      typingEnabled: o.typingEnabled !== false,
    });
    this.rooms = [];
    this.matchRecord = null;
    this._originalApply = null;
    this._installed = false;
    this.bind();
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
      // GameScreen Loading complete: markWorldReady() then setReady(true).
      c.markWorldReady();
      c.setReady(true);
    });
    c.on('rooms', (rooms) => {
      this.rooms = rooms;
      const screen = g.screens.lobby;
      if (screen && screen.setRooms) screen.setRooms(rooms);
    });
    c.on('roomCreated', (frame) => {
      c.joinRoom(frame.id);
      this.listRooms();
    });
    c.on('chat', (text) => hud.pushChat(text));
    c.on('typing', (text) => hud.setChatState({ typing: text }));
    c.on('sync', (sync) => this.syncHud(sync));
    c.on('abandoned', () => {
      this.matchRecord = { id: this.client.roomId, at: Date.now() };
      g.setState('lobby');
    });
    c.on('error', () => { /* unknown opcode: whole frame already dropped */ });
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
    if (g.world._networked) { g.net = c; g.sessionMode = 'multiplayer'; return; }
    this._originalApply = g.world.applyCommand.bind(g.world);
    g.world.applyCommand = (frame) => c.sendCommand(frame);
    g.world._networked = true;
    g.net = c;
    g.sessionMode = 'multiplayer';
    this._installed = true;
    this.game.hud.setChatState({ visible: true, minimized: true, channel: 'Offline', players: 0 });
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

  host(spec) {
    const s = spec || {};
    const g = this.game;
    const mapName = s.mapName || g.skirmishSetup.map;
    if (!this._connected()) this.connect(null);
    if (g.loadMap(mapName)) {
      const snapshot = g.saveStore.snapshot(g.world, mapName, 'multiplayer');
      this.client.createRoom({
        roomName: s.roomName || 'Game: Player', mapLabel: s.mapLabel || mapName,
        mapName, slotCount: s.slotCount || 2, teamCount: s.teamCount || 2,
        world: snapshot, secret: s.secret || '',
      });
    }
    return true;
  }

  join(room) {
    const id = typeof room === 'object' ? room.id : room;
    if (!this._connected()) this.connect(null);
    this.client.joinRoom(id);
    this.matchRecord = { id, at: Date.now() };
    return true;
  }

  _connected() { return this.client.isConnected(); }

  // GameScreen.update(): the session client drives the fixed step in play.
  update(now) { return this.client.update(now); }

  disconnect() {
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
  }

  status() {
    const c = this.client;
    return {
      state: stateName(c.getLobbyState().state), connected: c.isConnected(),
      slot: c.playerIndex, ready: c.readySent, worldReady: c.isWorldReady(),
      latency: Math.round(c.latency.avg), quality: c.latency.quality(Date.now()),
      rooms: this.rooms.length, abandoned: c.isAbandoned(),
    };
  }
}

module.exports = { MultiplayerSession, createLoopbackHub, createLoopbackFactory };
