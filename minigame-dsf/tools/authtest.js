// Account/session gate: the /api/auth/* contract, JWT + refresh + online
// session table, GameToken shape (GameToken.java), AuthSession persistence and
// the cloud-room REST control plane. Default mode is headless (injected
// requestFn + memoryStorage); --e2e talks to a running tools/net-server.js.
const assert = require('assert');
const os = require('os');
const path = require('path');
const {
  createAuthService, verifyGameToken, verifyJwt, signJwt, sha256Hex, constants,
} = require('./auth-server.js');
const { AuthSession, AuthClient, SESSION_FIELDS, DEFAULT_BASE_URL } = require('../js/auth.js');
const { memoryStorage } = require('../js/progress.js');
const { NetAuthority, OP, STATE, WIRE } = require('../js/net.js');

const E2E = process.argv.indexOf('--e2e') >= 0;
const BASE = process.env.DSF_AUTH_BASE || DEFAULT_BASE_URL;
const stamp = Date.now().toString(36);
const userA = `ada_${stamp}`;
const userB = `bob_${stamp}`;
const PASSWORD = 'stormfront2024';

// ---- headless transport: route the AuthClient into the control plane ----
const authority = new NetAuthority({ now: () => Date.now() });
const service = createAuthService({
  storePath: path.join(os.tmpdir(), `dsf-authtest-${stamp}.json`),
  authSecret: 'authtest-secret', gameSecret: constants.DEFAULT_GAME_SECRET,
  requireToken: true, host: 'localhost', port: 8090,
});
service.setAuthority(authority);

function stubRequest(options) {
  const o = options || {};
  const [pathname, query] = String(o.url).replace(/^https?:\/\/[^/]+/, '').split('?');
  const body = { ...(o.data || {}) };
  for (const [k, v] of new URLSearchParams(query || '')) if (body[k] === undefined) body[k] = v;
  const r = service.handle(o.method, pathname, body, o.headers || {});
  return Promise.resolve({ status: r.status, body: r.body });
}

function httpRequest(options) {
  const o = options || {};
  return new Promise((resolve) => {
    const payload = o.data === undefined ? '' : JSON.stringify(o.data);
    const req = require('http').request(o.url, {
      method: o.method,
      headers: { ...(o.headers || {}), ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}) },
      timeout: o.timeout || 6000,
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let body = {};
        try { body = JSON.parse(raw); } catch (e) { /* non-JSON */ }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', () => resolve({ status: 0, body: { code: -1, error: 'network error' } }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: { code: -1, error: 'timeout' } }); });
    if (payload) req.write(payload);
    req.end();
  });
}

const requestFn = E2E ? httpRequest : stubRequest;
const store = memoryStorage();
const session = new AuthSession(store);
const auth = new AuthClient(session, {
  requestFn, baseUrl: BASE, settings: { multiplayer_backend_url: BASE, multiplayer_skip_login: false },
});

async function main() {
  // Session fields are byte-for-byte the ones LoginLauncher.cs reads.
  assert.deepStrictEqual(SESSION_FIELDS, [
    'username', 'playerId', 'token', 'refreshToken', 'gameToken',
    'deviceId', 'rememberLogin', 'savedAt',
  ]);
  assert.strictEqual(auth.wsUrl(), E2E ? 'ws://localhost:8090' : 'ws://localhost:8090');
  assert.strictEqual(auth.needsLogin(), true, 'login gate opens when there is no session');
  assert.ok(auth.session.ensureDeviceId(), 'deviceId is generated');
  assert.strictEqual(auth.session.ensureDeviceId(), store.getItem('auth.device'), 'deviceId persists');
  assert.strictEqual(auth.session.snapshot().username, '');

  // Validation is local, before any request leaves the client.
  assert.strictEqual((await auth.login('', '')).ok, false);
  assert.strictEqual((await auth.register({ username: 'x', password: 'short' })).ok, false);
  assert.strictEqual((await auth.register({ username: userA, password: PASSWORD, confirmPassword: 'nope' })).ok, false);

  // register -> 201 without token, then login (LoginGate.doRegister).
  const reg = await auth.register({ username: userA, password: PASSWORD, confirmPassword: PASSWORD });
  assert.strictEqual(reg.ok, true, `register: ${reg.error}`);
  assert.strictEqual(reg.status, 201);
  assert.ok(!reg.body.token, 'register does not return a token');
  assert.strictEqual(reg.body.player.username, userA);
  assert.strictEqual((await auth.register({ username: userA, password: PASSWORD })).ok, false, 'duplicate username');

  const wrong = await auth.login(userA, 'wrong-password');
  assert.strictEqual(wrong.ok, false, 'wrong password');
  assert.strictEqual(auth.session.isLoggedIn(), false);

  const login = await auth.login(userA, PASSWORD, true);
  assert.strictEqual(login.ok, true, `login: ${login.error}`);
  assert.ok(auth.session.token && auth.session.refreshToken, 'JWT + refresh token stored');
  assert.strictEqual(auth.session.username, userA);
  assert.strictEqual(auth.session.rememberLogin, true);
  assert.ok(auth.session.playerId, 'playerId resolved');
  assert.ok(auth.session.gameToken, 'game token fetched after login');
  assert.strictEqual(auth.needsLogin(), false, 'login gate is skipped with a session');
  assert.strictEqual(JSON.parse(store.getItem('auth.session')).username, userA, 'session persisted');

  // Bearer + online session table (playerAuth).
  assert.strictEqual((await auth.verify()).ok, true);
  const profile = await auth.profile();
  assert.strictEqual(profile.body.player.username, userA);
  assert.ok(profile.body.player.stats && Number.isFinite(profile.body.player.stats.eloRating));
  assert.strictEqual((await auth.presence('lobby')).ok, true);
  const st = await auth.serverStatus();
  assert.strictEqual(st.ok, true);

  // JWT signature + exp, and gameToken = base64url(payload).hex(HMAC).
  if (!E2E) {
    const jwt = verifyJwt(auth.session.token, 'authtest-secret', Math.floor(Date.now() / 1000));
    assert.ok(jwt && jwt.username === userA, 'JWT is signed and readable');
    assert.ok(jwt.exp > Math.floor(Date.now() / 1000));
    const forged = signJwt({ username: userA, exp: Math.floor(Date.now() / 1000) + 9999 }, 'other-secret');
    assert.strictEqual(verifyJwt(forged, 'authtest-secret', Math.floor(Date.now() / 1000)), null);
  }
  const gt = verifyGameToken(auth.session.gameToken, { gameSecret: constants.DEFAULT_GAME_SECRET });
  assert.strictEqual(gt.ok, true, 'gameToken signature');
  assert.deepStrictEqual(Object.keys(gt.payload).sort(),
    ['exp', 'matchId', 'nonce', 'playerId', 'slot', 'team'],
    'GameToken.java payload fields');
  assert.strictEqual(service.authenticate('garbage', null).ok, false, 'invalid session token rejected');

  // Dual success criterion: 2xx with code:-1 and 2xx without code are failures.
  const spy = new AuthClient(new AuthSession(memoryStorage()), {
    requestFn: async () => ({ status: 200, body: { code: -1, error: 'business error' } }),
    baseUrl: BASE,
  });
  assert.strictEqual((await spy.login('a', 'b')).ok, false, 'code:-1 is a failure');
  const spy2 = new AuthClient(new AuthSession(memoryStorage()), {
    requestFn: async () => ({ status: 200, body: { token: 'x' } }), baseUrl: BASE,
  });
  assert.strictEqual((await spy2.login('a', 'b')).ok, false, 'missing code on auth route is a failure');
  const roomOk = await spy2.listRooms();
  assert.strictEqual(roomOk.ok, true, 'cloud-room route only looks at the status line');

  // refresh rotates the token; ensureSession = verify -> profile -> gameToken.
  const oldToken = auth.session.token;
  assert.strictEqual((await auth.ensureSession()), true);
  assert.strictEqual(auth.session.token, oldToken, 'valid JWT needs no refresh');
  const refreshed = await auth.refresh();
  assert.strictEqual(refreshed.ok, true, `refresh: ${refreshed.error}`);
  assert.notStrictEqual(auth.session.token, oldToken, 'refresh rotates JWT');

  // Cloud room REST: create (Bearer) -> list -> second account joins -> leave.
  const regB = await auth.register.call(auth, { username: userB, password: PASSWORD });
  assert.strictEqual(regB.ok, true, `register B: ${regB.error}`);
  const storeB = memoryStorage();
  const authB = new AuthClient(new AuthSession(storeB), { requestFn, baseUrl: BASE });
  assert.strictEqual((await authB.login(userB, PASSWORD)).ok, true);

  const roomSpec = {
    roomName: `Room ${stamp}`, mapLabel: 'skirmish001, 2 Players, 2 Teams',
    mapName: 'skirmish001', slotCount: 2, teamCount: 2, password: 'pw',
    world: { version: 1 },
  };
  const created = await auth.createRoom(roomSpec);
  assert.strictEqual(created.ok, true, `createRoom: ${created.error}`);
  assert.ok(created.body.roomId && created.body.joinToken, 'roomId + joinToken');
  assert.strictEqual(created.body.host, 'localhost');
  assert.strictEqual(created.body.slotCount, 2, 'room shape carries the slot count');
  if (E2E) assert.strictEqual(created.body.host, 'localhost');
  else {
    const room = authority.rooms.get(created.body.roomId);
    assert.ok(room, 'REST create goes through NetAuthority.createRoom');
    assert.strictEqual(room.secret, 'pw');
    assert.ok(room.hostKey && room.ownerId, 'host key/owner recorded');
    assert.strictEqual(room.state, STATE.WAITING);
  }
  const listed = await auth.listRooms();
  assert.ok(listed.body.rooms.some(r => r.id === created.body.roomId), 'room appears in directory');
  assert.ok(listed.body.rooms[0].label.startsWith('4|'), '4| version label');
  assert.strictEqual(listed.body.rooms[0].locked, true, 'directory marks the lock');
  assert.ok(!('secret' in listed.body.rooms[0]) && !('password' in listed.body.rooms[0]),
    'directory never exposes the password itself');

  const badJoin = await authB.joinRoom(created.body.roomId, 'wrong');
  assert.strictEqual(badJoin.ok, false, 'wrong room password');
  const joined = await authB.joinRoom(created.body.roomId, 'pw');
  assert.strictEqual(joined.ok, true, `joinRoom: ${joined.error}`);
  assert.strictEqual(service.verifyGameToken(joined.body.joinToken, created.body.roomId).ok, true,
    'join token is bound to the matchId');
  if (!E2E) {
    const room = authority.rooms.get(created.body.roomId);
    assert.strictEqual(service.authenticate(joined.body.joinToken, room).ok, true);
    assert.strictEqual(service.authenticate(auth.session.gameToken, room).ok, false,
      'lobby token cannot enter a match (wrong matchId)');
    assert.strictEqual(room.roster.size, 0, 'REST does not admit players; WS JOIN does');
  }

  // Room authority protocol facts that the control plane relies on.
  assert.strictEqual(OP.JOIN, 1); assert.strictEqual(OP.LOAD, 2); assert.strictEqual(OP.SYNC, 8);
  assert.strictEqual(WIRE.TICK_MS, 99); assert.strictEqual(WIRE.RECONNECT_GRACE_MS, 120000);

  // logout invalidates the online session (JWT sha256 removed from sessions).
  const token = auth.session.token;
  assert.strictEqual((await auth.logout()).ok, true);
  assert.strictEqual(auth.session.isLoggedIn(), false);
  assert.strictEqual(auth.session.token, '');
  assert.strictEqual(store.getItem('auth.session') && JSON.parse(store.getItem('auth.session')).token, '',
    'empty session file, never a stale token');
  if (E2E) {
    const replay = await httpRequest({ url: `${BASE}/api/auth/verify`, method: 'GET',
      headers: { Authorization: `Bearer ${token}` } });
    assert.ok(replay.body.code === -1 || replay.status === 401, 'old Bearer is dead');
  } else {
    assert.ok(!service.store.sessions[sha256Hex(token)], 'session table entry removed');
  }

  // Corrupt session file is treated as signed out, never a crash.
  const broken = memoryStorage();
  broken.setItem('auth.session', '{not json');
  assert.strictEqual(new AuthSession(broken).isLoggedIn(), false);
  const restored = new AuthSession(store);
  assert.strictEqual(restored.savedAt > 0, true, 'savedAt round trip');
  restored.clear();
  assert.strictEqual(restored.token, '');

  console.log(`AUTH_OK register login jwt refresh session gameToken cloudRoom logout${E2E ? ' e2e' : ''}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
