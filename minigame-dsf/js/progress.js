// Port of session/impl/CampaignGameMode.java progress + PlayerStatistics ratings.
// Storage is injected so the same logic runs in WeChat mini game, H5 and node tests.
const { MISSIONS, DIFFICULTIES, CAMPAIGN_STORY, CAMPAIGN_COMPLETE_TEXT } = require('./content.js');

const PROGRESS_KEY = 'campaign.data';
const SAVE_KEY = 'campaign.world';
// UserConfig.getStatistics() lives outside campaign.data in the retail build:
// campaign reset clears progress but never erases the career statistics.
const STATS_KEY = 'campaign.statistics';
const FORMAT_VERSION = 2;

function emptyStats() {
  return {
    destroyedUnits: 0, lostUnits: 0,
    damageInflicted: 0, damageReceived: 0,
    basesCaptured: 0, basesLost: 0,
  };
}

function unitsRating(st) {
  if (!st || st.lostUnits === 0) return 3;
  return Math.min(3, Math.floor(st.destroyedUnits * 3 / (st.lostUnits * 2)));
}
function damageRating(st) {
  if (!st || st.damageReceived === 0) return 3;
  return Math.min(3, Math.floor(st.damageInflicted * 3 / (st.damageReceived * 2)));
}
// PlayerStatistics.getBasesRating(): 3 when no base was lost, else a 0..3 ratio.
function basesRating(st) {
  if (!st || st.basesLost === 0) return 3;
  return Math.min(3, Math.floor(st.basesCaptured * 3 / (st.basesLost * 2)));
}

function memoryStorage() {
  const data = Object.create(null);
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}
function platformStorage() {
  if (typeof wx !== 'undefined' && wx.getStorageSync) {
    return {
      getItem: (k) => { try { const v = wx.getStorageSync(k); return v === '' || v == null ? null : v; } catch (e) { return null; } },
      setItem: (k, v) => { try { wx.setStorageSync(k, v); } catch (e) { /* quota */ } },
      removeItem: (k) => { try { wx.removeStorageSync(k); } catch (e) { /* ignore */ } },
    };
  }
  if (typeof localStorage !== 'undefined') return localStorage;
  return memoryStorage();
}

class CampaignProgress {
  constructor(storage) {
    this.storage = storage || platformStorage();
    this.load();
    this.statistics = this.loadCareerStats();
  }

  defaults() {
    return {
      started: false,
      difficulty: 1, // Difficulty.Normal
      currentMission: 1,
      attemptCount: 0,
      score: 0,
      bestScore: 0,
      selectedMission: 1,
    };
  }

  load() {
    const d = this.defaults();
    try {
      const raw = this.storage.getItem(PROGRESS_KEY);
      const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (p && typeof p === 'object') {
        const v = Number(p.version);
        d.started = !!p.started;
        d.difficulty = clampInt(p.difficulty, 0, DIFFICULTIES.length - 1, 1);
        d.currentMission = clampInt(p.currentMission, 1, MISSIONS.length + 1, 1);
        d.attemptCount = clampInt(p.attemptCount, 0, 1e9, 0);
        d.score = clampInt(p.score, 0, 1e9, 0);
        d.bestScore = clampInt(p.bestScore, 0, 1e9, 0);
        // v1 saves had no selectedMission field.
        d.selectedMission = v >= 2 ? clampInt(p.selectedMission, 1, d.currentMission, d.currentMission) : d.currentMission;
      }
    } catch (e) {
      // Corrupt save -> Java falls back to the default progress.
    }
    Object.assign(this, d);
    return this;
  }

  save() {
    const p = { version: FORMAT_VERSION };
    for (const k of Object.keys(this.defaults())) p[k] = this[k];
    try { this.storage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch (e) { /* quota */ }
  }

  // UserConfig.getStatistics(): career totals accumulated by GameScreen after
  // every mission, whether it was won or lost.
  loadCareerStats() {
    const d = emptyStats();
    try {
      const raw = this.storage.getItem(STATS_KEY);
      const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (s && typeof s === 'object') {
        for (const k of Object.keys(d)) d[k] = clampInt(s[k], 0, 1e9, 0);
      }
    } catch (e) {
      // A corrupt statistics blob is replaced by an empty career.
    }
    return d;
  }

  saveCareerStats(stats) {
    this.statistics = stats;
    try { this.storage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (e) { /* quota */ }
  }

  getCareerStats() { return { ...this.statistics }; }

  addMissionStats(stats) {
    const out = { ...this.statistics };
    for (const k of Object.keys(out)) {
      out[k] = clampInt(out[k] + (Number(stats && stats[k]) || 0), 0, 1e9, out[k]);
    }
    this.saveCareerStats(out);
    return { ...out };
  }

  hasSavedWorld() { return this.storage.getItem(SAVE_KEY) !== null; }

  startCampaign(difficulty) {
    this.started = true;
    this.difficulty = clampInt(difficulty, 0, DIFFICULTIES.length - 1, 1);
    this.save();
  }

  resetCampaign() {
    // CampaignGameMode.resetCampaign() does not touch bestScore.
    const best = this.bestScore;
    Object.assign(this, this.defaults());
    this.bestScore = best;
    this.save();
    try { this.storage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  }

  getMissionCount() { return MISSIONS.length; }
  getTotalMissions() { return MISSIONS.length; }
  isStarted() { return this.started; }
  isComplete() { return this.currentMission > this.getMissionCount(); }
  getMissionNumber() { return this.currentMission; }
  getSelectedMission() { return this.selectedMission; }
  getScore() { return this.score; }
  getHighScore() { return this.bestScore; }
  getDifficulty() { return this.difficulty; }

  getMissionDescription(i) {
    const m = MISSIONS[i - 1];
    return m ? m.description : null;
  }

  getCampaignStory() { return String(CAMPAIGN_STORY).split('{0}').join(String(this.score)); }
  getCampaignCompleteText() { return String(CAMPAIGN_COMPLETE_TEXT).split('{0}').join(String(this.score)); }

  missionState(i) {
    if (i < this.currentMission) return 'completed';
    if (i === this.currentMission) return 'current';
    return 'locked';
  }

  // selectMission(i): returns the map name to load, or null when locked/invalid.
  selectMission(i) {
    if (i < 1 || i > this.currentMission || i > this.getMissionCount()) return null;
    this.selectedMission = i;
    if (this.selectedMission === this.currentMission) this.attemptCount++;
    this.save();
    const m = MISSIONS[i - 1];
    return m ? m.map : null;
  }

  // getVictoryMessage(stats): returns awarded points (0 when replaying an old mission).
  victory(stats) {
    let points = 0;
    if (this.selectedMission === this.currentMission) {
      points = Math.round((this.difficulty + 1) * 500 / Math.sqrt(this.attemptCount))
        + unitsRating(stats) * 50 + damageRating(stats) * 25;
      this.score += points;
      if (this.score > this.bestScore) this.bestScore = this.score;
      this.currentMission++;
      this.attemptCount = 0;
      this.save();
    }
    this.selectedMission = this.currentMission;
    try { this.storage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
    return points;
  }

  defeat() {
    this.selectedMission = this.currentMission;
    try { this.storage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  }
}

function clampInt(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.floor(n)));
}

// SkirmishGameMode's separate counter file: version, gamesPlayed, wins.
const SKIRMISH_KEY = 'skirmish.counters';
class SkirmishProgress {
  constructor(storage) {
    this.storage = storage || platformStorage();
    this.load();
  }

  load() {
    this.gamesPlayed = 0;
    this.wins = 0;
    try {
      const raw = this.storage.getItem(SKIRMISH_KEY);
      const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (p && typeof p === 'object') {
        this.gamesPlayed = clampInt(p.gamesPlayed, 0, 1e9, 0);
        this.wins = clampInt(p.wins, 0, 1e9, 0);
      }
    } catch (e) {
      // Corrupt counters fall back to zero, like the Java DataReader catch.
    }
    return this;
  }

  save() {
    try {
      this.storage.setItem(SKIRMISH_KEY, JSON.stringify({ version: 1, gamesPlayed: this.gamesPlayed, wins: this.wins }));
    } catch (e) { /* quota */ }
  }

  getGamesPlayed() { return this.gamesPlayed; }
  getWins() { return this.wins; }
  recordStart() { this.gamesPlayed++; this.save(); }
  recordVictory() { this.wins++; this.save(); }
}

module.exports = {
  CampaignProgress, unitsRating, damageRating, basesRating, memoryStorage,
  PROGRESS_KEY, SAVE_KEY, STATS_KEY, SKIRMISH_KEY, emptyStats, SkirmishProgress,
};
