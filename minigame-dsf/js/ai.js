// Simple AI controller (port of the intent/behavior AI, reduced to an
// expansion + attack loop suitable for a playable vertical slice).
const { ID, UNIT_TYPES } = require('./data.js');

// The retail AI planners are difficulty-dependent; this compact controller
// expresses the same ordering (Extreme acts most often, Casual least).
const DECISION_INTERVAL = { Casual: 3, Normal: 2, Hard: 1.5, Extreme: 1 };

class AIController {
  constructor(world, playerId) {
    this.world = world;
    this.playerId = playerId;
    const player = world.player(playerId);
    this.difficulty = (player && player.aiDifficulty) || world.difficulty || 'Normal';
    this.interval = DECISION_INTERVAL[this.difficulty] || DECISION_INTERVAL.Normal;
    this.nextDecision = 0;
  }

  update() {
    const w = this.world;
    if (w.gameOver) return;
    const pl = w.player(this.playerId);
    if (!pl || !pl.alive) return;
    if (w.time < pl.delay) return; // AI activation delay from nation data
    if (w.time < this.nextDecision) return;
    this.nextDecision = w.time + this.interval;

    const mine = w.units.filter(u => u.owner === this.playerId && u.count === 0 && u.hostedIn === null && !w.isDestroyed(u));
    const combat = mine.filter(u => {
      const t = UNIT_TYPES[u.typeId];
      return t.speed > 0 && t.rangeTiles > 0;
    });
    const enemies = w.units.filter(u => u.owner !== this.playerId && u.owner >= 0 && !w.isDestroyed(u));

    // Auto-defense / attack: send combat units toward nearest enemy or enemy building.
    for (const u of combat) {
      if (u.guarding) {
        const gt = w.unitById(typeof u.guardUnit === 'number' ? u.guardUnit : -1);
        if (gt && !w.isDestroyed(gt)) continue;
      }
      let target = null, bd = Infinity;
      for (const e of enemies) {
        const d = (e.x - u.x) ** 2 + (e.y - u.y) ** 2;
        if (d < bd) { bd = d; target = e; }
      }
      if (target) {
        w.moveUnitTo(u.id, target.x, target.y);
        u.guardUnit = target.id;
      }
    }

    // Production: keep queueing units from any base we own.
    const bases = mine.filter(u => {
      const t = UNIT_TYPES[u.typeId];
      return t.speed === 0 && t.producedBy.length > 0;
    });
    for (const b of bases) {
      // Produced units stay docked in the building panel until they get an
      // order. Deploy the finished ones so the AI's slots never fill up and
      // its production queue keeps moving.
      const ready = b.subUnits.map(sid => w.unitById(sid))
        .find(s => s && s.count === 0 && s.hostedIn === b.id);
      if (ready) {
        let target = null, bd = Infinity;
        for (const e of enemies) {
          const d = (e.x - b.x) ** 2 + (e.y - b.y) ** 2;
          if (d < bd) { bd = d; target = e; }
        }
        w.moveUnitTo(ready.id, target ? target.x : b.x + 3, target ? target.y : b.y + 3);
      }
      const hasQueue = b.subUnits.some(sid => {
        const s = w.unitById(sid);
        return s && s.count > 0;
      });
      if (hasQueue) continue;
      const t = UNIT_TYPES[b.typeId];
      // prefer battle tanks, then infantry, then whatever is affordable
      const choices = [ID.BATTLE_TANK, ID.INFANTRY, ID.HUMVEE, ID.ARTILLERY].filter(id => t.producedBy.indexOf(id) >= 0);
      for (const cid of choices) {
        if (pl.resources >= UNIT_TYPES[cid].cost) {
          w.buildUnit(b.id, cid);
          break;
        }
      }
    }
  }
}

module.exports = { AIController };
