// Local control-plane equivalent of the original online backend's
// src/routes/auth.js + src/services/auth-service.js + src/routes/cloud-room.js
// and src/utils/token.js. Paths, request fields, response shapes and the
// "HTTP 2xx && code != -1" success criterion are kept at the original values
// (see src/com/desertstormfront/net/auth/AuthClient.java and
// client-mod/src/com/osf/cloud/CloudMatchClient.java).
//
// Dev-only: users/refresh/online sessions live in a temp JSON file, the JWT
// secret comes from DSF_AUTH_SECRET (or is generated at boot). No TLS, no
// production key management - see README for the wss/legal-domain switch.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TOKEN_TTL_SEC = 24 * 3600;
const REFRESH_TTL_SEC = 30 * 24 * 3600;
const GAME_TOKEN_TTL_SEC = 3600;
const DEFAULT_GAME_SECRET = 'osf_game_token_secret_2024'; // src/utils/token.js default
const DEFAULT_STORE = process.env.DSF_AUTH_STORE
  || path.join(os.tmpdir(), 'dsf-minigame-auth.json');

function b64url(value) {
  return Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(value) {
  return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}
function constantEquals(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function hmac(secret, text) { return crypto.createHmac('sha256', secret).update(text).digest(); }
function sha256Hex(text) { return crypto.createHash('sha256').update(text).digest('hex'); }
function newId() { return crypto.randomBytes(16).toString('hex'); }

function signJwt(payload, secret) {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(hmac(secret, `${head}.${body}`));
  return `${head}.${body}.${sig}`;
}

function verifyJwt(token, secret, nowSec) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  if (!constantEquals(b64url(hmac(secret, `${parts[0]}.${parts[1]}`)), parts[2])) return null;
  try {
    const payload = JSON.parse(unb64url(parts[1]));
    if (!payload || !Number.isFinite(payload.exp) || payload.exp <= nowSec) return null;
    return payload;
  } catch (e) { return null; }
}

// GameToken.java: base64url(JSON payload) + "." + hex(HMAC-SHA256(secret, payloadStr))
function issueGameToken(playerId, matchId, options) {
  const o = options || {};
  const nowSec = Math.floor((o.now ? o.now() : Date.now()) / 1000);
  const payload = {
    matchId: String(matchId == null ? 'lobby' : matchId),
    playerId: String(playerId),
    team: o.team === undefined ? -1 : o.team,
    slot: o.slot === undefined ? -1 : o.slot,
    exp: nowSec + GAME_TOKEN_TTL_SEC,
    nonce: newId(),
  };
  const payloadStr = b64url(JSON.stringify(payload));
  return `${payloadStr}.${hmac(o.gameSecret || DEFAULT_GAME_SECRET, payloadStr).toString('hex')}`;
}

function verifyGameToken(token, options) {
  const o = options || {};
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid session token' };
  const secret = o.gameSecret || DEFAULT_GAME_SECRET;
  if (!constantEquals(hmac(secret, parts[0]).toString('hex'), parts[1])) {
    return { ok: false, reason: 'invalid session token' };
  }
  let payload;
  try { payload = JSON.parse(unb64url(parts[0])); }
  catch (e) { return { ok: false, reason: 'invalid session token' }; }
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'invalid session token' };
  const nowSec = Math.floor((o.now ? o.now() : Date.now()) / 1000);
  if (payload.exp <= nowSec) return { ok: false, reason: 'session token expired' };
  if (o.matchId !== undefined && String(payload.matchId) !== String(o.matchId)) {
    return { ok: false, reason: 'wrong matchId' };
  }
  if (!payload.playerId) return { ok: false, reason: 'invalid session token' };
  return { ok: true, payload };
}

function emptyStore() { return { users: {}, refresh: {}, sessions: {}, rooms: {} }; }

function loadStore(storePath) {
  try {
    const data = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (data && typeof data === 'object') {
      return { ...emptyStore(), ...data,
        users: data.users || {}, refresh: data.refresh || {},
        sessions: data.sessions || {}, rooms: data.rooms || {} };
    }
  } catch (e) { /* no file or corrupt: start empty */ }
  return emptyStore();
}

function saveStore(storePath, store) {
  try {
    const tmp = `${storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, storePath);
    return true;
  } catch (e) { return false; }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

function passwordMatches(user, password) {
  try {
    const a = Buffer.from(hashPassword(password, user.salt), 'hex');
    const b = Buffer.from(user.hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
}

function publicPlayer(user) {
  return {
    id: user.id, name: user.name || user.username, username: user.username,
    role: user.role || 'player',
    stats: {
      totalGames: user.stats.totalGames, wins: user.stats.wins,
      losses: user.stats.losses, eloRating: user.stats.eloRating,
    },
  };
}

function createAuthService(options) {
  const o = options || {};
  const now = o.now || (() => Date.now());
  const storePath = o.storePath || DEFAULT_STORE;
  const authSecret = o.authSecret || process.env.DSF_AUTH_SECRET || crypto.randomBytes(32).toString('hex');
  const gameSecret = o.gameSecret || process.env.DSF_GAME_TOKEN_SECRET || DEFAULT_GAME_SECRET;
  let authority = o.authority || null;
  const host = o.host || 'localhost';
  const port = o.port || 8090;
  const store = loadStore(storePath);

  const persist = () => saveStore(storePath, store);
  const nowSec = () => Math.floor(now() / 1000);
  const ok = (extra) => ({ status: 200, body: { code: 0, ...(extra || {}) } });
  const fail = (status, error) => ({ status: status || 400, body: { code: -1, error } });

  function userOf(token) {
    const payload = verifyJwt(token, authSecret, nowSec());
    if (!payload || !store.sessions[sha256Hex(token)]) return null;
    const user = store.users[payload.username];
    if (!user || store.sessions[sha256Hex(token)].exp <= nowSec()) return null;
    return { payload, user };
  }

  function bearer(headers) {
    const h = headers || {};
    const raw = h.authorization || h.Authorization || '';
    return /^Bearer\s+/i.test(raw) ? raw.replace(/^Bearer\s+/i, '').trim() : '';
  }

  function issueTokens(user) {
    const t = nowSec();
    // jti makes each issue unique even when both happen in the same second
    // (otherwise refresh would "rotate" to a byte-identical JWT).
    const token = signJwt({ username: user.username, playerId: user.id,
      exp: t + TOKEN_TTL_SEC, iat: t, jti: newId() }, authSecret);
    const refreshToken = newId() + newId();
    store.sessions[sha256Hex(token)] = { username: user.username, playerId: user.id, exp: t + TOKEN_TTL_SEC };
    store.refresh[refreshToken] = { username: user.username, exp: t + REFRESH_TTL_SEC };
    prune();
    persist();
    return { code: 0, success: true, message: 'ok', token, refreshToken, expiresIn: TOKEN_TTL_SEC, player: publicPlayer(user) };
  }

  function prune() {
    const t = nowSec();
    for (const key of Object.keys(store.sessions)) if (!store.sessions[key] || store.sessions[key].exp <= t) delete store.sessions[key];
    for (const key of Object.keys(store.refresh)) if (!store.refresh[key] || store.refresh[key].exp <= t) delete store.refresh[key];
  }

  // ---- game token / roster authentication (injected into NetAuthority) ----
  function gameTokenFor(playerId, matchId, extra) {
    return issueGameToken(playerId, matchId, { now, gameSecret, ...(extra || {}) });
  }
  function authenticate(token, room) {
    // Roster mode "open": no control plane attached (headless gate, offline demo).
    if (!o.requireToken) return { ok: true, payload: { playerId: token || '', matchId: room && room.id } };
    const r = verifyGameToken(token, { now, gameSecret, matchId: room ? room.id : undefined });
    if (!r.ok) return r;
    const entry = store.sessions[sha256Hex(token)];
    return { ok: true, payload: { ...r.payload, name: r.payload.playerId } };
  }

  // ---- cloud room REST (directory + create/join, mirrors BackendClient) ----
  function roomSpec(body) {
    const b = body || {};
    return {
      roomName: String(b.roomName || `Game: ${b.playerName || 'Player'}`),
      mapLabel: String(b.mapLabel || b.mapName || 'skirmish001'),
      mapName: String(b.mapName || 'skirmish001'),
      slotCount: Math.max(2, Math.min(8, Number(b.slotCount) || 2)),
      teamCount: Math.max(1, Math.min(8, Number(b.teamCount) || 2)),
      password: String(b.password || ''),
      world: b.world === undefined ? null : b.world,
      host, port,
    };
  }

  function cloudCreate(body, headers) {
    if (!authority) return fail(503, 'room authority unavailable');
    const auth = userOf(bearer(headers));
    if (!auth) return fail(401, 'invalid session token');
    const spec = roomSpec(body);
    const room = authority.createRoom(null, {
      ...spec, secret: spec.password, hostKey: sha256Hex(auth.user.id + ':' + newId()),
      ownerId: auth.user.id, ownerName: auth.user.name || auth.user.username,
      host, port,
    });
    if (!room) return fail(500, 'could not create room');
    const joinToken = gameTokenFor(auth.user.id, room.id);
    room.joinToken = joinToken;
    store.rooms[String(room.id)] = { roomId: room.id, ownerId: auth.user.id, createdAt: now() };
    persist();
    return ok({
      roomId: room.id, matchId: room.id, lobbyId: room.id,
      host, port, slotCount: room.slotCount, joinToken,
      playerId: auth.user.id, playerName: auth.user.name || auth.user.username,
    });
  }

  function cloudJoin(body, headers) {
    if (!authority) return fail(503, 'room authority unavailable');
    const auth = userOf(bearer(headers));
    if (!auth) return fail(401, 'invalid session token');
    const b = body || {};
    const id = Number(b.roomId === undefined ? b.lobbyId : b.roomId);
    const room = authority.rooms.get(id);
    if (!room) return fail(404, 'room not found');
    if (room.abandoned || room.state !== 0) return fail(409, 'room is not waiting');
    if (room.secret && String(b.password || '') !== room.secret) return fail(403, 'wrong room password');
    const online = [...room.players.values()].filter(p => p.online !== false);
    if (online.length >= room.slotCount) return fail(409, 'room is full');
    const joinToken = gameTokenFor(auth.user.id, room.id);
    return ok({
      roomId: room.id, matchId: room.id, lobbyId: room.id,
      host, port, slotCount: room.slotCount, joinToken,
      playerId: auth.user.id, playerName: auth.user.name || auth.user.username,
    });
  }

  function cloudList() {
    return ok({ rooms: authority ? authority.roomList() : [] });
  }

  function cloudLeave(body, headers) {
    const auth = userOf(bearer(headers));
    if (!auth) return fail(401, 'invalid session token');
    const id = Number((body || {}).roomId);
    if (authority && authority.rooms.get(id)) {
      const room = authority.rooms.get(id);
      if (room.hostKey && room.ownerId === auth.user.id) {
        room.abandoned = true;
        authority.chat(room, 'Game closed by host.');
      }
    }
    return ok({ roomId: id });
  }

  // ---- route table ----
  function handle(method, pathname, body, headers) {
    const b = body || {};
    const h = headers || {};
    const token = bearer(h);
    const auth = token ? userOf(token) : null;
    const dev = h['x-device-id'] || h['X-Device-Id'] || '';
    const route = `${method.toUpperCase()} ${pathname}`;

    if (route === 'GET /api/server/status') {
      return ok({ ok: true, rooms: authority ? authority.roomList().length : 0, players: authority ? authority.clients.size : 0 });
    }
    if (route === 'POST /api/auth/register') {
      const username = String(b.username || '').trim();
      const password = String(b.password || '');
      if (username.length < 2 || username.length > 32 || /[\u0000-\u001f]/.test(username)) return fail(400, '用户名长度需为 2-32');
      if (password.length < 6 || password.length > 64) return fail(400, '密码长度需为 6-64');
      if (b.confirmPassword !== undefined && String(b.confirmPassword) !== password) return fail(400, '两次密码不一致');
      const key = username.toLowerCase();
      if (store.users[key]) return fail(409, '用户名已存在');
      const salt = newId();
      const user = {
        id: newId(), username, name: String(b.name || username), role: 'player',
        salt, hash: hashPassword(password, salt), deviceId: String(dev || b.deviceId || ''),
        createdAt: now(),
        stats: { totalGames: 0, wins: 0, losses: 0, eloRating: 1000 },
      };
      store.users[key] = user;
      persist();
      // 201 without a token: the original client logs in once more afterwards.
      return { status: 201, body: { code: 0, success: true, message: 'registered', player: publicPlayer(user) } };
    }
    if (route === 'POST /api/auth/login') {
      const username = String(b.username || '').trim();
      const user = store.users[username.toLowerCase()];
      if (!user || !passwordMatches(user, String(b.password || ''))) return fail(401, '用户名或密码错误');
      if (dev) user.deviceId = String(dev);
      const result = issueTokens(user);
      return { status: 200, body: result };
    }
    if (route === 'POST /api/auth/refresh') {
      const entry = store.refresh[String(b.refreshToken || '')];
      if (!entry || entry.exp <= nowSec()) return fail(401, 'refresh token expired');
      const user = store.users[entry.username];
      if (!user) return fail(401, 'unknown account');
      delete store.refresh[String(b.refreshToken)];
      return { status: 200, body: issueTokens(user) };
    }
    if (route === 'POST /api/auth/logout') {
      if (token) delete store.sessions[sha256Hex(token)];
      if (b.refreshToken) delete store.refresh[String(b.refreshToken)];
      persist();
      return ok({ message: 'signed out' });
    }
    if (route === 'POST /api/auth/presence') {
      if (!auth) return fail(401, 'invalid session token');
      return ok({ sourceId: String(b.sourceId || ''), expiresIn: TOKEN_TTL_SEC });
    }
    if (route === 'GET /api/auth/verify') {
      if (!auth) return fail(401, 'invalid session token');
      return ok({ playerId: auth.user.id, username: auth.user.username,
        expiresIn: store.sessions[sha256Hex(token)].exp - nowSec() });
    }
    if (route === 'GET /api/auth/profile') {
      if (!auth) return fail(401, 'invalid session token');
      return ok({ player: publicPlayer(auth.user) });
    }
    if (route === 'GET /api/cloud-room/session-token') {
      if (!auth) return fail(401, 'invalid session token');
      const matchId = String(b.roomId === undefined ? 'lobby' : b.roomId);
      const gameToken = gameTokenFor(auth.user.id, matchId);
      return ok({ gameToken, playerId: auth.user.id,
        playerName: auth.user.name || auth.user.username, expiresIn: GAME_TOKEN_TTL_SEC });
    }
    if (route === 'GET /api/cloud-room' || route === 'GET /api/cloud-room/list') return cloudList();
    if (route === 'POST /api/cloud-room') return cloudCreate(b, h);
    if (route === 'POST /api/cloud-room/join') return cloudJoin(b, h);
    if (route === 'POST /api/cloud-room/leave') return cloudLeave(b, h);
    if (route === 'GET /health' || route === 'GET /') {
      return ok({ ok: true, rooms: authority ? authority.roomList().length : 0 });
    }
    return fail(404, `unknown route ${route}`);
  }

  return {
    handle, store, persist, authenticate, gameTokenFor,
    setAuthority(a) { authority = a; },
    verifyGameToken: (token, matchId) => verifyGameToken(token, { now, gameSecret, matchId }),
    playerAuth: userOf, bearer,
    baseUrl: `http://${host}:${port}`,
    constants: { TOKEN_TTL_SEC, REFRESH_TTL_SEC, GAME_TOKEN_TTL_SEC, DEFAULT_GAME_SECRET },
  };
}

module.exports = {
  createAuthService, issueGameToken, verifyGameToken, signJwt, verifyJwt,
  b64url, sha256Hex, hashPassword, DEFAULT_STORE,
  constants: { TOKEN_TTL_SEC, REFRESH_TTL_SEC, GAME_TOKEN_TTL_SEC, DEFAULT_GAME_SECRET },
};
