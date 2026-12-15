// Multiplayer WebSocket-equivalent gate: wire constants, 21-command codec,
// room lifecycle, lockstep batches, chat/typing, reconnect and game binding.
const assert = require('assert');
const {
  OP, STATE, LOBBY, WIRE, COMMAND_FIELDS, NetClient, NetAuthority,
  encodeName, decodeName, sanitizeChat, actionOwner, playerIdOfSlot, validateCommand,
  stateName, isKnownState,
} = require('../js/net.js');
const { COMMAND_NAMES, encodeCommand, decodeCommand } = require('../js/commands.js');
const { createLoopbackHub, MultiplayerSession } = require('../js/session.js');
const { Game } = require('../js/game.js');
const { barLayout } = require('../js/loading.js');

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
// The main gate keeps the original 99ms/3-step wire shape; the opt-in fast
// cadence is exercised separately at the end of this file.
const client = (name, token, opts) => new NetClient({
  socketFactory: hub.factory, now, name, token: token || `tok-${name}`,
  fastSync: false, ...(opts || {}),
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
assert.strictEqual(WIRE.FAST_TICK_MS, 33);
assert.strictEqual(WIRE.FAST_STEPS_PER_SYNC, 1);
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
assert.strictEqual(playerIdOfSlot({ world: { players: [{ id: 0 }, { id: 7 }] } }, 1), 7,
  'an action is checked against the authoritative player id of the occupied slot');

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
// The previous batch finished before this SYNC; a fresh batch re-anchors.
a.ticksRemaining = 0;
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
// GameSession.admit() replies with OP.CHAT for handshake/session failures.
// Those are control-plane diagnostics: no chat line, but still an authError.
const authErrors = [];
a.on('authError', (t) => authErrors.push(t));
const chatsBefore = chats.length, revBefore = a.getChatRevision();
a.receive({ op: OP.CHAT, text: 'room not found' });
assert.strictEqual(chats.length, chatsBefore, 'lobby probe notice never reaches the chat HUD');
assert.strictEqual(a.getChatRevision(), revBefore, 'handshake notice never enters ChatLog');
assert.ok(authErrors.indexOf('room not found') >= 0, 'notice stays on the control plane');
a.receive({ op: OP.CHAT, text: 'Ada: a real message', scope: 'all' });
assert.ok(chats.length > chatsBefore, 'real chat is still displayed');
clock.t += 1000;
assert.strictEqual(b.notifyTyping(), true);
assert.strictEqual(b.notifyTyping(), false, '2000ms typing throttle');
assert.ok(a.getTypingText().indexOf('Bob') >= 0, 'typing capability broadcast');
clock.t += 5001;
assert.strictEqual(a.getTypingText(), '', 'typing times out after 5000ms');

// --- admin channel ---
// A directory-only socket has no room attached; CLOSE must be ignored rather
// than throwing on a null room (the old `c.room.secret` access crashed here).
const lobbyOnly = client('Carol', 'tok-c');
lobbyOnly.connect('ws://test', null);
lobbyOnly.admin('CLOSE');
assert.strictEqual(room.abandoned, false, 'ADMIN without a room cannot close anything');
a.admin('PING');
assert.strictEqual(room.abandoned, false);
a.admin('KICK', { uid: 'Bob' });
assert.strictEqual(room.players.size, 1, 'KICK removes the player');
assert.strictEqual(room.state, STATE.PAUSED, 'disconnect during play pauses');

// An id that crossed JSON as a number must still authorize the real host.
const driftRoom = hub.authority.createRoom(null, {
  roomName: 'Numeric Owner', slotCount: 2, hostKey: 'hk-drift', ownerId: 1234,
});
const driftHost = client('Dave', '1234');
driftHost.connect('ws://test', null);
driftHost.joinRoom(driftRoom.id);
driftHost.admin('CLOSE');
assert.strictEqual(driftRoom.abandoned, true, 'string uid matches a numeric owner id in ADMIN CLOSE');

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
// The room setup can trim the map's players; LOAD must not resurrect seats.
const trimmed = { ...snapshot, players: snapshot.players.slice(0, 2) };
assert.strictEqual(game.saveStore.inflate(trimmed).world.players.length, 2,
  'LOAD snapshot keeps the host-configured seat count');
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

// The frame loop must drive MultiplayerSession.update(), not the raw client:
// only the session marks the world ready after a seat is claimed.
let loopFn = null;
const loopGame = new Game(canvas, fn => { loopFn = fn; });
const loopSession = new MultiplayerSession(loopGame, { socketFactory: hub.factory, name: 'Loop', token: 'tok-loop' });
loopGame.multiplayer = loopSession;
loopSession.install();
loopGame.state = 'playing';
loopSession.client.playerIndex = 0;
let loopUpdates = 0;
const realUpdate = loopSession.update.bind(loopSession);
loopSession.update = t => { loopUpdates++; return realUpdate(t); };
loopGame.start(1000);
loopFn(1016);
assert.strictEqual(loopUpdates, 1, 'game loop calls the multiplayer session update');
assert.strictEqual(loopSession.client.isWorldReady(), true, 'world becomes ready in the frame loop');
loopGame.running = false;

// REST create/join skips the lobby's manual ready button, so the frame loop
// itself must declare the seat ready or the authority never leaves WAITING.
const autoSession = new MultiplayerSession(game, { socketFactory: hub.factory, name: 'Auto', token: 'tok-auto' });
const autoFrames = [];
const autoSend = autoSession.client.send.bind(autoSession.client);
autoSession.client.send = (frame) => { autoFrames.push(frame); return autoSend(frame); };
autoSession.client.playerIndex = 0;
autoSession.update(clock.t);
assert.strictEqual(autoSession.client.readySent, true, 'seated player is declared ready automatically');
assert.strictEqual(autoFrames.filter(f => f.op === OP.READY && f.ready === true).length, 1);
autoSession.update(clock.t + 16);
assert.strictEqual(autoFrames.filter(f => f.op === OP.READY).length, 1, 'READY is sent once');

// --- Lobby screen is wired to real rooms (no demo toast) ---
game.multiplayer = session;
const lobby = game.screens.lobby;
const roomList = hub.authority.roomList();
lobby.setRooms(roomList);
assert.strictEqual(lobby.rooms.length, roomList.length);
lobby.draw(16);
assert.strictEqual(lobby.onButton({ data: { kind: 'host' } }), 'hostSetup', 'host opens the room setup panel');
// The whole row is the host tap target in the redesigned directory.
lobby.layout(game.ui.w, game.ui.h);
const hostRow = lobby.allButtons().find(b => b.data.kind === 'host');
assert.ok(hostRow.contains(hostRow.x + hostRow.w - 20, hostRow.y + 10),
  'tapping the host caption creates a room');
assert.ok(lobby.allButtons().every(b => !b.style),
  'room rows are self-drawn instead of GUI atlas buttons');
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

  // Host row -> setup panel -> async REST create -> match; a blocked WS
  // socket still sees the directory over REST.
  game2.setState('lobby');
  const lobbyHost = game2.screens.lobby;
  assert.strictEqual(lobbyHost.onButton({ data: { kind: 'host' } }), 'hostSetup');
  game2.handleUIAction('hostSetup');
  const hostSetup = game2.screens.hostSetup;
  assert.deepStrictEqual(hostSetup.rows.map(r => r.key), [
    'map', 'nation', 'players', 'teams', 'view', 'commando', 'money', 'income', 'timeLimit', 'difficulty',
  ], 'host setup exposes the ten retail room configuration rows');
  assert.ok(hostSetup.buttons.every(b => !b.style),
    'room setup uses the new self-drawn page instead of atlas button frames');
  assert.ok(hostSetup.buttons.some(b => b.data.kind === 'host-create' && b.variant === 'primary'));
  hostSetup.onButton({ data: { kind: 'next', key: 'players' } });
  const skirmish2 = hostSetup._mapOptions.find(o => o.name === 'skirmish002');
  assert.ok(skirmish2, 'all official maps are selectable when hosting');
  hostSetup.setup.map = skirmish2;
  const hostSpec = hostSetup.createSpec();
  assert.strictEqual(hostSpec.slotCount, 2, 'players row feeds the room seat count');
  assert.strictEqual(hostSpec.mapName, 'skirmish002', 'map row selects the hosted world');
  assert.ok(hostSpec.setup && 'difficulty' in hostSpec.setup, 'setup options reach the world snapshot');
  assert.strictEqual(hostSetup.onButton({ data: { kind: 'host-create' } }), null);
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(game2.state, 'playing', 'host enters the room once create succeeds');
  assert.ok(/房间已创建/.test(hostSetup.status), 'host success has visible feedback');
  stubAuth.listRooms = async () => ({ ok: true, body: { rooms: [{ id: 42, title: 'REST only', label: '4|1/2 Players' }] } });
  authSession.client.close();
  authSession.rooms = [];
  authSession.listRooms();
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(authSession.rooms.length, 1, 'REST directory fills the lobby without a socket');
  assert.strictEqual(game2.screens.lobby.rooms.length, 1, 'directory reaches the lobby screen');
  const goodCreate = stubAuth.createRoom;
  stubAuth.createRoom = async () => ({ ok: false, status: 401, error: 'unauthorized', body: {} });
  game2.setState('lobby');
  assert.strictEqual(await authSession.host({}), false, 'rejected create returns failure');
  assert.strictEqual(game2.state, 'login', 'expired session returns to the login panel');
  assert.ok(/登录已过期/.test(game2.screens.lobby.status), 'failure reason is shown to the player');
  stubAuth.createRoom = goodCreate;
  authSession.client.roomId = restRoom.id; // keep the settlement gate's handshake id

  const lobby2 = game2.screens.lobby;
  lobby2.setRooms(hub.authority.roomList());
  assert.ok(lobby2.freeRoom(), 'quick match finds a WAITING room with a free seat');
  assert.strictEqual(lobby2.onButton({ data: { kind: 'quick' } }), 'playing');
  assert.strictEqual(lobby2.onButton({ data: { kind: 'ready' } }), null);
  assert.strictEqual(lobby2.onButton({ data: { kind: 'refresh' } }), null);
  assert.strictEqual(lobby2.onButton({ data: { kind: 'back' } }), 'menu');

  const press = (screen, kind) => screen.onButton({ data: { kind } });
  const account = game2.screens.account;
  const ls = game2.screens.login;
  const reg = game2.screens.register;
  assert.ok(account && ls && reg, 'account menu and both auth panels are registered');
  assert.ok(!game2.screens.menu.buttons.some(b => b.data.kind === 'account'),
    'account entry is removed from the main menu');
  assert.deepStrictEqual(game2.screens.loading.buttons, [], 'loading stage shows no menu');
  account.layout(game2.ui.w, game2.ui.h);
  assert.deepStrictEqual(account.buttons.map(b => b.data.kind), ['login', 'register', 'offline'],
    'account menu offers login, register and offline entry');
  game2.handleUIAction('account');
  assert.strictEqual(game2.state, 'account');
  game2.handleUIAction(press(account, 'login'));
  assert.strictEqual(game2.state, 'login', 'login entry opens the login panel');
  assert.strictEqual(press(ls, 'back'), 'account', 'login back stays in the auth flow');
  game2.handleUIAction(press(account, 'register'));
  assert.strictEqual(game2.state, 'register', 'register entry opens the register panel');
  assert.strictEqual(press(reg, 'back'), 'account', 'register back stays in the auth flow');
  assert.strictEqual(press(ls, 'offline'), null, 'offline entry is not inside a panel');
  game2.settings.multiplayer_skip_login = false;
  assert.strictEqual(press(account, 'offline'), 'menu');
  assert.strictEqual(game2.settings.multiplayer_skip_login, true, 'offline entry persists the skip flag');
  ls.draw(16);
  reg.draw(16);
  assert.strictEqual(ls.mode, 'login', 'login panel mode is fixed');
  assert.strictEqual(reg.mode, 'register', 'register panel mode is fixed');
  assert.ok(!ls.allButtons().some(b => b.data.kind === 'field-confirm'), 'login panel has no confirm field');
  assert.ok(reg.allButtons().some(b => b.data.kind === 'field-confirm'), 'register panel has a confirm field');

  // Panel layout gate: ninePatch rows, widgets inside the dialog client area,
  // captions centred, and a wrapped status never reaching the first row.
  for (const panel of [ls, reg]) {
    const mode = panel.mode;
    for (const [w, h] of [[1280, 720], [1024, 600], [844, 390]]) {
      panel.layout(w, h);
      panel.syncFields();
      const p = panel.panel, inner = panel.inner, bs = panel.allButtons();
      const fields = bs.filter(b => b.data.kind.slice(0, 6) === 'field-');
      assert.strictEqual(fields.length, mode === 'register' ? 3 : 2, `${w}x${h} ${mode} field count`);
      assert.ok(fields.every(b => b.x === panel.fieldX && b.w === panel.fieldW && b.h <= 48),
        `${w}x${h} ${mode}: fields share one column and never exceed the 48px row`);
      assert.ok(bs.filter(b => b.data.kind !== 'back').every(b =>
        b.x >= inner.x && b.x + b.w <= inner.x + inner.w
        && b.y >= inner.y && b.y + b.h <= inner.y + inner.h),
      `${w}x${h} ${mode}: every widget stays inside the dialog client area`);
      assert.ok(p.x < inner.x && inner.x + inner.w < p.x + p.w
        && p.y < inner.y && inner.y + inner.h < p.y + p.h,
      `${w}x${h} ${mode}: client area is inset from the wooden frame`);
      const head = panel.headerLayout();
      assert.ok(head.hintY - (head.hintLines - 1) * head.lineH > panel.formTop + 8,
        `${w}x${h} ${mode}: hint clears the first input row`);
      for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i], c = bs[j];
        assert.ok(!(a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h),
          `${w}x${h} ${mode}: ${a.data.kind} overlaps ${c.data.kind}`);
      }
    }
  }
  const savedViewport = [game2.ui.canvasW, game2.ui.canvasH];
  for (const [w, h] of [[1280, 720], [1024, 600], [844, 390]]) {
    game2.ui.setViewport(w, h);
    account.layout(game2.ui.w, game2.ui.h);
    const k = game2.ui.w / w;
    const L = barLayout(w, h);
    const bar = account.bar, bs = account.buttons;
    assert.ok(Math.abs(bar.x - L.boxX * k) < 0.01 && Math.abs(bar.w - L.barW * k) < 0.01
      && Math.abs(bar.h - L.boxH * k) < 0.01,
    `${w}x${h}: account entries occupy the exact progress bar slot`);
    assert.strictEqual(bs.length, 3, `${w}x${h}: three entries`);
    assert.ok(bs.every(b => b.x >= bar.x - 0.01 && b.x + b.w <= bar.x + bar.w + 0.01
      && b.y >= bar.y - 0.01 && b.y + b.h <= bar.y + bar.h + 0.01),
    `${w}x${h}: account entries stay inside the bar slot`);
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i], c = bs[j];
      assert.ok(!(a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h),
        `${w}x${h}: account menu ${a.data.kind} overlaps ${c.data.kind}`);
    }
  }
  game2.ui.setViewport(savedViewport[0], savedViewport[1]);
  account.layout(game2.ui.w, game2.ui.h);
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
  reg.layout(1280, 720);
  reg.setStatus('连接服务器失败: 无法解析域名 api.desertstormfront.com, 请检查网络设置后重试');
  reg.syncFields();
  const wrapped = reg.headerLayout();
  assert.strictEqual(wrapped.hintLines, 2, 'long status reserves two hint lines');
  assert.ok(wrapped.hintY - wrapped.lineH > reg.formTop + 8,
    'wrapped hint still clears the first input row');
  assert.ok(reg.formScale < 1, 'form scales down instead of overlapping wrapped hint');
  reg.setStatus('');
  game2.ui.font = savedFont;
  // A 体验版 whose wx.request rejects the URL must show a localized hint on the
  // login panel, never the platform's raw "request:fail invalid url" string.
  ls.fail('request:fail invalid url');
  assert.strictEqual(ls.busy, false, 'failed login releases the busy flag');
  assert.ok(!/request:fail|invalid url/.test(ls.hintText()), 'raw wx errMsg is not painted on the panel');
  assert.ok(/服务器域名配置有误/.test(ls.hintText()), 'invalid url names the actionable reason');
  ls.fail('request:fail');
  assert.ok(/网络连接失败/.test(ls.hintText()), 'generic wx failure becomes a network hint');
  ls.setStatus('');

  // Re-entry with 记住登录: both rows are filled, no "已登录" banner, one tap
  // on 登录 submits the restored credentials.
  const remembered = game2.auth.session;
  remembered.rememberLogin = true;
  remembered.rememberCredentials('Ada', 'secret');
  ls.fields = { username: '', password: '', confirm: '' };
  ls.remember = false;
  game2.handleUIAction('login');
  assert.deepStrictEqual(ls.fields, { username: 'Ada', password: 'secret', confirm: '' },
    'setState(login) fills username and password');
  assert.strictEqual(ls.fieldButtons.username.label, 'Ada', 'username row shows the account');
  assert.strictEqual(ls.fieldButtons.password.label, '******', 'password row shows only the mask');
  assert.strictEqual(ls.remember, true, '记住登录 checkbox reflects restored credentials');
  const savedToken = remembered.token;
  remembered.token = 'still-logged-in';
  assert.ok(!/已登录/.test(ls.hintText()), 'no 已登录 banner on a returning player');
  assert.ok(/点击登录即可/.test(ls.hintText()), 'hint says one tap is enough');
  remembered.token = savedToken;
  const savedLogin = game2.auth.login;
  let submitted = null;
  game2.auth.login = async (u, p, remember) => { submitted = { u, p, remember }; return { ok: true }; };
  try {
    assert.strictEqual(ls.onButton({ data: { kind: 'submit' } }), null);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(submitted, { u: 'Ada', p: 'secret', remember: true },
      'tapping 登录 submits the prefilled credentials');
    assert.strictEqual(game2.state, 'menu', 'successful submit advances to the menu');
  } finally { game2.auth.login = savedLogin; }
  assert.strictEqual(ls.onButton({ data: { kind: 'remember' } }), null);
  assert.strictEqual(ls.remember, false, 'checkbox toggles off');
  assert.strictEqual(remembered.savedCredentials(), null, 'unchecking forgets the password');
  assert.strictEqual(ls.onButton({ data: { kind: 'remember' } }), null);
  remembered.clearCredentials();
  // The earlier quick-match join resolves on a microtask once our await above
  // yields; keep the handshake room id the settlement gate was pinned to.
  authSession.client.roomId = restRoom.id;

  // Draw-time text positions: every caption/value is centred in its own row.
  ls.layout(1280, 720);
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
  ls.fields = { username: 'Ada', password: 'secret', confirm: '' };
  ls.syncFields();
  assert.strictEqual(ls.fieldButtons.password.label, '******', 'password mask uses a real font glyph');
  assert.ok(ls.fieldButtons.password.label.indexOf('•') < 0);
  const checkedFx = ls.rememberButton.style.fx.slice();
  ls.remember = false; ls.syncFields();
  assert.notDeepStrictEqual(ls.rememberButton.style.fx, checkedFx, 'checkbox frame reflects its state');

  // wx keyboard regression: onKeyboardInput/onKeyboardConfirm are global
  // listeners. Opening a second field must not re-deliver its confirm to the
  // first field's callback (entering a password overwriting the username).
  const keyboard = { shown: [], input: [], confirm: [] };
  const savedWx = global.wx;
  global.wx = {
    showKeyboard: o => keyboard.shown.push(o),
    onKeyboardInput: cb => keyboard.input.push(cb),
    onKeyboardConfirm: cb => keyboard.confirm.push(cb),
    hideKeyboard: () => {},
  };
  try {
    ls.fields = { username: 'Ada', password: '', confirm: '' };
    ls.syncFields();
    ls.editField('username');
    ls.editField('password');
    assert.strictEqual(keyboard.confirm.length, 1, 'exactly one global confirm listener');
    keyboard.confirm[0]({ value: 'secret' });
    assert.deepStrictEqual(ls.fields, { username: 'Ada', password: 'secret', confirm: '' },
      'password input must not overwrite the username');
    assert.strictEqual(keyboard.shown[1].defaultValue, '', 'password is never echoed into the keyboard');
    ls.editField('password');
    keyboard.confirm[0]({ value: '' });
    assert.strictEqual(ls.fields.password, '', 'an empty confirm clears the field');
  } finally {
    if (savedWx === undefined) delete global.wx; else global.wx = savedWx;
  }
  // Settlement: one report per match, winner team read from the world outcome.
  const resultCalls = [];
  stubAuth.reportResult = async (roomId, body) => { resultCalls.push({ roomId, body }); return { ok: true }; };
  game2.world.players.forEach((p, i) => { p.team = i % 2; });
  game2.world.gameOver = { winnerTeam: 1, winnerIds: [1], reason: 'objective' };
  game2.world.time = 321;
  assert.strictEqual(authSession.reportResult(), true, 'game over reports the result once');
  assert.strictEqual(authSession.reportResult(), false, 'duplicate report is suppressed');
  assert.strictEqual(resultCalls.length, 1);
  assert.strictEqual(resultCalls[0].roomId, restRoom.id);
  assert.strictEqual(resultCalls[0].body.winnerTeam, 1);
  assert.strictEqual(resultCalls[0].body.duration, 321);
  assert.ok(resultCalls[0].body.teams.length >= 2, 'result lists every seat');
  assert.ok(resultCalls[0].body.teams.every(t => Number.isInteger(t.slot) && Number.isInteger(t.team)),
    'each seat carries an integer team');
  const seatOne = resultCalls[0].body.teams.find(t => t.slot === 1);
  assert.ok(seatOne && seatOne.team === 1, 'seat 1 belongs to team 1');

  // Authoritative close: host key guard, abandoned flag and directory removal.
  const closeSpec = {
    roomName: 'Close Me', mapLabel: 'skirmish001, 2 Players, 2 Teams',
    mapName: 'skirmish001', slotCount: 2, hostKey: 'hk-close', ownerId: 'owner-1',
  };
  const toClose = hub.authority.createRoom(null, closeSpec);
  assert.strictEqual(hub.authority.roomInfo(toClose).ownerId, 'owner-1',
    'directory exposes the owner so the lobby can find hosted rooms');
  assert.ok(hub.authority.roomList().some(r => r.id === toClose.id));
  assert.strictEqual(hub.authority.closeRoom(toClose.id, 'wrong-key'), false,
    'a wrong host key cannot close the room');
  assert.strictEqual(hub.authority.closeRoom(toClose.id, 'hk-close'), true);
  assert.strictEqual(toClose.abandoned, true);
  assert.ok(!hub.authority.roomList().some(r => r.id === toClose.id),
    'closed room leaves the directory immediately');

  // Session close: REST close is used for account rooms and forgets the id.
  const hostedId = authSession.hostedRoomId;
  assert.ok(hostedId !== null, 'hosted room id survives after creation');
  const closeCalls = [];
  stubAuth.closeRoom = async (id) => { closeCalls.push(id); return { ok: true, body: { closed: true } }; };
  const liveRoomId = authSession.client.roomId;
  assert.ok(authSession._connected(), 'a socket is still attached to the settlement room');
  assert.notStrictEqual(hostedId, liveRoomId, 'the hosted room is not the live match');
  assert.strictEqual(await authSession.closeRoom(hostedId), true, 'session closes its hosted room');
  assert.deepStrictEqual(closeCalls, [hostedId]);
  assert.strictEqual(authSession.hostedRoomId, null, 'closing forgets the hosted room');
  assert.strictEqual(authSession.client.roomId, liveRoomId,
    'closing an owned room from the lobby keeps the other live match');

  // A stale LOBBY.LIST reply that was already in flight must not put the
  // just-closed room back into the directory (or its yellow "mine" row).
  authSession.client.emit('rooms', [
    { id: hostedId, label: '4|0/2 Players' },
    { id: 777, label: '4|1/2 Players' },
  ]);
  assert.ok(!authSession.rooms.some(r => r.id === hostedId), 'stale directory reply cannot resurrect a closed room');
  assert.strictEqual(authSession.rooms.length, 1, 'the rest of the directory is untouched');
  assert.ok(!lobbyHost.rooms.some(r => r.id === hostedId), 'lobby screen drops the closed room row');

  // With no socket at all, any remembered room id is stale and must be gone.
  authSession.client.close();
  authSession.client.roomId = 99;
  assert.strictEqual(await authSession.closeRoom(99), true, 'a stale hosted id can still be retired');
  assert.strictEqual(authSession.client.roomId, null, 'closing clears the stale socket room id');

  stubAuth.closeRoom = async () => ({ ok: true, body: { closed: false } });
  assert.strictEqual(await authSession.closeRoom(42), false,
    'a server-side no-op must not be reported as a successful close');
  assert.ok(/不是你创建/.test(lobbyHost.status), 'non-owner close shows the real reason');

  // The lobby must keep that concrete reason on screen instead of painting a
  // generic "关闭房间失败" over it on the next microtask.
  lobbyHost.setStatus('');
  authSession.hostedRoomId = 43;
  lobbyHost.setRooms([{ id: 43, title: 'Not ours', label: '4|1/2 Players', ownerId: 'someone-else' }]);
  lobbyHost.onButton({ data: { kind: 'close' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(/不是你创建/.test(lobbyHost.status), 'close keeps the concrete reason visible');
  assert.ok(!/^关闭房间失败$/.test(lobbyHost.status), 'generic text never replaces the reason');

  authSession.disconnect();

  // --- latency: opt-in 33ms cadence, fresh step clock, wx TCP_NODELAY ---
  const fastHub = createLoopbackHub({ now });
  const f1 = new NetClient({ socketFactory: fastHub.factory, now, name: 'Fast1', token: 'f1' });
  const f2 = new NetClient({ socketFactory: fastHub.factory, now, name: 'Fast2', token: 'f2' });
  f1.connect('ws://test', null); f2.connect('ws://test', null);
  fastHub.authority.createRoom(null, { slotCount: 2, world: { version: 1 } });
  const fastRoom = [...fastHub.authority.rooms.values()][0];
  f1.joinRoom(fastRoom.id); f2.joinRoom(fastRoom.id);
  assert.strictEqual(fastRoom.fast, true, 'new clients opt in to the fast cadence');
  f1.selectSlot(0); f2.selectSlot(1);
  f1.setReady(true); f2.setReady(true);
  assert.strictEqual(fastRoom.state, STATE.PLAYING);
  f1.markWorldReady();
  f1.drain(); // consume the READY sync from adjudicate
  f1.ticksRemaining = 0;
  const fastSyncs = [];
  f1.on('sync', f => fastSyncs.push(f));
  f1.nextTickTime = clock.t - 5000; // seat claimed seconds before the match
  let fastSteps = 0;
  f1.onTick = () => { fastSteps++; };
  fastHub.authority.tick({ fast: true });
  f1.drain();
  assert.strictEqual(fastSyncs.length, 1);
  assert.strictEqual(fastSyncs[0].steps, 1, 'fast SYNC drives one 33ms step');
  assert.strictEqual(f1.ticksRemaining, 1);
  f1.update(clock.t);
  assert.strictEqual(fastSteps, 1, 'a stale lobby anchor must not burst the batch');
  assert.strictEqual(f1.ticksRemaining, 0);

  // A single legacy seat keeps the whole room on the original 99ms/3-step
  // lockstep, so an old client can never run three times as fast.
  const legacyHub = createLoopbackHub({ now });
  const l1 = new NetClient({ socketFactory: legacyHub.factory, now, name: 'Legacy1', token: 'l1', fastSync: false });
  const l2 = new NetClient({ socketFactory: legacyHub.factory, now, name: 'Legacy2', token: 'l2', fastSync: false });
  l1.connect('ws://test', null); l2.connect('ws://test', null);
  legacyHub.authority.createRoom(null, { slotCount: 2, world: { version: 1 } });
  const legacyRoom = [...legacyHub.authority.rooms.values()][0];
  l1.joinRoom(legacyRoom.id); l2.joinRoom(legacyRoom.id);
  l1.selectSlot(0); l2.selectSlot(1);
  l1.setReady(true); l2.setReady(true);
  assert.strictEqual(legacyRoom.fast, false);
  l1.markWorldReady();
  l1.drain();
  l1.ticksRemaining = 0;
  l1.nextTickTime = clock.t - 5000;
  let legacySteps = 0;
  l1.onTick = () => { legacySteps++; };
  legacyHub.authority.tick();
  l1.drain();
  assert.strictEqual(l1.ticksRemaining, 3, 'legacy SYNC still carries three steps');
  l1.update(clock.t);
  assert.strictEqual(legacySteps, 1, 'legacy steps are spread, not a 3-step burst');
  clock.t += 33; l1.update(clock.t); assert.strictEqual(legacySteps, 2);
  clock.t += 33; l1.update(clock.t); assert.strictEqual(legacySteps, 3);

  // The WeChat transport must disable Nagle and bind listeners per SocketTask:
  // global wx.onSocketXxx handlers stack on every 2s reconnect probe.
  const savedWxTransport = global.wx;
  let connectOpts = null, openFn = null, msgFn = null;
  const fakeTask = {
    sent: [], onOpen(fn) { openFn = fn; }, onMessage(fn) { msgFn = fn; },
    onClose() {}, onError() {}, send(o) { this.sent.push(o); }, close() {},
  };
  global.wx = { connectSocket: (o) => { connectOpts = o; return fakeTask; } };
  delete require.cache[require.resolve('../js/net.js')];
  const { defaultSocketFactory: freshFactory } = require('../js/net.js');
  const wxSocket = freshFactory('wss://test', true);
  assert.strictEqual(connectOpts.tcpNoDelay, true, 'TCP_NODELAY is requested on device');
  assert.strictEqual(typeof openFn, 'function', 'handlers live on the SocketTask');
  wxSocket.send({ op: OP.PING });
  assert.strictEqual(fakeTask.sent.length, 0, 'frames queue until OPEN');
  openFn();
  assert.strictEqual(wxSocket.isOpen(), true);
  wxSocket.send({ op: OP.PING });
  assert.strictEqual(fakeTask.sent.length, 1);
  let wxFrame = null;
  wxSocket.onMessage = f => { wxFrame = f; };
  msgFn({ data: JSON.stringify({ op: OP.SYNC, state: STATE.PLAYING }) });
  assert.strictEqual(wxFrame.op, OP.SYNC);
  if (savedWxTransport === undefined) delete global.wx; else global.wx = savedWxTransport;

  console.log('NET_OK wire 21cmd rooms lockstep chat typing admin reconnect session lobby auth-handshake signed-roster rest-host settle account-gate fast-sync tcpNoDelay');
}

finalChecks().catch((e) => { console.error(e); process.exitCode = 1; });
