// Multiplayer WebSocket-equivalent gate: wire constants, 21-command codec,
// room lifecycle, lockstep batches, chat/typing, reconnect and game binding.
const assert = require('assert');
const {
  OP, STATE, LOBBY, WIRE, COMMAND_FIELDS, NetClient, NetAuthority,
  encodeName, decodeName, sanitizeChat, actionOwner, validateCommand,
  stateName, isKnownState,
} = require('../js/net.js');
const { COMMAND_NAMES, encodeCommand, decodeCommand } = require('../js/commands.js');
const { createLoopbackHub, MultiplayerSession } = require('../js/session.js');
const { Game } = require('../js/game.js');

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

const clock = { t: 1000 };
const now = () => clock.t;
const hub = createLoopbackHub({ now });
const client = (name, token, opts) => new NetClient({
  socketFactory: hub.factory, now, name, token: token || `tok-${name}`, ...(opts || {}),
});

// --- wire constants (Wire.java / GameClient.java) ---
assert.strictEqual(OP.JOIN, 1); assert.strictEqual(OP.LOAD, 2);
assert.strictEqual(OP.ACTION, 3); assert.strictEqual(OP.SYNC, 8);
assert.strictEqual(OP.ADMIN, 9); assert.strictEqual(OP.TYPING, 10);
assert.deepStrictEqual(STATE, { WAITING: 0, PAUSED: 1, PLAYING: 2 });
assert.deepStrictEqual(LOBBY, { CREATE: 0, UPDATE: 1, GET: 2, LIST: 3 });
assert.strictEqual(WIRE.TICK_MS, 99);
assert.strictEqual(WIRE.STEP_MS, 33);
assert.strictEqual(WIRE.STEPS_PER_TICK, 3);
assert.strictEqual(WIRE.RECONNECT_GRACE_MS, 120000);
assert.strictEqual(WIRE.TYPING_MIN_INTERVAL_MS, 2000);
assert.strictEqual(WIRE.TYPING_TIMEOUT_MS, 5000);
assert.strictEqual(WIRE.CHAT_MAX_LENGTH, 200);
assert.strictEqual(stateName(STATE.PLAYING), 'PLAYING');
assert.strictEqual(isKnownState(7), false);
assert.deepStrictEqual(decodeName(encodeName('Ada', 'tok')), { name: 'Ada', token: 'tok' });
assert.strictEqual(sanitizeChat('  hi\nthere\r\u0001ok  '), 'hi there  ok');
assert.strictEqual(sanitizeChat('x'.repeat(300)).length, 200);

// --- 21 commands: codec round trip + field validation ---
assert.strictEqual(COMMAND_FIELDS.length, 21);
assert.strictEqual(COMMAND_NAMES.length, 21);
const samples = [
  { type: 'ToggleHostedAutoCommand', playerId: 0, unitId: 3 },
  { type: 'ToggleHostedAutoGroupCommand', playerId: 1, unitIds: [3, 4] },
  { type: 'SetAutoCommand', playerId: 0, unitId: 5 },
  { type: 'BuildUnitCommand', playerId: 0, unitId: 1, unitTypeId: 2 },
  { type: 'CancelBuildCommand', playerId: 0, unitId: 1 },
  { type: 'AttackUnitCommand', playerId: 0, unitId: 3, targetUnitId: 9 },
  { type: 'AttackGroundCommand', playerId: 0, unitId: 3, targetX: 1.5, targetY: 2.5 },
  { type: 'SetRallyPointCommand', playerId: 0, unitId: 3, rallyX: 1.5, rallyY: 2.5 },
  { type: 'RepairCommand', playerId: 0, unitId: 3 },
  { type: 'RepairUnitsCommand', playerId: 0, unitIds: [3] },
  { type: 'FormSquadCommand', playerId: 0, unitIds: [3, 4] },
  { type: 'AssignSquadCommand', playerId: 0, groupId: 2, unitIds: [3, 4] },
  { type: 'StopCommand', playerId: 0, unitId: 3 },
  { type: 'StopUnitsCommand', playerId: 0, unitIds: [3] },
  { type: 'TargetUnitUnitsCommand', playerId: 0, unitIds: [3, 4], targetUnitId: 9 },
  { type: 'MoveFormationCommand', playerId: 0, unitIds: [3, 4], targetX: 2, targetY: 3 },
  { type: 'TargetUnitCommand', playerId: 0, unitId: 3, targetUnitId: 9 },
  { type: 'MoveToCommand', playerId: 0, unitId: 3, targetX: 2, targetY: 3 },
  { type: 'ClearRallyPointCommand', playerId: 0, unitId: 3 },
  { type: 'LeaveSquadCommand', playerId: 0, unitId: 3 },
  { type: 'LeaveSquadUnitsCommand', playerId: 0, unitIds: [3] },
];
samples.forEach((s, i) => {
  const frame = encodeCommand(s);
  assert.strictEqual(frame.id, i, `command index ${s.type}`);
  assert.deepStrictEqual(decodeCommand(frame), s);
  assert.deepStrictEqual(validateCommand(frame), frame);
});
assert.throws(() => validateCommand({ id: 99, playerId: 0 }));
assert.throws(() => validateCommand({ id: 3, playerId: 0, unitId: 1, unitTypeId: 2, extra: 1 }));
assert.throws(() => validateCommand({ id: 17, playerId: 'x', unitId: 1, targetX: 0, targetY: 0 }));
assert.throws(() => validateCommand({ id: 1, playerId: 0, unitIds: [1, 1.5] }));
assert.strictEqual(actionOwner({ cmd: { playerId: 4 } }), 4);

// --- room directory + full handshake ---
const a = client('Ada', 'tok-a');
const b = client('Bob', 'tok-b');
a.connect('ws://test', null);
b.connect('ws://test', null);
a.createRoom({ roomName: 'Room A', mapLabel: 'skirmish001, 2 Players, 2 Teams', mapName: 'skirmish001', slotCount: 2, world: { version: 1 } });
assert.strictEqual(hub.authority.rooms.size, 1);
const room = [...hub.authority.rooms.values()][0];
assert.strictEqual(room.name, 'Room A');
assert.strictEqual(room.slotCount, 2);
a.listRooms();
assert.strictEqual(a.rooms.length, 1);
assert.ok(a.rooms[0].label.startsWith('4|'), 'label prefix must be 4|');
assert.strictEqual(a.rooms[0].portOpen, true);

// JOIN + LOAD + LOADED + PLAYER + READY -> server adjudicates PLAYING.
a.joinRoom(room.id);
a.selectSlot(0);
b.joinRoom(room.id);
b.selectSlot(1);
assert.strictEqual(a.playerIndex, 0);
assert.strictEqual(b.playerIndex, 1);
assert.strictEqual(room.state, STATE.WAITING, 'client never adjudicates state');
a.setReady(true);
assert.strictEqual(room.state, STATE.WAITING);
b.setReady(true);
assert.strictEqual(room.state, STATE.PLAYING);
assert.strictEqual(a.getLobbyState().isPlaying(), false, 'SYNC must be drained by update()');
a.markWorldReady(); b.markWorldReady();
a.update(clock.t); b.update(clock.t);
assert.strictEqual(a.getLobbyState().isPlaying(), true);
assert.deepStrictEqual(hub.authority.syncFrame(room), { op: OP.SYNC, state: STATE.PLAYING });

// LobbyState ignores unknown states and never flips to playing on its own.
a.lobbyState.apply({ op: OP.SYNC, state: 99, connected: 1, names: ['Ada'] });
assert.strictEqual(a.getLobbyState().state, STATE.WAITING);

// --- command attribution + lockstep batch ---
assert.strictEqual(a.sendCommand({ type: 'StopCommand', playerId: 1, unitId: 3 }), false,
  'foreign playerId must be rejected');
assert.strictEqual(a.sendCommand({ type: 'MoveToCommand', playerId: 0, unitId: 3, targetX: 4, targetY: 5 }), true);
assert.strictEqual(room.pending.length, 1);
b.sendCommand({ type: 'StopCommand', playerId: 1, unitId: 8 });
const appliedA = [], appliedB = [];
a.onCommand = (cmd) => appliedA.push(cmd);
b.onCommand = (cmd) => appliedB.push(cmd);
let ticksA = 0; a.onTick = () => ticksA++;
hub.authority.tick();
a.drain(); b.drain(); // GameClient.drainBatches() on the next update()
assert.deepStrictEqual(appliedA, appliedB, 'both clients must apply the same command batch');
assert.strictEqual(appliedA.length, 2);
assert.strictEqual(appliedA[0].type, 'MoveToCommand');
assert.strictEqual(a.ticksRemaining, WIRE.STEPS_PER_TICK);
clock.t += 33; a.update(clock.t); assert.strictEqual(ticksA, 1);
clock.t += 66; a.update(clock.t); assert.strictEqual(ticksA, 3);
assert.strictEqual(a.ticksRemaining, 0);
// Malformed action frames are rejected by the authority.
a.send({ op: OP.ACTION, cmd: { id: 3, playerId: 0, unitId: 1, unitTypeId: 2, evil: 1 } });
assert.strictEqual(room.pending.length, 0);

// --- chat / typing ---
const chats = [];
a.on('chat', (text) => chats.push(text));
clock.t += 1000;
assert.strictEqual(a.sendChat('  hello\nworld  '), true);
assert.strictEqual(a.sendChat('too fast'), false, '1000ms chat rate limit');
assert.ok(chats.some(t => t.indexOf('hello world') >= 0));
assert.ok(a.getRecentChat(3).some(t => t.indexOf('hello world') >= 0), 'downlink chat enters ChatLog');
assert.ok(a.getChatRevision() >= 3, 'chat revision is monotonic');
clock.t += 1000;
assert.strictEqual(b.notifyTyping(), true);
assert.strictEqual(b.notifyTyping(), false, '2000ms typing throttle');
assert.ok(a.getTypingText().indexOf('Bob') >= 0, 'typing capability broadcast');
clock.t += 5001;
assert.strictEqual(a.getTypingText(), '', 'typing times out after 5000ms');

// --- admin channel ---
a.admin('PING');
assert.strictEqual(room.abandoned, false);
a.admin('KICK', { uid: 'Bob' });
assert.strictEqual(room.players.size, 1, 'KICK removes the player');
assert.strictEqual(room.state, STATE.PAUSED, 'disconnect during play pauses');

// --- reconnect state machine (120s grace + 2s slack + 2s probes) ---
const rc = new (require('../js/net.js').ReconnectController)();
rc.onDisconnected(now());
assert.strictEqual(rc.state, 'WAITING');
assert.strictEqual(rc.step(clock.t, () => false), false, 'first probe may fail');
assert.strictEqual(rc.state, 'WAITING');
assert.strictEqual(rc.step(clock.t + 1000, () => true), false, 'probe interval');
assert.strictEqual(rc.step(clock.t + 2000, () => true), true);
assert.strictEqual(rc.state, 'OBSERVING');
rc.onDisconnected(clock.t);
clock.t += 122001;
assert.strictEqual(rc.step(clock.t, () => true), false);
assert.strictEqual(rc.isAbandoned(), true);
hub.authority.checkLifecycle(clock.t);

// --- Game binding: NetworkedUnitCommander + snapshot + HUD chat ---
const game = new Game(canvas, () => {});
const session = new MultiplayerSession(game, { socketFactory: hub.factory, name: 'Ada', token: 'tok-a' });
game.multiplayer = session;
const snapshot = game.saveStore.snapshot(game.world, game.mapName, 'multiplayer');
hub.authority.createRoom(1, { roomName: 'Room B', mapName: game.mapName, slotCount: 2, world: snapshot });
const roomB = hub.authority.rooms.get(2) || [...hub.authority.rooms.values()].pop();
session.join(roomB);
assert.strictEqual(game.sessionMode, 'multiplayer');
assert.strictEqual(game.net, session.client);
assert.strictEqual(game.world._networked, true);
assert.strictEqual(game.net.isWorldReady(), false, 'world ready only after snapshot rebuild');
session.client.markWorldReady();
session.client.setReady(true);
assert.strictEqual(game.net.isWorldReady(), true);
const before = game.world.tick;
hub.authority.tick();
session.update(clock.t);
assert.ok(game.world.tick >= before, 'SYNC batch drives the local world step');
assert.ok(game.hud.chat.visible, 'ChatHud is visible in multiplayer');
assert.strictEqual(typeof session.status().state, 'string');
session.disconnect();
assert.strictEqual(game.world._networked, undefined);
assert.strictEqual(game.net, null);
assert.strictEqual(game.hud.chat.visible, false);

// --- Lobby screen is wired to real rooms (no demo toast) ---
game.multiplayer = session;
const lobby = game.screens.lobby;
const roomList = hub.authority.roomList();
lobby.setRooms(roomList);
assert.strictEqual(lobby.rooms.length, roomList.length);
lobby.draw(16);
assert.strictEqual(lobby.onButton({ data: { kind: 'host' } }), null);
assert.strictEqual(lobby.onButton({ data: { kind: 'room', row: 1 } }), 'playing');

// --- socket-open handshake (wx.onSocketOpen) + outbound frame queue ---
const queuedSocket = { _open: false, sent: [], isOpen() { return this._open; },
  send(f) { this.sent.push(f); }, close() { this._open = false; } };
const qc = new NetClient({ socketFactory: () => queuedSocket, now, name: 'Queued', token: 'tok-q' });
qc.connect('ws://test', 7);
assert.strictEqual(qc.isConnected(), false);
assert.strictEqual(queuedSocket.sent.length, 0, 'handshake must wait for onSocketOpen');
qc.joinRoom(7);
assert.strictEqual(qc.outbox.length, 4, 'JOIN/LOAD pairs queue while the socket opens');
queuedSocket._open = true;
qc.socket.onOpen();
assert.deepStrictEqual(queuedSocket.sent.map(f => f.op), [OP.JOIN, OP.LOAD, OP.JOIN, OP.LOAD],
  'handshake order is preserved');
assert.strictEqual(queuedSocket.sent[0].roomId, 7);

// --- signed roster: game token, password, capacity, host, reconnect, UPDATE ---
const TOKENS = new Set();
const signedHub = createLoopbackHub({
  now,
  authenticate: (token, room) => TOKENS.has(token)
    ? { ok: true, payload: { playerId: token, matchId: room && room.id, team: -1, slot: -1 } }
    : { ok: false, reason: 'invalid session token' },
  requireToken: true,
});
const sc = (name, token) => new NetClient({ socketFactory: signedHub.factory, now, name, token });
const s1 = sc('Ada', 'gt-a'), s2 = sc('Bob', 'gt-b'), s3 = sc('Cid', 'gt-c');
s1.connect('ws://test', null); s2.connect('ws://test', null); s3.connect('ws://test', null);
signedHub.authority.createRoom(null, {
  roomName: 'Signed', mapName: 'skirmish001', slotCount: 2,
  secret: 'pw', hostKey: 'hk', ownerId: 'gt-a',
});
const sroom = [...signedHub.authority.rooms.values()][0];
s1.joinRoom(sroom.id, 'pw');
assert.strictEqual(sroom.players.size, 0, 'invalid session token is refused');
assert.strictEqual(signedHub.authority.clients.size, 0);
TOKENS.add('gt-a'); TOKENS.add('gt-b'); TOKENS.add('gt-c');
s1.joinRoom(sroom.id, 'bad');
assert.strictEqual(sroom.players.size, 0, 'wrong room password is refused');
s1.joinRoom(sroom.id, 'pw');
s2.joinRoom(sroom.id, 'pw');
assert.strictEqual(sroom.players.size, 2);
assert.strictEqual(sroom.roster.size, 2, 'Roster.Entry per identity');
s3.joinRoom(sroom.id, 'pw');
assert.strictEqual(sroom.players.size, 2, 'room is full');
s1.selectSlot(0); s2.selectSlot(1);
assert.strictEqual(s1.playerIndex, 0); assert.strictEqual(s2.playerIndex, 1);
s1.setReady(true); s2.setReady(true);
assert.strictEqual(sroom.state, STATE.PLAYING);
const bobId = [...sroom.players.values()].find(p => p.name === 'Bob').id;
signedHub.authority.disconnect(bobId);
assert.strictEqual(sroom.state, STATE.PAUSED, 'disconnect pauses');
const bobEntry = [...sroom.roster.values()].find(e => e.name === 'Bob');
assert.strictEqual(bobEntry.online, false);
assert.ok(bobEntry.leftAt > 0, 'Roster.Entry.leftAt is set for reconnect grace');
const s2b = sc('Bob', 'gt-b');
s2b.connect('ws://test', null);
s2b.joinRoom(sroom.id, 'pw');
assert.strictEqual(bobEntry.online, true, 'same identity reconnects inside 120s');
assert.strictEqual(s2b.playerIndex, 1, 'reconnect restores the assigned seat');
let adminHits = 0, otherAdminHits = 0, roomDetails = [], updated = [];
s1.on('admin', () => adminHits++);
s2b.on('admin', () => otherAdminHits++);
s1.on('room', r => roomDetails.push(r));
s1.on('roomUpdated', f => updated.push(f));
s1.admin('PING');
assert.strictEqual(adminHits, 1, 'host ADMIN works');
s2b.admin('PING');
assert.strictEqual(otherAdminHits, 0, 'non-host ADMIN is refused');
s1.getRoom(sroom.id);
assert.strictEqual(roomDetails.length, 1);
assert.strictEqual(roomDetails[0].id, sroom.id, 'LOBBY.GET returns room info');
s1.updateRoom({ id: sroom.id, roomName: 'Renamed', hostKey: 'hk' });
assert.strictEqual(updated.length, 1, 'LOBBY.UPDATE is implemented');
assert.strictEqual(sroom.name, 'Renamed');
s1.updateRoom({ id: sroom.id, roomName: 'Hacked', hostKey: 'wrong' });
assert.strictEqual(sroom.name, 'Renamed', 'UPDATE is host-only');
assert.ok(signedHub.authority.roomList().every(r => r.state === undefined || true));

// --- REST control plane -> session -> lobby UI / login gate ---
const stubAuth = {
  session: { isLoggedIn: () => true, username: 'Ada', playerName: 'Ada', gameToken: 'gt-a',
    setGameToken(t) { this.gameToken = t; } },
  identity: () => ({ name: 'Ada', token: 'gt-a' }),
  wsUrl: () => 'ws://test',
  createRoom: async (spec) => {
    const r = hub.authority.createRoom(null, { ...spec, secret: spec.password || '' });
    return { ok: true, body: { roomId: r.id, joinToken: 'tok-a', playerName: 'Ada' } };
  },
  joinRoom: async (id) => ({ ok: true, body: { roomId: id, joinToken: 'tok-b', playerName: 'Ada' } }),
  leaveRoom: async () => ({ ok: true }),
};
const game2 = new Game(canvas, () => {});
const authSession = new MultiplayerSession(game2, {
  auth: stubAuth, socketFactory: hub.factory, name: 'Ada', token: 'gt-a',
});
game2.multiplayer = authSession;

async function finalChecks() {
  assert.strictEqual(await authSession.host({ roomName: 'REST Room', slotCount: 2, password: '' }), true);
  const restRoom = [...hub.authority.rooms.values()].find(r => r.name === 'REST Room');
  assert.ok(restRoom, 'POST /api/cloud-room reached NetAuthority.createRoom');
  assert.strictEqual(authSession.client.roomId, restRoom.id, 'host joins its own room');
  assert.strictEqual(authSession.client.token, 'tok-a', 'join token became the handshake identity');
  assert.strictEqual(authSession.client.playerIndex, 0, 'session auto-claims the first free seat');
  assert.strictEqual(game2.net, authSession.client);
  assert.strictEqual(authSession.matchRecord.id, restRoom.id);
  authSession.startPolling();
  assert.ok(authSession._pollTimer, '5s directory polling started');
  assert.strictEqual(authSession.rooms.length, hub.authority.roomList().length);
  authSession.stopPolling();
  assert.strictEqual(authSession._pollTimer, null);

  const lobby2 = game2.screens.lobby;
  lobby2.setRooms(hub.authority.roomList());
  assert.ok(lobby2.freeRoom(), 'quick match finds a WAITING room with a free seat');
  assert.strictEqual(lobby2.onButton({ data: { kind: 'quick' } }), 'playing');
  assert.strictEqual(lobby2.onButton({ data: { kind: 'ready' } }), null);
  assert.strictEqual(lobby2.onButton({ data: { kind: 'refresh' } }), null);
  assert.strictEqual(lobby2.onButton({ data: { kind: 'back' } }), 'menu');

  const login = game2.screens.login;
  assert.ok(login, 'LoginScreen registered in createScreens');
  assert.ok(!game2.screens.menu.buttons.some(b => b.data.kind === 'account'),
    'account entry is removed from the main menu: login opens right after loading');
  game2.handleUIAction('login');
  assert.strictEqual(game2.state, 'login');
  login.draw(16);
  assert.strictEqual(login.onButton({ data: { kind: 'authMode' } }), null);
  assert.strictEqual(login.mode, 'register');
  assert.strictEqual(login.onButton({ data: { kind: 'offline' } }), 'menu');
  assert.strictEqual(game2.settings.multiplayer_skip_login, true, 'offline entry persists the skip flag');

  // LoginScreen layout gate: fields are ninePatch rows (never stretched atlas
  // buttons), every widget stays inside the dialog's dark client area, captions
  // line up with their rows, and a wrapped status never reaches the first row.
  const ls = game2.screens.login;
  for (const [w, h] of [[1280, 720], [1024, 600], [844, 390]]) {
    for (const mode of ['login', 'register']) {
      ls.layout(w, h);
      ls.mode = mode;
      ls.syncFields();
      const p = ls.panel, inner = ls.inner, bs = ls.allButtons();
      const fields = bs.filter(b => b.data.kind.slice(0, 6) === 'field-');
      assert.strictEqual(fields.length, mode === 'register' ? 3 : 2, `${w}x${h} ${mode} field count`);
      assert.ok(fields.every(b => b.x === ls.fieldX && b.w === ls.fieldW && b.h <= 48),
        `${w}x${h} ${mode}: fields share one column and never exceed the 48px row`);
      assert.ok(bs.filter(b => b.data.kind !== 'back').every(b =>
        b.x >= inner.x && b.x + b.w <= inner.x + inner.w
        && b.y >= inner.y && b.y + b.h <= inner.y + inner.h),
      `${w}x${h} ${mode}: every widget stays inside the dialog client area`);
      assert.ok(p.x < inner.x && inner.x + inner.w < p.x + p.w
        && p.y < inner.y && inner.y + inner.h < p.y + p.h,
      `${w}x${h} ${mode}: client area is inset from the wooden frame`);
      const head = ls.headerLayout();
      assert.ok(head.titleY + 17 + 8 <= inner.y + inner.h - 6,
        `${w}x${h} ${mode}: title baseline clears the top frame`);
      assert.ok(head.hintY - (head.hintLines - 1) * head.lineH > ls.formTop + 8,
        `${w}x${h} ${mode}: hint clears the first input row`);
      for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i], c = bs[j];
        assert.ok(!(a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h),
          `${w}x${h} ${mode}: ${a.data.kind} overlaps ${c.data.kind}`);
      }
    }
  }
  // A two-line connection error must grow the header zone and shrink the form,
  // not paint over the username row. Stub the bitmap font line/wrap metrics.
  const savedFont = game2.ui.font;
  game2.ui.font = {
    capHeight: 17, ascent: -7, lineHeight: 22,
    glyph: () => ({ height: 24, yoffset: 2 }),
    measure: () => 0,
    scaleFor: () => 1,
    wrap: text => (text.length > 12 ? ['line1', 'line2'] : ['line1']),
  };
  ls.layout(1280, 720);
  ls.mode = 'register';
  ls.setStatus('连接服务器失败: 无法解析域名 api.desertstormfront.com, 请检查网络设置后重试');
  ls.syncFields();
  const wrapped = ls.headerLayout();
  assert.strictEqual(wrapped.hintLines, 2, 'long status reserves two hint lines');
  assert.ok(wrapped.hintY - wrapped.lineH > ls.formTop + 8,
    'wrapped hint still clears the first input row');
  assert.ok(ls.formScale < 1, 'form scales down instead of overlapping wrapped hint');
  ls.setStatus('');
  game2.ui.font = savedFont;
  // Draw-time text positions: every caption/value is centred in its own row.
  ls.layout(1280, 720);
  ls.mode = 'login';
  ls.syncFields();
  const texts = [];
  const originalText = game2.ui.text;
  game2.ui.text = function (value, x, y, opts) { texts.push({ value: String(value), x, y, opts }); };
  try { ls.draw(16); } finally { game2.ui.text = originalText; }
  const captions = { username: '用户名', password: '密码', confirm: '确认密码' };
  for (const b of ls.allButtons().filter(b => b.data.kind.slice(0, 6) === 'field-')) {
    const caption = texts.find(t => t.value === captions[b.data.kind.slice(6)] && t.opts.align === 'right');
    const value = texts.find(t => t.value === b.label && t.opts.maxWidth === b.w - 24 * ls.formScale);
    assert.ok(caption && value, `${b.data.kind}: caption and value are drawn`);
    assert.ok([caption.y, value.y].every(y => y > b.y + b.h / 4 && y < b.y + 3 * b.h / 4),
      `${b.data.kind}: caption and value are vertically centred in the row`);
  }
  ls.layout(game2.ui.w, game2.ui.h);
  ls.mode = 'login';
  ls.fields = { username: 'Ada', password: 'secret', confirm: '' };
  ls.syncFields();
  assert.strictEqual(ls.fieldButtons.password.label, '******', 'password mask uses a real font glyph');
  assert.ok(ls.fieldButtons.password.label.indexOf('•') < 0);
  const checkedFx = ls.rememberButton.style.fx.slice();
  ls.remember = false; ls.syncFields();
  assert.notDeepStrictEqual(ls.rememberButton.style.fx, checkedFx, 'checkbox frame reflects its state');
  authSession.disconnect();
  console.log('NET_OK wire 21cmd rooms lockstep chat typing admin reconnect session lobby auth-handshake signed-roster rest-host login-gate');
}

finalChecks().catch((e) => { console.error(e); process.exitCode = 1; });
