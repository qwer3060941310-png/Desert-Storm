// Game modes ported from com.desertstormfront.game.mode.* (Retail 2012).
// The mode owns victory/defeat evaluation; World only asks isGameOver/getPlayers.
const { ID, UNIT_TYPES } = require('./data.js');
const messages = require('./i18n.js');

const WORD_SEPARATOR = ''; // Messages.getWordSeparator() is "" for the zh bundle.

function formatTime(seconds) {
  const total = Math.abs(Math.floor(seconds));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return ss < 10 ? `${mm}:0${ss}` : `${mm}:${ss}`;
}

function msg(key, params) {
  let text = messages[key] || '';
  (params || []).forEach((value, index) => {
    text = text.split(`{${index}}`).join(String(value));
  });
  return text;
}

function playerName(player) {
  return messages[player.nation] || player.nation || '';
}

function sameSide(a, b) {
  return a === b || (a && b && a.team != null && a.team === b.team);
}

function parseGoal(parsed) {
  const spec = parsed.goalSpec || (typeof parsed.goal === 'string' ? parsed.goal : 'SUPREMACY');
  const type = spec.split('(')[0].trim().toUpperCase() || 'SUPREMACY';
  const inner = spec.match(/\(([^)]*)\)/);
  const args = inner ? inner[1].split(',').map(s => s.trim()) : [];
  return { type, args };
}

function producerOf(typeId) {
  for (const unitType of UNIT_TYPES) {
    if (unitType.producedBy.indexOf(typeId) >= 0) return unitType.id;
  }
  return -1;
}

function parseIdList(text) {
  return String(text || '').split('+').map(s => parseInt(s.trim(), 10)).filter(n => Number.isFinite(n) && n >= 0);
}

function parseTile(text) {
  const parts = String(text || '').trim().split(':');
  const x = parseInt(parts[0], 10);
  const y = parseInt(parts[1], 10);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  // WorldSerializer maps "x:y" to the tile center (x + 0.5, y + 0.5).
  return { x: x + 0.5, y: y + 0.5 };
}

class GameMode {
  constructor(type) {
    this.type = type;
    this.world = null;
    this.timeLimit = 0;
  }

  setWorld(world) {
    this.world = world;
    this.onAttach();
  }

  onAttach() {}

  hasTimeLimit() { return this.timeLimit > 0; }
  isGameOver() {
    if (this.hasTimeLimit() && this.world.time >= this.timeLimit) return true;
    if (this.world.activeSideCount() <= 1) return true;
    return this.isObjectiveComplete();
  }

  isObjectiveComplete() { return false; }
  getPlayers() { return this.world.players.filter(p => p.alive); }
  getName() { return this.type; }
  getObjectiveText() { return ''; }
  getObjective(player) {
    let text = this.getObjectiveText(player);
    if (this.hasTimeLimit()) {
      text += WORD_SEPARATOR + msg('TimeLimitETC', [formatTime(this.timeLimit)]);
    }
    return text;
  }

  gameOverReason() {
    if (this.hasTimeLimit() && this.world.time >= this.timeLimit) return 'timeLimit';
    if (this.world.activeSideCount() <= 1) return 'activeSides';
    return 'objective';
  }
}

class AnnihilationMode extends GameMode {
  constructor(threshold) {
    super('annihilation');
    this.healthThreshold = threshold;
  }

  static create(threshold) { return new AnnihilationMode(threshold === undefined ? 2000 : threshold); }

  healthOf(player) {
    let total = 0;
    for (const unit of this.world.units) {
      if (unit.owner !== player.id || this.world.isDestroyed(unit)) continue;
      total += UNIT_TYPES[unit.typeId].cost;
    }
    return total;
  }

  isObjectiveComplete() {
    let qualified = 0;
    for (const player of this.world.players) {
      if (!player.alive) continue;
      if (this.healthOf(player) >= this.healthThreshold) qualified++;
    }
    return qualified <= 1;
  }

  getPlayers() {
    return this.world.players.filter(p => p.alive && this.healthOf(p) >= this.healthThreshold);
  }

  getName() { return msg('Annihilation'); }
  getObjectiveText() { return msg('AnnihilationGoalETC'); }
}

class SupremacyMode extends GameMode {
  constructor(ratio) {
    super('supremacy');
    this.structureRatio = ratio;
  }

  static create(ratio) { return new SupremacyMode(ratio === undefined ? 0.7 : ratio); }

  isImmobile(unit) { return UNIT_TYPES[unit.typeId].speed === 0; }

  structureCount(player) {
    let count = 0;
    for (const unit of this.world.units) {
      if (unit.owner === player.id && this.isImmobile(unit)) count++;
    }
    return count;
  }

  getRequiredStructures() {
    let total = 0;
    for (const unit of this.world.units) if (this.isImmobile(unit)) total++;
    return Math.round(total * this.structureRatio);
  }

  isObjectiveComplete() {
    const required = this.getRequiredStructures();
    return this.world.players.some(p => this.structureCount(p) >= required);
  }

  getPlayers() {
    const required = this.getRequiredStructures();
    const winners = this.world.players.filter(p => this.structureCount(p) >= required);
    return winners.length ? winners : this.world.players.filter(p => p.alive);
  }

  getName() { return msg('Supremacy'); }
  getObjectiveText() { return msg('SupremacyGoalETC', [this.getRequiredStructures()]); }
}

class CaptureTheFlagMode extends GameMode {
  constructor(holdSeconds, flagPosition) {
    super('captureFlag');
    this.holdSeconds = holdSeconds;
    this.flagPosition = flagPosition;
    this.flag = null;
    this.holdStartTime = 0;
  }

  static create(holdSeconds, flagPosition) {
    return new CaptureTheFlagMode(holdSeconds === undefined ? 600 : holdSeconds, flagPosition || null);
  }

  onAttach() {
    if (!this.flagPosition) return;
    const tx = Math.floor(this.flagPosition.x);
    const ty = Math.floor(this.flagPosition.y);
    this.flag = this.world.units.find(u => Math.floor(u.x) === tx && Math.floor(u.y) === ty) || null;
  }

  onFlagCaptured(unit) {
    if (!this.flag || unit !== this.flag || unit.owner < 0) return false;
    this.holdStartTime = this.world.time;
    return true;
  }

  isObjectiveComplete() {
    if (!this.flag || this.flag.owner < 0) return false;
    return this.world.time - this.holdStartTime >= this.holdSeconds;
  }

  getPlayers() {
    if (this.flag && this.flag.owner >= 0) {
      const owner = this.world.player(this.flag.owner);
      if (owner) return this.world.players.filter(p => sameSide(owner, p));
    }
    return this.world.players.filter(p => p.alive);
  }

  getName() { return msg('CaptureTheFlag'); }
  getObjectiveText() { return msg('CaptureTheFlagGoalETC', [Math.floor(this.holdSeconds)]); }
}

class EscortMode extends GameMode {
  constructor(escortIds, truckLimit, targetPosition) {
    super('escort');
    this.escortIds = escortIds;
    this.truckLimit = truckLimit;
    this.targetPosition = targetPosition;
  }

  static create(escortIds, truckLimit, targetPosition) {
    return new EscortMode(escortIds || [], truckLimit === undefined ? 0 : truckLimit, targetPosition || null);
  }

  onAttach() {
    this.escortPlayers = this.escortIds.map(id => this.world.player(id)).filter(Boolean);
  }

  truckStats() {
    let trucks = 0;
    let arrived = 0;
    if (!this.targetPosition) return { trucks, arrived };
    for (const unit of this.world.units) {
      if (!UNIT_TYPES[unit.typeId].truck) continue;
      trucks++;
      const dx = unit.x - this.targetPosition.x;
      const dy = unit.y - this.targetPosition.y;
      if (dx * dx + dy * dy < 3.61) arrived++;
    }
    return { trucks, arrived };
  }

  isObjectiveComplete() {
    const { trucks, arrived } = this.truckStats();
    return trucks < this.truckLimit || arrived >= this.truckLimit;
  }

  getPlayers() {
    const { trucks, arrived } = this.truckStats();
    const escort = this.escortPlayers || [];
    if (trucks < this.truckLimit) {
      return this.world.players.filter(p => escort.indexOf(p) < 0);
    }
    if (arrived >= this.truckLimit) {
      return escort.slice();
    }
    if (this.world.activeSideCount() === 1) {
      return this.world.players.filter(p => p.alive);
    }
    return this.world.players.filter(p => p.alive && escort.indexOf(p) < 0);
  }

  isEscortPlayer(player) { return (this.escortPlayers || []).indexOf(player) >= 0; }

  getName() { return msg('Escort'); }
  getObjectiveText(player) {
    return this.isEscortPlayer(player)
      ? msg('EscortGoalTeamTruckETC', [this.truckLimit])
      : msg('EscortGoalTeamEnemyETC', [this.truckLimit]);
  }
}

class SurvivalMode extends GameMode {
  constructor(survivorIds, baseStationCount) {
    super('survival');
    this.survivorIds = survivorIds;
    this.baseStationCount = baseStationCount;
    this.timeLimit = 1800;
  }

  static create(survivorIds, baseStationCount) {
    return new SurvivalMode(survivorIds || [], baseStationCount === undefined ? 1 : baseStationCount);
  }

  onAttach() {
    this.survivors = this.survivorIds.map(id => this.world.player(id)).filter(Boolean);
  }

  isSurvivor(player) { return (this.survivors || []).indexOf(player) >= 0; }

  baseStationCountOf(player) {
    const producer = producerOf(ID.HUMVEE);
    let count = 0;
    for (const unit of this.world.units) {
      if (unit.typeId === producer && unit.owner === player.id) count++;
    }
    return count;
  }

  survivingBaseStations() {
    let total = 0;
    for (const player of this.survivors || []) total += this.baseStationCountOf(player);
    return total;
  }

  isObjectiveComplete() { return this.survivingBaseStations() < this.baseStationCount; }

  getPlayers() {
    if (this.survivingBaseStations() < this.baseStationCount) {
      return this.world.players.filter(p => !this.isSurvivor(p) && p.alive);
    }
    return (this.survivors || []).filter(p => p.alive);
  }

  getName() { return msg('Survival'); }
  getObjectiveText(player) {
    if (this.isSurvivor(player)) {
      if (this.baseStationCount === 0) return msg('SurvivalGoalETC');
      if (this.baseStationCount === 1) return msg('SurvivalGoalExtra1ETC');
      return msg('SurvivalGoalExtraXETC', [this.baseStationCount]);
    }
    const names = (this.survivors || []).map(playerName);
    const extra = this.baseStationCount > 0;
    const suffix = extra ? 'Extra' : '';
    const limit = extra ? this.baseStationCount - 1 : undefined;
    switch (names.length) {
      case 1: return msg(`SurvivalGoalAttacker1${suffix}ETC`, names.concat(limit === undefined ? [] : [limit]));
      case 2: return msg(`SurvivalGoalAttacker2${suffix}ETC`, names.concat(limit === undefined ? [] : [limit]));
      case 3: return msg(`SurvivalGoalAttacker3${suffix}ETC`, names.concat(limit === undefined ? [] : [limit]));
      case 4: return msg(`SurvivalGoalAttacker4${suffix}ETC`, names.concat(limit === undefined ? [] : [limit]));
      default: return `ERROR: Invalid number of survivors: ${names.length}`;
    }
  }
}

function createGameMode(parsed) {
  const { type, args } = parseGoal(parsed);
  let mode;
  switch (type) {
    case 'ANNIHILATION':
      mode = AnnihilationMode.create(args.length ? parseInt(args[0], 10) : undefined);
      break;
    case 'CAPTURE_FLAG':
      mode = CaptureTheFlagMode.create(
        args.length ? parseInt(args[0], 10) : undefined,
        parseTile(args[1])
      );
      break;
    case 'SURVIVAL':
      mode = SurvivalMode.create(parseIdList(args[0]), args.length > 1 ? parseInt(args[1], 10) : undefined);
      break;
    case 'ESCORT':
      mode = EscortMode.create(parseIdList(args[0]), args.length > 1 ? parseInt(args[1], 10) : undefined, parseTile(args[2]));
      break;
    case 'SUPREMACY':
    default:
      mode = SupremacyMode.create(args.length ? parseInt(args[0], 10) / 100 : undefined);
      break;
  }
  if (parsed.timeLimit > 0) mode.timeLimit = parsed.timeLimit;
  return mode;
}

module.exports = {
  GameMode, AnnihilationMode, SupremacyMode, CaptureTheFlagMode, EscortMode, SurvivalMode,
  createGameMode, parseGoal, formatTime, sameSide,
};
