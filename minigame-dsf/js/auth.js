// AuthClient / AuthSession equivalent for the mini game. The desktop port uses
// osf_session.json + HTTP against src/routes/auth.js (see
// src/com/desertstormfront/net/auth/AuthClient.java and AuthSession.java); here
// the same eight session fields live in platformStorage and the requests go
// through wx.request (browser fetch / injected function for headless tests).
//
// Contract kept verbatim: POST /api/auth/login|register|refresh|logout|presence,
// GET /api/auth/verify|profile, GET /api/cloud-room/session-token,
// GET /api/server/status, POST/GET /api/cloud-room[/join|/leave], Bearer JWT,
// x-device-id, and "HTTP 2xx && code != -1" as the success criterion.
const { platformStorage } = require('./save.js');

const SESSION_KEY = 'auth.session';
const DEVICE_KEY = 'auth.device';
// LoginLauncher.cs / LoginGate.writeSession(): do not rename these fields.
const SESSION_FIELDS = [
  'username', 'playerId', 'token', 'refreshToken', 'gameToken',
  'deviceId', 'rememberLogin', 'savedAt',
];
const DEFAULT_BASE_URL = 'http://localhost:8090';
const AUTH_CONNECT_TIMEOUT_MS = 6000;
const PROBE_TIMEOUT_MS = 2000;

function newDeviceId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `wx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

class AuthSession {
  constructor(storage) {
    this.storage = storage || platformStorage();
    this.playerName = '';
    for (const key of SESSION_FIELDS) this[key] = key === 'rememberLogin' ? false : (key === 'savedAt' ? 0 : '');
    this.load();
  }

  load() {
    let data = null;
    try { data = JSON.parse(this.storage.getItem(SESSION_KEY) || 'null'); }
    catch (e) { data = null; }
    if (!data || typeof data !== 'object') return this;
    for (const key of SESSION_FIELDS) {
      const v = data[key];
      if (key === 'rememberLogin') this[key] = v === true;
      else if (key === 'savedAt') this[key] = Number(v) || 0;
      else this[key] = typeof v === 'string' ? v : '';
    }
    this.playerName = typeof data.playerName === 'string' ? data.playerName : '';
    return this;
  }

  save() {
    this.savedAt = Date.now();
    const out = { playerName: this.playerName };
    for (const key of SESSION_FIELDS) out[key] = this[key];
    try { this.storage.setItem(SESSION_KEY, JSON.stringify(out)); } catch (e) { /* quota */ }
    return this;
  }

  clear() {
    for (const key of SESSION_FIELDS) this[key] = key === 'rememberLogin' ? false : (key === 'savedAt' ? 0 : '');
    this.playerName = '';
    // PlayerLoginLauncher keeps an empty session file so a stale token can
    // never be read back as a valid login.
    return this.save();
  }

  isLoggedIn() { return !!this.token; }

  ensureDeviceId() {
    if (!this.deviceId) {
      let stored = null;
      try { stored = this.storage.getItem(DEVICE_KEY); } catch (e) { /* ignore */ }
      this.deviceId = stored || newDeviceId();
      try { this.storage.setItem(DEVICE_KEY, this.deviceId); } catch (e) { /* quota */ }
    }
    return this.deviceId;
  }

  setFromLogin(body, username, rememberLogin) {
    const b = body || {};
    this.username = username || String(b.username || '');
    this.token = String(b.token || '');
    this.refreshToken = String(b.refreshToken || '');
    const player = b.player || {};
    this.playerId = String(player.id || b.playerId || '');
    this.playerName = String(player.name || player.username || this.username);
    if (rememberLogin !== undefined) this.rememberLogin = !!rememberLogin;
    return this.save();
  }

  applyRefresh(body) {
    const b = body || {};
    if (b.token) this.token = String(b.token);
    if (b.refreshToken) this.refreshToken = String(b.refreshToken);
    if (b.player && b.player.id) {
      this.playerId = String(b.player.id);
      this.playerName = String(b.player.name || b.player.username || this.playerName);
    }
    return this.save();
  }

  setGameToken(token, playerName) {
    this.gameToken = String(token || '');
    if (playerName) this.playerName = String(playerName);
    return this.save();
  }

  snapshot() {
    const out = { playerName: this.playerName };
    for (const key of SESSION_FIELDS) out[key] = this[key];
    return out;
  }
}

function baseWsUrl(baseUrl) {
  return String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
    .replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');
}

function defaultRequest(options) {
  const o = options || {};
  return new Promise((resolve) => {
    const done = (status, body) => resolve({ status, body: body || {} });
    // The host is captured when AuthClient is constructed: boot probes run on
    // a promise chain that may outlive a test's wx stub (or a wx-less H5 tab).
    if (o.wxHost) {
      if (typeof wx !== 'undefined' && wx.request) {
        wx.request({
          url: o.url, method: o.method, header: o.headers,
          data: o.data, timeout: o.timeout,
          success: (res) => done(res.statusCode, res.data),
          fail: (err) => done(0, { code: -1, error: (err && err.errMsg) || 'network error' }),
        });
      } else {
        // A wx host without wx.request (headless wx boot stubs): do not fall
        // through to Node fetch, which would leave a keep-alive handle behind.
        done(0, { code: -1, error: 'wx.request unavailable' });
      }
      return;
    }
    // Browser H5 preview only; Node's global fetch is not a game transport
    // and would leave a keep-alive handle in headless gates.
    if (typeof fetch === 'function'
      && (typeof window !== 'undefined' || typeof document !== 'undefined')) {
      fetch(o.url, {
        method: o.method, headers: o.headers,
        body: o.data === undefined ? undefined : JSON.stringify(o.data),
      }).then(async (res) => {
        const status = res.status;
        let body = {};
        try { body = await res.json(); } catch (e) { /* non-JSON reply */ }
        done(status, body);
      }).catch((e) => done(0, { code: -1, error: String(e && e.message || e) }));
      return;
    }
    done(0, { code: -1, error: 'no HTTP transport available' });
  });
}

class AuthClient {
  constructor(session, options) {
    const o = options || {};
    this.session = session || new AuthSession(o.storage);
    this.settings = o.settings || {};
    this.baseUrl = String(o.baseUrl || this.settings.multiplayer_backend_url || DEFAULT_BASE_URL)
      .trim().replace(/\/+$/, '');
    this.wxHost = o.wxHost === undefined ? (typeof wx !== 'undefined') : !!o.wxHost;
    this.requestFn = o.requestFn || defaultRequest;
    this.now = o.now || (() => Date.now());
  }

  wsUrl() { return baseWsUrl(this.baseUrl); }

  headers(authenticated) {
    const h = { 'Content-Type': 'application/json' };
    const device = this.session.ensureDeviceId();
    if (device) h['x-device-id'] = device;
    if (authenticated !== false && this.session.token) h.Authorization = `Bearer ${this.session.token}`;
    return h;
  }

  // AuthClient.Result: HTTP 2xx AND code != -1. Auth routes require code:0
  // (a missing code is a failure); cloud-room routes only look at the status
  // line, exactly like the Java client's dual success criterion.
  async request(method, path, data, options) {
    const o = options || {};
    const timeout = o.timeout || (path === '/api/server/status' ? PROBE_TIMEOUT_MS : AUTH_CONNECT_TIMEOUT_MS);
    let r;
    try {
      r = await this.requestFn({
        url: this.baseUrl + path, method, wxHost: this.wxHost,
        headers: this.headers(o.authenticated), data, timeout,
      });
    } catch (e) {
      return { ok: false, error: String(e && e.message || e), body: {}, status: 0 };
    }
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    const isAuthRoute = path.indexOf('/api/auth/') === 0 || path === '/api/cloud-room/session-token';
    const statusOk = r.status >= 200 && r.status < 300;
    const codeOk = body.code !== -1 && (!isAuthRoute || body.code === 0);
    const ok = statusOk && codeOk;
    return { ok, status: r.status, body,
      error: ok ? '' : String(body.error || `HTTP ${r.status}`) };
  }

  async serverStatus() { return this.request('GET', '/api/server/status', undefined, { authenticated: false }); }

  async register(fields) {
    const f = fields || {};
    const username = String(f.username || '').trim();
    const password = String(f.password || '');
    if (username.length < 2 || username.length > 32) return { ok: false, error: '用户名长度需为 2-32', body: {} };
    if (password.length < 6 || password.length > 64) return { ok: false, error: '密码长度需为 6-64', body: {} };
    if (f.confirmPassword !== undefined && String(f.confirmPassword) !== password) {
      return { ok: false, error: '两次密码不一致', body: {} };
    }
    return this.request('POST', '/api/auth/register', {
      username, password, confirmPassword: f.confirmPassword === undefined ? password : String(f.confirmPassword),
      ...(f.email ? { email: f.email } : {}), ...(f.phone ? { phone: f.phone } : {}),
      deviceId: this.session.ensureDeviceId(),
    }, { authenticated: false });
  }

  async login(username, password, rememberLogin) {
    const u = String(username || '').trim();
    const p = String(password || '');
    if (!u || !p) return { ok: false, error: '请输入用户名和密码', body: {} };
    const r = await this.request('POST', '/api/auth/login', {
      username: u, password: p, deviceId: this.session.ensureDeviceId(),
    }, { authenticated: false });
    if (!r.ok) return r;
    if (!r.body.token) return { ...r, ok: false, error: '登录响应缺少 token 字段' };
    this.session.setFromLogin(r.body, u, rememberLogin === undefined ? this.session.rememberLogin : rememberLogin);
    await this.fetchSessionToken();
    return r;
  }

  async refresh() {
    if (!this.session.refreshToken) return { ok: false, error: 'no refresh token', body: {} };
    const r = await this.request('POST', '/api/auth/refresh',
      { refreshToken: this.session.refreshToken }, { authenticated: false });
    if (!r.ok) return r;
    this.session.applyRefresh(r.body);
    return r;
  }

  async logout() {
    const r = await this.request('POST', '/api/auth/logout', { refreshToken: this.session.refreshToken });
    this.session.clear();
    return r;
  }

  verify() { return this.request('GET', '/api/auth/verify'); }
  profile() { return this.request('GET', '/api/auth/profile'); }
  presence(sourceId) { return this.request('POST', '/api/auth/presence', { sourceId: sourceId || '' }); }

  async fetchSessionToken(roomId) {
    const path = roomId === undefined ? '/api/cloud-room/session-token'
      : `/api/cloud-room/session-token?roomId=${encodeURIComponent(roomId)}`;
    const r = await this.request('GET', path);
    if (r.ok && r.body.gameToken) this.session.setGameToken(r.body.gameToken, r.body.playerName);
    return r;
  }

  // LoginGate auto-login: verify -> refresh -> profile -> fresh game token -> save.
  async ensureSession() {
    if (this.session.token) {
      const v = await this.verify();
      if (v.ok) {
        await this.profile();
        await this.fetchSessionToken();
        return true;
      }
    }
    if (!this.session.refreshToken) return false;
    const r = await this.refresh();
    if (!r.ok) return false;
    await this.profile();
    await this.fetchSessionToken();
    return true;
  }

  // LoginScreen.needsLogin(): configured control plane + no session + no skip.
  needsLogin() {
    return !this.settings.multiplayer_skip_login && !!this.baseUrl
      && !this.session.isLoggedIn();
  }

  identity() {
    return { name: this.session.playerName || this.session.username || 'Player',
      token: this.session.gameToken || '' };
  }

  createRoom(spec) { return this.request('POST', '/api/cloud-room', spec || {}); }
  joinRoom(roomId, password) {
    return this.request('POST', '/api/cloud-room/join',
      { roomId, ...(password ? { password } : {}) });
  }
  listRooms() { return this.request('GET', '/api/cloud-room'); }
  leaveRoom(roomId) { return this.request('POST', '/api/cloud-room/leave', { roomId }); }
}

module.exports = {
  AuthSession, AuthClient, baseWsUrl, defaultRequest,
  SESSION_KEY, DEVICE_KEY, SESSION_FIELDS, DEFAULT_BASE_URL,
};
