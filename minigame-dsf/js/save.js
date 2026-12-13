// Port of session/SaveGameStore + io/WorldSerializer (state-equivalent, not
// byte-level): a compact JSON snapshot of everything WorldSerializer persists
// that affects resumed gameplay.
const { MAPS } = require('./maps.js');
const { World } = require('./world.js');

const SAVE_KEY = 'session.world';
const VERSION = 1;
// GameConfig configures one SaveGameStore per session mode.
const SESSION_KINDS = ['campaign', 'skirmish', 'tutorial', 'default'];
const keyFor = (kind) => `${SAVE_KEY}.${SESSION_KINDS.indexOf(kind) >= 0 ? kind : 'default'}`;

function platformStorage() {
  if (typeof wx !== 'undefined' && wx.getStorageSync) {
    return {
      getItem: (k) => { try { const v = wx.getStorageSync(k); return v === '' || v == null ? null : v; } catch (e) { return null; } },
      setItem: (k, v) => { try { wx.setStorageSync(k, v); } catch (e) { /* quota */ } },
      removeItem: (k) => { try { wx.removeStorageSync(k); } catch (e) { /* ignore */ } },
    };
  }
  if (typeof localStorage !== 'undefined') return localStorage;
  const data = Object.create(null);
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

class SaveStore {
  constructor(storage) { this.storage = storage || platformStorage(); }

  hasSavedWorld(kind) {
    if (kind !== undefined) return this.storage.getItem(keyFor(kind)) !== null;
    return this.slots().length > 0;
  }
  deleteSavedWorld(kind) {
    const keys = kind !== undefined ? [keyFor(kind)] : SESSION_KINDS.map(keyFor);
    for (const k of keys) { try { this.storage.removeItem(k); } catch (e) { /* ignore */ } }
  }

  info(kind) {
    const first = this.slots()[0];
    const s = this.read(kind === undefined ? (first ? first.session : 'default') : kind);
    if (!s) return null;
    return { name: s.mapName, time: s.time, session: s.session, turn: s.turn };
  }

  slots() {
    const out = [];
    for (const k of SESSION_KINDS) {
      const s = this.read(k);
      if (s) out.push({ key: keyFor(k), name: s.mapName, time: s.time, session: s.session, turn: s.turn });
    }
    return out;
  }

  read(kind) {
    try {
      const raw = this.storage.getItem(keyFor(kind));
      if (raw == null) return null;
      const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return s && s.version === VERSION && (MAPS[s.mapName] || s.mapModule) ? s : null;
    } catch (e) { return null; }
  }

  // WorldSerializer-equivalent snapshot; also used as the multiplayer LOAD payload.
  snapshot(world, mapName, session) {
    return {
      version: VERSION,
      mapName,
      // Generated skirmish maps live only in memory; persist their text so a
      // saved game can be resumed after the mini game is restarted.
      mapModule: String(mapName).startsWith('random-') ? MAPS[mapName] : null,
      session: session || null,
      time: world.time, tick: world.tick, turn: world.turn,
      nextId: world.nextId,
      difficulty: world.difficulty || null,
      setupOptions: world.setupOptions || null,
      mode: { type: world.mode ? world.mode.type : null },
      players: world.players.map(p => ({
        id: p.id, nation: p.nation, team: p.team, resources: p.resources,
        income: p.income, alive: p.alive, fog: p.fog, explore: p.explore, delay: p.delay,
        controller: p.controller || null, aiDifficulty: p.aiDifficulty || null,
        fogExplored: Array.from(p.fogOfWar.explored),
        fogVisible: Array.from(p.fogOfWar.visible),
        stats: { ...p.stats },
      })),
      units: world.units.map(u => ({ ...u })),
    };
  }

  saveWorld(world, mapName, session) {
    const s = this.snapshot(world, mapName, session);
    try { this.storage.setItem(keyFor(session), JSON.stringify(s)); return true; } catch (e) { return false; }
  }

  inflate(s) {
    if (!s || s.version !== VERSION || (!MAPS[s.mapName] && !s.mapModule)) return null;
    return this.inflateUnchecked(s);
  }

  inflateUnchecked(s) {
    if (!MAPS[s.mapName] && s.mapModule) MAPS[s.mapName] = s.mapModule;
    const world = new World(MAPS[s.mapName]);
    world.time = s.time || 0;
    world.tick = s.tick || 0;
    world.turn = s.turn || 0;
    world.nextId = s.nextId || world.nextId;
    world.difficulty = s.difficulty || null;
    world.setupOptions = s.setupOptions || null;
    world.units = (s.units || []).map(u => ({ ...u }));
    for (const ps of s.players || []) {
      const p = world.player(ps.id);
      if (!p) continue;
      for (const k of ['nation', 'team', 'resources', 'income', 'alive', 'fog', 'explore', 'delay', 'controller', 'aiDifficulty']) {
        if (ps[k] !== undefined) p[k] = ps[k];
      }
      p.stats = { ...p.stats, ...(ps.stats || {}) };
      if (ps.fogExplored && ps.fogExplored.length === p.fogOfWar.explored.length) p.fogOfWar.explored.set(ps.fogExplored);
      if (ps.fogVisible && ps.fogVisible.length === p.fogOfWar.visible.length) p.fogOfWar.visible.set(ps.fogVisible);
    }
    return { world, mapName: s.mapName, session: s.session };
  }

  loadWorld(kind) {
    const first = this.slots()[0];
    const s = this.read(kind === undefined ? (first ? first.session : 'default') : kind);
    return s ? this.inflateUnchecked(s) : null;
  }
}

module.exports = { SaveStore, SAVE_KEY, SESSION_KINDS, keyFor, platformStorage };
