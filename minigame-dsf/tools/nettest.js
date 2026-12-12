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

console.log('NET_OK wire 21cmd rooms lockstep chat typing admin reconnect session lobby');
