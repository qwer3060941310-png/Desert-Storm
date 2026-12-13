// World state + simulation, ported from game/World.java and game/WorldSimulator.java.
// Fixed timestep 1/30s with accumulator; periodic logic uses tick counters.
const {
  UNIT_TYPES, ID, Domain, Layer, Ammo, HEALTH_SCALE, SLOT_LIMIT, PRODUCTION_STEP,
  INCOME_PERIOD, AMMO, MAX_SUB_PROJECTILES, directionFromAngle, damageAgainst, DIRECTIONS,
} = require('./data.js');
const { parseWorld } = require('./parser.js');
const { createGameMode } = require('./modes.js');
const Commander = require('./commander.js');
const { DirectionFieldPathFinder, NEIGHBOR_TABLE, neighborFromDelta } = require('./pathfinder.js');

const TICK_RATE = 30;              // fixed steps per second
const DT = 1 / TICK_RATE;
const ORD = 10000, DIAG = 14142;   // movement cost units (Java)
const ARRIVE_D2 = 0.7056;          // 0.84^2 arrival radius
const HIT_EPS = 0.12;              // WorldSimulator projectile hit threshold
const EFFECT_TIME = 1.5;           // hit effect duration
const ROTATION_MASK = 31;          // (unit.id & 31) == (turn & 31) firing rotation
const FACING_ARC = Math.PI / 4;    // requiresFacingTarget opening arc
const GUARD_BRAKE = 0.5;           // stop at rangeInTiles - 0.5 tiles

// WorldSimulator.java:64/RALLY_SPREADS: {radius, angle} offsets around a
// building's move target, handed out in rotation so a rally point does not
// stack every produced unit on the same tile.
const RALLY_SPREADS = [
  [0.4, Math.PI / 4], [0.4, 5 * Math.PI / 4], [0.4, 3 * Math.PI / 4], [0.4, 7 * Math.PI / 4],
  [1.2, 0], [1.2, Math.PI], [1.2, Math.PI / 2], [1.2, 3 * Math.PI / 2],
  [1.2, Math.PI / 4], [1.2, 5 * Math.PI / 4], [1.2, 3 * Math.PI / 4], [1.2, 7 * Math.PI / 4],
];

// World.java setupPlayers(): campaign difficulty changes AI controllers and
// scales every player's starting resources/income from the map-declared values.
const DIFFICULTY_LEVELS = ['Casual', 'Normal', 'Hard', 'Extreme'];
const OPPOSITE_DIFFICULTY = { Casual: 'Hard', Normal: 'Normal', Hard: 'Casual', Extreme: 'Casual' };
const AI_RESOURCE_FACTOR = { Casual: 0.5, Normal: 1, Hard: 1.5, Extreme: 2 };
function normalizeDifficulty(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return DIFFICULTY_LEVELS[Math.max(0, Math.min(DIFFICULTY_LEVELS.length - 1, Math.floor(value)))];
  }
  const name = DIFFICULTY_LEVELS.find(d => d.toLowerCase() === String(value || '').toLowerCase());
  return name || 'Normal';
}

// SkirmishSetupScreen offers seven sizes (32..80, step 8) for three generated
// scenarios. The retail generator paints template armies into a terrain grid;
// this compact port creates a deterministic, playable all-land variant with
// the same goal/nation/economy setup so the rest of the screen behaves alike.
const RANDOM_MAP_SIZES = [32, 40, 48, 56, 64, 72, 80];
const RANDOM_SCENARIOS = ['supremacy', 'flag', 'defense'];
const RANDOM_NATIONS = ['USA', 'ENGLAND', 'FRANCE', 'ITALY', 'IRAN', 'IRAQ', 'AFGHANISTAN', 'SAUDI_ARABIA'];
function createRandomMap(scenario, size, seed) {
  const n = Math.max(32, Math.min(80, Math.floor(Number(size) || 32)));
  const kind = RANDOM_SCENARIOS.indexOf(scenario) >= 0 ? scenario : 'supremacy';
  let s = (Number(seed) || Date.now()) >>> 0;
  const rnd = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const names = { supremacy: 'Random Supremacy', flag: 'Random Flag Battle', defense: 'Random Defense' };
  const lines = [
    'DSF Map V1', '',
    '# -- GENERATED RANDOM SKIRMISH MAP --', 'setup:', '',
    `size = ${n}x${n}`,
    `name = ${names[kind]} ${n}x${n}`,
    'info = Random skirmish', '',
    kind === 'flag' ? `goal = CAPTURE_FLAG(600, ${Math.floor(n / 2)}:${Math.floor(n / 2)})`
      : kind === 'defense' ? 'goal = SURVIVAL(0, 1)' : 'goal = SUPREMACY(70)',
    kind === 'defense' ? 'time_limit = 1800' : 'time_limit = ', '',
    'units:', '', 'nations:', '',
  ];
  RANDOM_NATIONS.forEach((nation, i) => {
    lines.push(`${i} = ${nation} ${i < 4 ? 'TEAM_A' : 'TEAM_B'} 5000 100 YES YES 0`);
  });
  lines.push('', 'map:', '');

  const cornerRow = 'x---'.repeat(n) + 'x';
  const emptyCell = '¦   ';
  const cells = [];
  for (let y = 0; y < n; y++) cells.push(new Array(n).fill(emptyCell));
  const put = (x, y, code, owner) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    cells[y][x] = '¦' + code + '0' + (owner === null ? ' ' : String(owner));
  };
  const spots = [
    [4, 4], [n - 5, 4], [4, n - 5], [n - 5, n - 5],
    [Math.floor(n / 2), 4], [Math.floor(n / 2), n - 5],
    [4, Math.floor(n / 2)], [n - 5, Math.floor(n / 2)],
  ];
  const shift = Math.floor(rnd() * spots.length);
  for (let i = 0; i < RANDOM_NATIONS.length; i++) {
    const [x, y] = spots[(i + shift) % spots.length];
    put(x, y, 'A', i);
    put(x + (x < n / 2 ? 1 : -1), y, 'H', i);
    put(x, y + (y < n / 2 ? 1 : -1), 'G', i);
    put(x + (x < n / 2 ? 2 : -2), y, 'I', i);
    put(x, y + (y < n / 2 ? 2 : -2), 'F', i);
  }
  if (kind === 'flag') {
    const cx = Math.floor(n / 2), cy = Math.floor(n / 2);
    put(cx, cy, 'A', null);
    put(cx + 1, cy, 'G', 0);
  }
  for (let y = 0; y < n; y++) {
    lines.push(cornerRow);
    if (y < n) lines.push(cells[y].join(''));
  }
  return { name: `random-${kind}-${n}`, lines };
}

// FogOfWar.java: two corner grids; tile visibility is the OR of four corners.
class FogOfWar {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.gw = width + 1;
    this.gh = height + 1;
    this.explored = new Uint8Array(this.gw * this.gh);
    this.visible = new Uint8Array(this.gw * this.gh);
  }

  idx(x, y) { return y * this.gw + x; }
  inCorner(x, y) { return x >= 0 && y >= 0 && x < this.gw && y < this.gh; }
  isCornerExplored(x, y) { return this.inCorner(x, y) && this.explored[this.idx(x, y)] === 1; }
  isCornerVisible(x, y) { return this.inCorner(x, y) && this.visible[this.idx(x, y)] === 1; }
  setCornerExplored(x, y, on) { if (this.inCorner(x, y)) this.explored[this.idx(x, y)] = on ? 1 : 0; }
  setCornerVisible(x, y, on) { if (this.inCorner(x, y)) this.visible[this.idx(x, y)] = on ? 1 : 0; }

  isExplored(tx, ty) {
    return this.isCornerExplored(tx, ty) || this.isCornerExplored(tx + 1, ty)
      || this.isCornerExplored(tx, ty + 1) || this.isCornerExplored(tx + 1, ty + 1);
  }
  isVisible(tx, ty) {
    return this.isCornerVisible(tx, ty) || this.isCornerVisible(tx + 1, ty)
      || this.isCornerVisible(tx, ty + 1) || this.isCornerVisible(tx + 1, ty + 1);
  }
  setExplored(tx, ty, on) {
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) this.setCornerExplored(tx + dx, ty + dy, on);
  }
  setVisible(tx, ty, on) {
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) this.setCornerVisible(tx + dx, ty + dy, on);
  }
  isPositionExplored(x, y) { return this.isExplored(Math.floor(x), Math.floor(y)); }
  isPositionVisible(x, y) { return this.isVisible(Math.floor(x), Math.floor(y)); }
  setAllExplored(on) { this.explored.fill(on ? 1 : 0); }
  setAllVisible(on) { this.visible.fill(on ? 1 : 0); }
}

class World {
  constructor(mapModule) {
    const p = parseWorld(mapModule);
    this.map = p;
    this.grid = p.grid;
    this.width = p.width;
    this.height = p.height;
    this.time = 0;
    this.tick = 0;
    this.units = [];
    this.unitsByTile = null; // lazy tile index used by findAttackTarget()
    this.nextId = 1;
    this.turn = 0;
    this.gameOver = null; // {winnerIds, winnerId, winnerTeam, reason}
    this.listeners = { onHit: [], onDestroy: [], onConstruct: [], onCapture: [], onEmbark: [], onFlagTaken: [], onFlagLost: [], onVolleyFired: [] };

    // players from nations
    this.players = p.nations.map((n) => ({
      id: n.id, nation: n.nation, team: n.team,
      resources: n.money, income: n.income,
      baseResources: n.money, baseIncome: n.income,
      controller: null, aiDifficulty: null,
      alive: true, fog: n.fog, explore: n.explore, delay: n.delay,
      fogOfWar: new FogOfWar(p.width, p.height),
      stats: {
        destroyedUnits: 0, lostUnits: 0, damageInflicted: 0,
        damageReceived: 0, basesCaptured: 0, basesLost: 0,
      },
    }));

    // spawn units from map
    for (const u of p.units) this.spawn(u.typeId, u.x + 0.5, u.y + 0.5, u.owner, u.angle);
    // spawn sites (static terrain decorations) are held in map.sites, not units.

    // spawn initial starting forces near each player's base (port of setupPlayers
    // General granting): every player with a base gets one General if none present.
    for (const pl of this.players) {
      const hasGeneral = this.units.some(u => u.owner === pl.id && u.typeId === ID.GENERAL);
      if (!hasGeneral) {
        const base = this.units.find(u => u.owner === pl.id && u.typeId === ID.BASE_STATION);
        if (base) {
          const spot = this.findFreeLandNear(base.x, base.y, pl.id);
          if (spot) this.spawn(ID.GENERAL, spot[0], spot[1], pl.id, 0);
        }
      }
    }

    // World.buildTerrain() runs after map units are spawned: the direction
    // field needs the immobile-unit occupancy to pick approach tiles.
    this._pathfinder = new DirectionFieldPathFinder(p.grid, p.width, p.height);
    this._pathfinderDirty = false;

    // Retail WorldSerializer: mode chosen by setup/goal, with map time_limit override.
    this.mode = createGameMode(p);
    this.mode.setWorld(this);

    // World.java setupPlayers: disabled exploration/fog starts fully revealed,
    // then each player's own units reveal their initial vision.
    for (const pl of this.players) {
      pl.fogOfWar.setAllExplored(!pl.explore);
      pl.fogOfWar.setAllVisible(!pl.fog);
      this.updateFogOfWar(pl);
    }
  }

  // World.setupDefaultPlayers(Difficulty): mission maps keep their own teams,
  // generals, resources, income, fog and time limit, so only the difficulty
  // block of setupPlayers has to be reproduced here.
  applyDifficulty(value, humanId = 0) {
    const difficulty = normalizeDifficulty(value);
    this.difficulty = difficulty;
    for (const pl of this.players) {
      pl.controller = pl.id === humanId ? 'Human' : null;
      pl.aiDifficulty = null;
    }
    for (const pl of this.players) {
      if (pl.controller === 'Human') continue;
      const alliedWithHuman = pl.team != null && this.players.some(h =>
        h.controller === 'Human' && h.team === pl.team);
      const aiDifficulty = alliedWithHuman ? OPPOSITE_DIFFICULTY[difficulty] : difficulty;
      pl.aiDifficulty = aiDifficulty;
      pl.controller = 'Ai' + aiDifficulty;
    }
    for (const pl of this.players) {
      const baseR = pl.baseResources === undefined ? pl.resources : pl.baseResources;
      const baseI = pl.baseIncome === undefined ? pl.income : pl.baseIncome;
      let factor = 1;
      if (pl.controller === 'Human') {
        if (difficulty === 'Casual') factor = 2;
      } else {
        factor = AI_RESOURCE_FACTOR[pl.aiDifficulty] || 1;
      }
      pl.resources = Math.round(baseR * factor);
      pl.income = Math.round(baseI * factor);
    }
    return this;
  }

  // SkirmishSetupScreen -> World.setupPlayers(...). Every option is optional:
  // null/undefined means "Default", i.e. keep the value declared by the map.
  applySkirmishSetup(options, humanId = 0) {
    const o = options || {};
    this.setupOptions = { ...o };

    // activateHumanPlayer(faction): keep player 0 as the human HUD target and
    // swap nations when the chosen faction belongs to another slot.
    if (o.nation) {
      const human = this.player(humanId);
      const other = this.players.find(p => p.nation === o.nation);
      if (human && other && other !== human) {
        const tmp = human.nation;
        human.nation = other.nation;
        other.nation = tmp;
      } else if (human) {
        human.nation = o.nation;
      }
    }

    // setupPlayers(false, n, ...): remove players from the end of the list.
    const wanted = Number(o.players);
    if (Number.isFinite(wanted) && wanted >= 2 && wanted < this.players.length) {
      const removed = this.players.slice(wanted).map(p => p.id);
      for (const id of removed) {
        const keep = [];
        for (const u of this.units) {
          if (u.owner !== id) { keep.push(u); continue; }
          if (UNIT_TYPES[u.typeId].speed === 0) {
            u.owner = -1;
            u.health = 0;
            u.subUnits = [];
            keep.push(u);
          }
        }
        this.units = keep;
      }
      this.players = this.players.slice(0, wanted);
      this._pathfinderDirty = true;
    }

    // Teams: default keeps the map teams, None clears them, 2/4 cycle A..D.
    if (o.teams !== null && o.teams !== undefined) {
      const count = Number(o.teams) || 0;
      this.players.forEach((pl, i) => {
        pl.team = count === 0 ? null : 'TEAM_' + String.fromCharCode(65 + (i % count));
      });
    }

    // View presets map directly to setupPlayers' four exploration/fog flags.
    const VIEWS = [
      null, { explore: true, fog: true }, { explore: true, fog: false },
      { explore: false, fog: true }, { explore: false, fog: false },
    ];
    const view = VIEWS[o.view === undefined ? 0 : o.view];
    if (view) {
      for (const pl of this.players) { pl.explore = view.explore; pl.fog = view.fog; }
    }

    // Commando/general: 0 keeps the map setup, 1 adds one to every base,
    // 2 removes all generals.
    if (o.commando === 1) {
      for (const pl of this.players) {
        if (this.units.some(u => u.owner === pl.id && u.typeId === ID.GENERAL)) continue;
        const base = this.units.find(u => u.owner === pl.id && u.typeId === ID.BASE_STATION);
        if (!base) continue;
        const spot = this.findFreeLandNear(base.x, base.y, pl.id);
        if (spot) this.spawn(ID.GENERAL, spot[0], spot[1], pl.id, 0);
      }
    } else if (o.commando === 2) {
      const generals = new Set(this.units.filter(u => u.typeId === ID.GENERAL).map(u => u.id));
      if (generals.size) {
        this.units = this.units.filter(u => !generals.has(u.id));
        this._pathfinderDirty = true;
      }
    }

    // Difficulty must run before the money/income overrides so an explicit
    // economy option wins over the difficulty multipliers.
    this.applyDifficulty(o.difficulty === undefined ? 'Normal' : o.difficulty, humanId);
    if (o.money !== null && o.money !== undefined) {
      for (const pl of this.players) pl.resources = Math.max(0, Math.floor(Number(o.money) || 0));
    }
    if (o.income !== null && o.income !== undefined) {
      for (const pl of this.players) pl.income = Math.max(0, Math.floor(Number(o.income) || 0));
    }

    // Time limit: Default keeps the map value; None is 0 for normal modes but
    // leaves Survival's 1800-second default intact, as in World.setupPlayers().
    if (o.timeLimit !== null && o.timeLimit !== undefined) {
      const limit = Math.max(0, Number(o.timeLimit) || 0);
      if (this.mode && this.mode.type === 'captureFlag') this.mode.holdSeconds = limit;
      else if (this.mode && this.mode.type === 'survival') { if (limit > 0) this.mode.timeLimit = limit; }
      else if (this.mode) this.mode.timeLimit = limit;
    }

    for (const pl of this.players) {
      pl.fogOfWar.setAllExplored(!pl.explore);
      pl.fogOfWar.setAllVisible(!pl.fog);
      this.updateFogOfWar(pl);
    }
    return this;
  }

  on(evt, fn) { if (this.listeners[evt]) this.listeners[evt].push(fn); }
  emit(evt, a, b) { (this.listeners[evt] || []).forEach(fn => fn(a, b)); }

  // TerrainGrid.buildTerrain() snapshots immobile-unit occupancy into render
  // positions. Rebuild lazily when static occupancy changes after construction
  // (e.g. headless tests spawning a base on an empty world).
  get pathfinder() {
    if (this._pathfinderDirty) {
      this._pathfinder = new DirectionFieldPathFinder(this.grid, this.width, this.height);
      this._pathfinderDirty = false;
    }
    return this._pathfinder;
  }

  // Unit.setAngle(): angle and Direction are one state in Java. Keeping the
  // single setter makes every left/right turn update both fields consistently.
  setAngle(u, angle) {
    u.angle = angle;
    u.dir = directionFromAngle(angle);
  }

  spawn(typeId, x, y, owner, angle = 0) {
    const t = UNIT_TYPES[typeId];
    const u = {
      id: this.nextId++, typeId, owner,
      x, y, angle,
      dir: directionFromAngle(angle),
      health: HEALTH_SCALE, // neutral immobile structures are set to 0 below
      count: 0,           // production remaining (== cost when building)
      progress: t.flyHeight, // Unit.create(): flight allowance starts at altitude
      moveProgress: 0,    // distance travelled, drives animation
      orderMode: 'guard', // guard | rally | repair | auto
      guardX: x, guardY: y, guarding: false, guardUnitId: null,
      rally: null, // {unitId|null, x, y}
      hasMoveTarget: false, moveX: 0, moveY: 0, rallySpreadIndex: 0, // building rally point for produced units
      rallyAuto: false, rallyHostId: null, // unit is moving out on an automatic rally order
      readyTime: 0, salvo: t.salvo,
      rank: 0, kills: 0,
      hostedIn: null, subUnits: [], hostedAuto: false, groupId: null,
      effects: 0,
      volley: null, volleyActive: false,
    };
    // Unit.create: immobile && player==null -> health 0
    if (owner < 0 && t.speed === 0) u.health = 0;
    // World.spawnUnit(): immobile units occupy their tile (GridCell.unit), so
    // canDomainEnter() treats the tile as blocked for Ground/Water/Amphibian.
    if (t.speed === 0 && this.grid.inBoundsTile(Math.floor(x), Math.floor(y))) {
      this.grid.setStaticUnit(Math.floor(x), Math.floor(y), true, typeId, u.dir);
      if (this._pathfinder) this._pathfinderDirty = true;
    }
    this.units.push(u);
    this.unitsByTile = null;
    return u;
  }

  // TerrainGrid.getUnitsAtTile() / getUnitAtTile(): index the live units by tile
  // so spiral target acquisition does not scan the whole unit list per tile.
  rebuildUnitTiles() {
    const map = new Map();
    for (const u of this.units) {
      if (this.isDestroyed(u)) continue;
      const key = Math.floor(u.y) * this.width + Math.floor(u.x);
      let list = map.get(key);
      if (!list) { list = []; map.set(key, list); }
      list.push(u);
    }
    this.unitsByTile = map;
  }

  unitById(id) { return this.units.find(u => u.id === id) || null; }
  player(id) { return this.players.find(p => p.id === id) || null; }
  activeUnits() { return this.units.filter(u => !this.isDestroyed(u)); }
  // Unit.isDestroyed(): capturable structures at 0 health are ruins that can be
  // recaptured/rebuilt, so they are not destroyed.
  isDestroyed(u) { return u.health <= 0 && !UNIT_TYPES[u.typeId].capturable; }

  findFreeLandNear(x, y, owner) {
    for (let r = 1; r < 4; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const tx = Math.floor(x) + dx, ty = Math.floor(y) + dy;
          const t = UNIT_TYPES[ID.GENERAL];
          if (this.grid.canDomainEnter(t.domain, tx, ty) && !this.unitAt(tx, ty)) {
            return [tx + 0.5, ty + 0.5];
          }
        }
      }
    }
    return null;
  }

  unitAt(tx, ty) {
    return this.units.find(u => u.count === 0 && Math.floor(u.x) === tx && Math.floor(u.y) === ty) || null;
  }

  // ---- main step ----
  step() {
    if (this.gameOver) return;
    const dt = DT;
    this.tick++;
    this.turn = this.tick;
    this.time += dt;

    // WorldSimulator: destroyed units are removed once the hit effect has played
    // out and no volley is still in flight.
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      // Java deactivates the effect when its elapsed time exceeds 1.5s (strictly),
      // so a zero-ish remaining timer still survives one more tick.
      if (this.isDestroyed(u) && u.effects < -dt / 2 && !u.volleyActive) {
        if (UNIT_TYPES[u.typeId].speed === 0) {
          this.grid.setStaticUnit(Math.floor(u.x), Math.floor(u.y), false);
          this._pathfinderDirty = true;
        }
        this.units.splice(i, 1);
        this.unitsByTile = null;
      }
    }

    // WorldSimulator: fog is refreshed for one player every eight ticks.
    if (this.turn % 8 === 0 && this.players.length) {
      this.updateFogOfWar(this.players[Math.floor(this.turn / 8) % this.players.length]);
    }

    // effect timers
    for (const u of this.units) if (u.effects !== 0) u.effects -= dt;

    // projectiles advance before unit movement (WorldSimulator.java:170 vs 330)
    this.stepVolleys(dt);

    // combat + movement per unit (index order, like Java)
    for (const u of this.units) this.stepUnit(u, dt);

    // WorldSimulator runs two id-based rotations AFTER the per-unit loop:
    // (turn+16)&31 = auto acquisition / hosted-auto propagation,
    // (turn)&31    = main firing rotation. Keeping them outside stepUnit() means
    // docked units (e.g. a tank still inside its base station) are considered too.
    this.stepRotations(dt);

    // periodic: 0.2s = 6 ticks
    if (this.tick % 6 === 0) this.periodicPoint2();
    // 5s = 150 ticks: immobile structures heal +25 (WorldSimulator i10 branch:
    // unit.isImmobile() == speed 0 && owner != null, i.e. base/shipyard/airfield/oilfield)
    if (this.tick % (5 * TICK_RATE) === 0) {
      for (const u of this.units) {
        if (!this.isDestroyed(u) && UNIT_TYPES[u.typeId].speed === 0 && u.owner >= 0) {
          u.health = Math.min(HEALTH_SCALE, u.health + 25);
        }
      }
    }
    // 80s: income
    if (this.tick % (INCOME_PERIOD * TICK_RATE) === 0) this.periodicIncome();
    // 1s: elimination check
    if (this.tick % TICK_RATE === 0) this.checkElimination();

    this.checkVictory();
  }

  stepUnit(u, dt) {
    if (this.isDestroyed(u)) return;
    const t = UNIT_TYPES[u.typeId];
    let emerged = false;

    // docked units (in production, finished-but-still-in-base, or garrison)
    // regenerate / repair; they only move once an order takes them out.
    if (u.hostedIn !== null) {
      const host = this.unitById(u.hostedIn);
      if (host && host.hostedAuto && u.count === 0 && u.orderMode !== 'auto') u.orderMode = 'auto';
      if (this.tick % 6 === 0) {
        u.health = Math.min(HEALTH_SCALE, u.health + 15);
        u.salvo = t.salvo;
      }
      // repaired to full: leave the facility and resume guard order
      if (u.orderMode === 'repair' && u.health >= HEALTH_SCALE) {
        if (host) host.subUnits = host.subUnits.filter(id => id !== u.id);
        u.hostedIn = null;
        u.orderMode = 'guard';
        Commander.stopGuarding(u);
        const spot = this.findFreeLandNear(host ? host.x : u.x, host ? host.y : u.y, u.owner) || [u.x + 1, u.y];
        u.x = spot[0]; u.y = spot[1];
        return;
      }
      // production countdown is handled by the host in periodicPoint2.
      // WorldSimulator: a finished unit stays in its host (and in the building
      // panel's slot) until the player gives it an order; only then does it
      // emerge onto the map.
      if (!this.emergeFromHost(u)) return;
      emerged = true;
    }

    // immobile buildings: cannot move, do not auto-attack
    if (t.speed === 0) return;

    if (u.guardUnitId !== null) {
      const target = this.unitById(u.guardUnitId);
      if (!target || this.isDestroyed(target)) Commander.stopGuarding(u);
      else { u.guardX = target.x; u.guardY = target.y; }
    }
    if (u.orderMode === 'repair' && !u.guarding) {
      const player = this.player(u.owner);
      if (player) Commander.repairUnit(this, player, u);
    }

    // movement
    if (u.guarding) this.moveToward(u, u.guardX, u.guardY, dt, emerged ? 0.84 : 1);

    // WorldSimulator: flying units burn `progress` by this tick's step budget
    // (f11) and are destroyed when the allowance reaches zero.
    if (t.flyHeight !== 0) {
      const budget = t.speed * (u.health <= 250 ? 0.75 : 1) * dt;
      u.progress = Math.max(0, u.progress - budget);
      if (u.progress === 0) {
        this.destroyUnit(u);
        u.effects = EFFECT_TIME;
      }
    }
  }

  // WorldSimulator.java:675-813 - the two id-hash rotations spread target
  // acquisition and firing over 32 frames instead of scanning every unit each tick.
  stepRotations(dt) {
    // Tile lists reflect position AFTER this tick's movement (Java refreshes
    // them at the end of every unit's update).
    this.rebuildUnitTiles();
    const autoSlot = (this.turn + 16) & ROTATION_MASK;
    const fireSlot = this.turn & ROTATION_MASK;
    for (const u of this.units) {
      const slot = u.id & ROTATION_MASK;
      if (slot === autoSlot) this.autoRotation(u);
      if (slot === fireSlot) this.tryFire(u, dt);
    }
  }

  autoRotation(u) {
    // WorldSimulator.java:735-745: a carrier/airfield with hostedAuto keeps its
    // docked aircraft in auto order mode.
    if (u.hostedAuto) {
      for (const sid of u.subUnits) {
        const sub = this.unitById(sid);
        if (sub && sub.orderMode !== 'auto' && sub.count === 0) sub.orderMode = 'auto';
      }
    }
    this.autoAcquire(u);
    // WorldSimulator.java:747-767 lives in the same id-based rotation: a
    // finished unit parked in a producer with a rally point gets its order.
    this.rallyDeploy(u);
  }

  // WorldSimulator.java:747-767: every finished, idle, docked unit of a host
  // with a move target is ordered to a spread position around the marker.
  // Calling Commander.guardPosition() is what makes emergeFromHost() take it
  // out of the base on the next step, so all produced units head for the flag.
  rallyDeploy(u) {
    if (u.hostedIn === null || this.isDestroyed(u) || u.count !== 0 || u.guarding
        || u.rallyAuto || u.orderMode === 'auto') return;
    const host = this.unitById(u.hostedIn);
    if (!host || !host.hasMoveTarget || this.isDestroyed(host)) return;
    const t = UNIT_TYPES[u.typeId];
    if (t.speed === 0 || u.health < HEALTH_SCALE
        || (t.flyHeight !== 0 && u.progress < t.flyHeight)) return;
    const spread = RALLY_SPREADS[(host.rallySpreadIndex || 0) % RALLY_SPREADS.length];
    host.rallySpreadIndex = (host.rallySpreadIndex || 0) + 1;
    const radius = spread[0] * (t.domain === Domain.Ground ? 1 : 1.3);
    let px = host.moveX + radius * Math.cos(spread[1]);
    let py = host.moveY + radius * Math.sin(spread[1]);
    if (!this.grid.inBoundsTile(Math.floor(px), Math.floor(py))
        || !this.hasPathToPosition(u, px, py)) {
      px = host.moveX; py = host.moveY;
    }
    Commander.guardPosition(u, px, py);
    u.rallyAuto = true;
    u.rallyHostId = host.id;
  }

  // WorldSimulator.java:689-733: auto units docked inside a host scan for
  // targets within (int)(flyHeight - verticalOffset), prioritising damage and
  // breaking ties by distance; the host becomes the return rally point.
  autoAcquire(u) {
    if (u.orderMode !== 'auto' || u.guarding || u.count !== 0 || this.isDestroyed(u)) return;
    if (u.hostedIn === null) return;
    const host = this.unitById(u.hostedIn);
    if (!host || host.hostedIn !== null) return;
    const player = this.player(u.owner);
    if (!player) return;
    const t = UNIT_TYPES[u.typeId];
    const radius = Math.trunc(t.flyHeight - t.verticalOffset);
    const radius2 = radius * radius;
    let best = null, bestDamage = 0, bestD2 = radius2;
    for (const o of this.units) {
      const d2 = Math.trunc((o.x - u.x) ** 2 + (o.y - u.y) ** 2);
      if (d2 > radius2) continue;
      const dmg = damageAgainst(o.typeId, u.typeId);
      if (!(dmg > bestDamage || (dmg === bestDamage && d2 <= bestD2))) continue;
      if (!this.isUnitVisible(player, o) || !Commander.canAttackUnit(this, u, o)) continue;
      best = o; bestDamage = dmg; bestD2 = d2;
    }
    if (best) {
      // Fighter planes are aimed at a position (strafing run), everything else
      // is guarded as a unit; both return to the carrier/airfield afterwards.
      if (best.typeId === ID.FIGHTER_PLANE) Commander.guardPosition(u, best.x, best.y);
      else Commander.guardUnit(u, best);
      Commander.setRallyToUnit(u, host);
    } else if (u.typeId === ID.FIGHTER_PLANE && (player.explore || player.fog)) {
      // No target: scout in a circle around the host.
      const angle = ((Math.trunc(this.time * 10000) % 360) / 360) * 2 * Math.PI;
      const px = u.x + Math.cos(angle) * radius, py = u.y + Math.sin(angle) * radius;
      if (this.grid.inBoundsTile(Math.floor(px), Math.floor(py))) {
        Commander.guardPosition(u, px, py);
        Commander.setRallyToUnit(u, host);
      }
    }
  }

  // Unit.hasAttackableGuardTarget / hasCapturableGuardTarget.
  guardTarget(u) {
    return u.guarding && u.guardUnitId !== null ? this.unitById(u.guardUnitId) : null;
  }
  hasAttackableGuardTarget(u) {
    const g = this.guardTarget(u);
    return !!g && Commander.canAttackUnit(this, u, g);
  }
  hasCapturableGuardTarget(u) {
    const g = this.guardTarget(u);
    return !!g && Commander.canCaptureUnit(u, g);
  }

  // WorldSimulator.java:416-452 (dock-and-emerge): a docked unit's position IS
  // the (blocked) host tile, so its first step never lines up and it stays
  // stuck inside the base. Emerge it onto the passable neighbour of the host
  // closest to the ordered position, then let normal movement take over.
  // Java's Unit.setPosition() also drops the unit from the host's sub-unit
  // list, which is the building-panel slot it occupied.
  emergeFromHost(u) {
    if (u.hostedIn === null || u.count !== 0 || !u.guarding || u.orderMode === 'auto') return false;
    const t = UNIT_TYPES[u.typeId];
    if (t.speed === 0 || u.health < HEALTH_SCALE || u.salvo < t.salvo
        || (t.flyHeight !== 0 && u.progress < t.flyHeight)) return false;
    const host = this.unitById(u.hostedIn);
    if (!host) return false;
    const hx = Math.floor(host.x), hy = Math.floor(host.y);
    let best = null, bestD = Infinity;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = hx + dx, ny = hy + dy;
      if (!this.grid.inBoundsTile(nx, ny) || !this.grid.canDomainEnter(t.domain, nx, ny)) continue;
      const d = (nx - u.guardX) ** 2 + (ny - u.guardY) ** 2;
      if (d < bestD) { bestD = d; best = [nx, ny]; }
    }
    if (!best) return false;
    host.subUnits = host.subUnits.filter(id => id !== u.id);
    u.hostedIn = null;
    u.x = best[0] + 0.5; u.y = best[1] + 0.5;
    this.unitsByTile = null;
    return true;
  }

  moveToward(u, tx, ty, dt, speedFactor = 1) {
    const t = UNIT_TYPES[u.typeId];
    const dx = tx - u.x, dy = ty - u.y;
    const dist2 = dx * dx + dy * dy;
    if (dist2 <= ARRIVE_D2) {
      // arrived: resolve interaction with a target unit if present
      this.resolveArrival(u);
      return;
    }
    let step = t.speed * dt * speedFactor;
    if (u.health <= 250) step *= 0.75;
    if (t.domain === Domain.Amphibian && this.grid.isAllWaterTile(Math.floor(u.x), Math.floor(u.y))) step *= 1.7;

    // WorldSimulator.java:347-390 - guard branch ("guard == attack"): a guard
    // target that can be attacked or captured inside rangeTiles brakes the unit
    // at (rangeTiles - 0.5) and fires on reload. Capturing units must keep
    // closing to the 0.84-tile capture radius, and the fighter plane (r()/p)
    // never brakes.
    const guard = this.guardTarget(u);
    const attackable = this.hasAttackableGuardTarget(u);
    const capturable = this.hasCapturableGuardTarget(u);
    if (guard && (attackable || (capturable && guard.owner >= 0))) {
      const guardDist = Math.sqrt(dist2);
      if (guardDist <= t.rangeTiles) {
        const closingInForCapture = t.canCapture && UNIT_TYPES[guard.typeId].capturable
          && guard.owner !== u.owner;
        if (!t.noRangeBrake && u.hostedIn === null && !closingInForCapture) {
          const brakeAt = t.rangeTiles - GUARD_BRAKE;
          if (guardDist > brakeAt) step = Math.min(step, guardDist - brakeAt);
          else step = 0;
        }
        if (u.hostedIn === null && !u.volleyActive && u.readyTime < this.time
            && (t.salvo === 0 || u.salvo > 0)) {
          this.fireVolley(u, guard);
          u.readyTime = this.time + t.reload;
          if (t.salvo !== 0) u.salvo = Math.max(0, u.salvo - 1);
        }
        if (step <= 0) return;
      }
    }

    // WorldSimulator movement: follow the direction field's neighbor, then aim
    // at its edge offset (or the exact guard point when on the last tile).
    const curX = Math.floor(u.x), curY = Math.floor(u.y);
    const txTile = Math.floor(tx), tyTile = Math.floor(ty);
    const neighbor = this.pathfinder.findReachableNeighbor(t.domain, curX, curY, txTile, tyTile);
    if (!neighbor.valid) return;
    let px, py;
    if (neighbor.index === NEIGHBOR_TABLE[6].index) {
      px = tx; py = ty;
    } else {
      px = curX + neighbor.dx + 0.5;
      py = curY + neighbor.dy + 0.5;
      if (Math.floor(px) === txTile && Math.floor(py) === tyTile) {
        px = tx; py = ty;
      } else {
        const n2 = this.pathfinder.findReachableNeighbor(t.domain, Math.floor(px), Math.floor(py), txTile, tyTile);
        if (n2.index !== NEIGHBOR_TABLE[6].index) {
          px = Math.floor(px) + n2.edgeOffsetX;
          py = Math.floor(py) + n2.edgeOffsetY;
        } else if (Math.abs(txTile - Math.floor(px)) <= 1 && Math.abs(tyTile - Math.floor(py)) <= 1) {
          const n3 = neighborFromDelta(txTile - Math.floor(px), tyTile - Math.floor(py));
          px = Math.floor(px) + n3.edgeOffsetX;
          py = Math.floor(py) + n3.edgeOffsetY;
        }
      }
    }
    const mx = px - u.x, my = py - u.y;
    const mlen = Math.hypot(mx, my) || 1;
    const move = Math.min(step, mlen);
    const nx = u.x + mx / mlen * move, ny = u.y + my / mlen * move;
    if (!this.grid.inBoundsTile(Math.floor(nx), Math.floor(ny))
        || !this.grid.canDomainEnter(t.domain, Math.floor(nx), Math.floor(ny))) return;
    u.x = nx; u.y = ny;
    u.moveProgress += move;
    // WorldSimulator: on a coast tile blend 1% of the clamped position (wind scratch).
    if (this.grid.isCoastTile(Math.floor(u.x), Math.floor(u.y))) {
      const clamped = this.grid.clampPositionToDomain(t.domain, u.x, u.y);
      u.x = (u.x + 0.01 * clamped[0]) / 1.01;
      u.y = (u.y + 0.01 * clamped[1]) / 1.01;
    }
    // WorldSimulator: setAngle(f46), with the turn limited to 2*PI*dt per
    // tick. f46 = atan2(f41,f45) is the actual move direction; the sign of
    // angleDifference() chooses the left/right (clockwise) turn.
    if (move > 1.0e-4) {
      const desired = Math.atan2(my, mx);
      const diff = this.angleDiff(desired, u.angle);
      const turn = 2 * Math.PI * dt;
      this.setAngle(u, Math.abs(diff) > turn ? u.angle + Math.sign(diff) * turn : desired);
    }
  }

  executeOrder(u) {
    const oldRally = u.rally;
    if (u.orderMode === 'rally') {
      const guard = u.guardUnitId !== null
        ? { unitId: u.guardUnitId, x: u.guardX, y: u.guardY }
        : { unitId: null, x: u.guardX, y: u.guardY };
      if (oldRally) Commander.setRallyToUnitOrPosition(u, guard);
      if (oldRally && oldRally.unitId !== null) {
        const target = this.unitById(oldRally.unitId);
        if (target) Commander.guardUnit(u, target);
      } else if (oldRally) {
        Commander.guardPosition(u, oldRally.x, oldRally.y);
      }
    } else if (oldRally) {
      if (oldRally.unitId !== null) {
        const target = this.unitById(oldRally.unitId);
        if (target) Commander.guardUnit(u, target);
      } else {
        Commander.guardPosition(u, oldRally.x, oldRally.y);
      }
      Commander.clearRally(u);
    } else {
      Commander.stopGuarding(u);
    }
  }

  resolveArrival(u) {
    // capture enemy capturable building / embark into friendly transport, closest nearby
    const t = UNIT_TYPES[u.typeId];
    // An automatic rally arrival must not re-dock into the producing base when
    // the marker is close to it, or the unit would be sent out over and over.
    const autoRally = u.rallyAuto === true;
    const rallyHost = u.rallyHostId;
    u.rallyAuto = false;
    u.rallyHostId = null;
    let target = null, bd = ARRIVE_D2 * 4;
    for (const o of this.units) {
      if (o === u || this.isDestroyed(o) || (autoRally && o.id === rallyHost)) continue;
      const ot = UNIT_TYPES[o.typeId];
      const d2 = (o.x - u.x) ** 2 + (o.y - u.y) ** 2;
      if (d2 >= bd) continue;
      const capturableHere = ot.capturable && t.canCapture && o.owner !== u.owner;
      // Only an explicit unit order may put a unit back inside an immobile
      // building (transport, carrier, aircraft returning to its airfield).
      // A plain ground move that finishes near a producer must not re-dock:
      // that cancels the order, re-occupies the build-panel slot and makes
      // every repeat order to the same spot loop back into the base.
      const explicitHost = u.guardUnitId === o.id || !!(u.rally && u.rally.unitId === o.id);
      // An automatic rally order is a ground destination chosen by the player;
      // boarding a transport that happens to sit near the route would strand
      // the unit and leave the rally marker unattended.
      const embarkableHere = !autoRally && Commander.canEmbark(o, u)
        && (ot.speed > 0 || explicitHost);
      if (capturableHere || embarkableHere) {
        target = o; bd = d2;
      }
    }
    if (!target) { this.executeOrder(u); return; }
    if (Commander.canEmbark(target, u)) {
      u.hostedIn = target.id;
      target.subUnits.push(u.id);
      u.x = target.x; u.y = target.y;
      u.guarding = false;
      this.emit('onEmbark', target, u);
      return;
    }
    const capturerStats = this.player(u.owner) ? this.player(u.owner).stats : null;
    if (capturerStats) capturerStats.basesCaptured++;
    target.owner = u.owner;
    target.health = Math.floor(HEALTH_SCALE / 3);
    this.destroyUnit(u);
    this.emit('onCapture', target, u);
    if (this.mode && this.mode.onFlagCaptured && this.mode.onFlagCaptured(target)) {
      this.emit('onFlagTaken', target.owner);
    }
    u.guarding = false;
  }

  // WorldSimulator.java:771-813 - main firing rotation. There is no explicit
  // "immobile units cannot fire" test: buildings are disarmed by the ruleset
  // (ammo null, rangeTiles 0, zero damage matrix columns).
  tryFire(u, dt) {
    const t = UNIT_TYPES[u.typeId];
    const hasSalvo = t.salvo !== 0; // UnitType.hasSalvo(): 0 means unlimited ammo
    if (hasSalvo && u.salvo <= 0) return;
    // A guard target owned by someone else is handled by the guard branch in
    // moveToward(); do not fire twice from the same unit in one tick.
    const guard = this.guardTarget(u);
    if (guard && guard.owner !== u.owner) return;
    if (this.isDestroyed(u) || u.count !== 0 || u.owner < 0) return;
    if (u.volleyActive || u.readyTime >= this.time) return;  // one volley + reload
    // Docked units cannot fire, except a ground Shell/Cannonball unit inside an
    // immobile host (a freshly produced tank/artillery firing from its base).
    if (u.hostedIn !== null) {
      const host = this.unitById(u.hostedIn);
      if (!host || UNIT_TYPES[host.typeId].speed !== 0 || t.domain !== Domain.Ground
          || (t.ammo !== Ammo.Shell && t.ammo !== Ammo.Cannonball)) return;
    }
    const target = this.findAttackTarget(u);
    if (!target) return;
    let mayFire;
    if (t.requiresFacing) {
      const desired = Math.atan2(target.y - u.y, target.x - u.x);
      if (!u.guarding) {
        // Java's turn rate is 2*PI*dt*32 (the rotation bucket count).
        const diff = this.angleDiff(desired, u.angle);
        const turn = 2 * Math.PI * dt * (ROTATION_MASK + 1);
        this.setAngle(u, u.angle + Math.sign(diff) * Math.min(Math.abs(diff), turn));
      }
      mayFire = Math.abs(this.angleDiff(desired, u.angle)) < FACING_ARC;
    } else {
      // Salvo units (helicopter) may not fire from the rotation while they have
      // an attackable/capturable guard target: the guard branch owns their fire.
      mayFire = !hasSalvo || (!this.hasAttackableGuardTarget(u) && !this.hasCapturableGuardTarget(u));
    }
    if (!mayFire) return;
    this.fireVolley(u, target);
    u.readyTime = this.time + t.reload;
    if (hasSalvo) u.salvo = Math.max(0, u.salvo - 1);
  }

  // WorldSimulator.findAttackTarget(): expanding square rings from 1 to
  // rangeInTiles-1, picking the HIGHEST damage-matrix value (not the nearest).
  // canAttackUnit() supplies team/neutral/fog/hosted/damage-matrix filtering.
  findAttackTarget(u) {
    const t = UNIT_TYPES[u.typeId];
    const limit2 = t.rangeTiles * t.rangeTiles;
    if (limit2 <= 0 || !this.unitsByTile) this.rebuildUnitTiles();
    const docked = u.hostedIn !== null;
    const cx = Math.floor(u.x), cy = Math.floor(u.y);
    let best = null, bestDamage = 0;
    for (let ring = 1; ring < t.rangeTiles; ring++) {
      const right = ring * 2, down = ring * 4, left = right + down, perimeter = ring * 8;
      let x = cx - ring, y = cy - ring;
      for (let step = 0; step < perimeter; step++) {
        if (x >= 0 && x < this.width && y >= 0 && y < this.height) {
          const list = this.unitsByTile.get(y * this.width + x);
          if (list) {
            for (const o of list) {
              // Java checks getUnitAtTile (immobile) only for undocked units;
              // docked units can only see mobile units in the tile list.
              if (docked && UNIT_TYPES[o.typeId].speed === 0) continue;
              const d2 = (o.x - u.x) ** 2 + (o.y - u.y) ** 2;
              if (d2 >= limit2) continue;
              const dmg = damageAgainst(o.typeId, t.id);
              if (dmg > bestDamage && Commander.canAttackUnit(this, u, o)) {
                best = o; bestDamage = dmg;
              }
            }
          }
        }
        if (step < right) x++;
        else if (step < down) y++;
        else if (step < left) x--;
        else y--;
      }
    }
    return best;
  }

  angleDiff(a, b) {
    let d = (a - b) % (2 * Math.PI);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return d;
  }

  // Unit.fireAt(): ammo type, muzzle offset (damage), initial height (range)
  // and the 8-way quantized facing (Direction.getAngle()) come from the original.
  fireVolley(attacker, target) {
    const t = UNIT_TYPES[attacker.typeId];
    let ammo = t.ammo;
    if (UNIT_TYPES[target.typeId].layer === Layer.Under) ammo = Ammo.Torpedo;
    const heading = DIRECTIONS[attacker.dir].angle;
    const projectiles = [];
    for (let i = 0; i < MAX_SUB_PROJECTILES; i++) {
      projectiles.push({ launchTime: 0, active: false, position: { x: 0, y: 0, z: 0 } });
    }
    attacker.volley = {
      ammo,
      targetId: target.id,
      origin: {
        x: attacker.x + Math.cos(heading) * t.damage,
        y: attacker.y + Math.sin(heading) * t.damage,
        z: t.range,
      },
      direction: { x: Math.cos(heading), y: Math.sin(heading), z: 0 },
      intensity: 0,
      projectiles,
    };
    attacker.volleyActive = true;
    // GameEventListener.onVolleyFired(): WorldSimulator emits at the two fire
    // sites; fireVolley() is the single equivalent entry point here.
    this.emit('onVolleyFired', attacker, target);
  }

  stepVolleys(dt) {
    for (const u of this.units) {
      if (!u.volleyActive || !u.volley) continue;
      const v = u.volley;
      const at = UNIT_TYPES[u.typeId];
      const target = this.unitById(v.targetId);
      if (!target || u.owner === target.owner || target.owner < 0
        || this.isDestroyed(target) || target.hostedIn !== null
        || v.intensity >= at.sight) {
        u.volleyActive = false;
        continue;
      }
      const ammo = AMMO[v.ammo];
      const step = ammo.speed * dt;
      const step2 = step * step;
      v.intensity += step;
      const dx = v.origin.x - target.x, dy = v.origin.y - target.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= step2 + HIT_EPS) {
        this.resolveAttack(u, target);
        u.volleyActive = false;
        continue;
      }

      // WorldSimulator.java:272-300: staggered exhaust sub-projectiles. The
      // list always holds MAX_SUB_PROJECTILES slots, but only the ammo's own
      // subProjectileCount are used; render.js draws them as a trail.
      if (ammo.subProjectiles > 0) {
        const ps = v.projectiles;
        const count = ammo.subProjectiles;
        const now = this.time;
        const place = (p) => {
          p.launchTime = now;
          p.position.x = v.origin.x; p.position.y = v.origin.y; p.position.z = v.origin.z;
        };
        if (!ps[0].active) {
          place(ps[0]); ps[0].active = true;
        } else if (ps[count - 1].active) {
          if (now - ps[count - 1].launchTime > ammo.animationDuration) {
            const p = ps.shift();
            ps.splice(count - 1, 0, p);
            place(p);
          }
        } else {
          for (let n = 1; n < ps.length; n++) {
            if (ps[n].active) continue;
            if (now - ps[n - 1].launchTime <= ammo.animationDuration) break;
            place(ps[n]); ps[n].active = true;
            break;
          }
        }
      }

      const previousX = v.origin.x, previousY = v.origin.y;
      const dist = Math.sqrt(d2) || 1;
      const heading = Math.atan2(v.direction.y, v.direction.x);
      const desired = Math.atan2(target.y - v.origin.y, target.x - v.origin.x);
      let delta = this.angleDiff(desired, heading);
      const maxTurn = ammo.turnRate * dt;
      if (Math.abs(delta) > maxTurn) delta = Math.sign(delta) * maxTurn;
      const nextHeading = heading + delta;
      const slopeZ = (UNIT_TYPES[target.typeId].moveFactor - v.origin.z) / dist;
      const vx = Math.cos(nextHeading), vy = Math.sin(nextHeading);
      const len = Math.hypot(vx, vy, slopeZ) || 1;
      v.direction.x = vx / len; v.direction.y = vy / len; v.direction.z = slopeZ / len;
      v.origin.x += v.direction.x * step;
      v.origin.y += v.direction.y * step;
      v.origin.z += v.direction.z * step;

      const tx = Math.floor(v.origin.x), ty = Math.floor(v.origin.y);
      const outOfGrid = !this.grid.inBoundsTile(tx, ty);
      const torpedoOnLand = v.ammo === Ammo.Torpedo
        && (this.grid.isAllLandTile(tx, ty)
          || (this.grid.isCoastTile(tx, ty) && this.grid.isLandAtPoint(v.origin.x, v.origin.y)));
      if (outOfGrid) {
        v.origin.x = previousX; v.origin.y = previousY;
        v.intensity = at.sight;
      } else if (torpedoOnLand) {
        v.intensity = at.sight;
      }
    }
  }

  resolveAttack(attacker, target) {
    const at = UNIT_TYPES[attacker.typeId];
    const tt = UNIT_TYPES[target.typeId];
    let dmg = damageAgainst(tt.id, at.id); // [target][attacker]
    // Java applies and truncates each rank multiplier in sequence.
    if (attacker.rank === 1) dmg = Math.trunc(dmg * 5 / 4);
    else if (attacker.rank === 2) dmg = Math.trunc(dmg * 6 / 4);
    else if (attacker.rank === 3) dmg = Math.trunc(dmg * 7 / 4);
    if (target.rank === 1) dmg = Math.trunc(dmg * 3 / 4);
    else if (target.rank === 2) dmg = Math.trunc(dmg * 2 / 4);
    else if (target.rank === 3) dmg = Math.trunc(dmg * 1 / 4);
    if (dmg <= 0) dmg = 1;

    target.health -= dmg;
    target.effects = EFFECT_TIME;
    const attackerStats = this.player(attacker.owner) ? this.player(attacker.owner).stats : null;
    const targetStats = this.player(target.owner) ? this.player(target.owner).stats : null;
    if (attackerStats) attackerStats.damageInflicted += dmg;
    if (targetStats) targetStats.damageReceived += dmg;
    this.emit('onHit', target, attacker);
    if (target.health <= 0) {
      const count = (tt.speed === 0 ? 0 : 1) + target.subUnits.length;
      if (attackerStats) attackerStats.destroyedUnits += count;
      if (targetStats) targetStats.lostUnits += count;
      if (tt.capturable && targetStats) targetStats.basesLost++;
      this.destroyUnit(target, attacker);
    }
  }

  destroyUnit(u, killer) {
    if (killer) {
      killer.kills++;
      if (killer.kills >= 15) killer.rank = 3;
      else if (killer.kills >= 9) killer.rank = 2;
      else if (killer.kills >= 4) killer.rank = 1;
    }
    const t = UNIT_TYPES[u.typeId];
    if (t.capturable) {
      // neutral capturable buildings can be rebuilt (health reset to 0, keep owner null)
      u.owner = -1;
      u.health = 0;
    } else {
      u.health = 0;
      u.count = 0;
    }
    // WorldSimulator.destroyUnit(): drop orders, rally and move targets.
    u.orderMode = 'guard';
    u.guarding = false;
    u.guardUnitId = null;
    u.rally = null;
    u.hasMoveTarget = false;
    u.rallyAuto = false;
    u.rallyHostId = null;
    u.hostedAuto = false;
    // general death: eliminate all units of that player; release capturable buildings
    if (t.isGeneral && u.owner >= 0) {
      const owner = u.owner;
      for (const o of this.units) {
        if (o.owner === owner && o !== u) { o.health = 0; o.count = 0; }
        if (UNIT_TYPES[o.typeId].capturable && o.owner === owner) { o.owner = -1; o.health = 0; }
      }
      const pl = this.player(owner);
      if (pl) pl.alive = false;
    }
    this.emit('onDestroy', u, killer);
    if (this.mode && this.mode.flag === u) this.emit('onFlagLost', u.owner);
  }

  // ---- commands ----
  applyCommand(frame) { return Commander.applyCommand(this, frame); }

  // `start` is an optional tile coordinate pair [tx, ty] used for docked units
  // whose inherited host tile has no render position for their domain.
  hasPathToPosition(unit, x, y, start) {
    const domain = UNIT_TYPES[unit.typeId].domain;
    const fx = start ? start[0] : unit.x;
    const fy = start ? start[1] : unit.y;
    return this.pathfinder.findNeighbor(
      domain, Math.floor(fx), Math.floor(fy), Math.floor(x), Math.floor(y)
    ).valid;
  }

  hasPathToUnit(unit, target) {
    return target ? this.hasPathToPosition(unit, target.x, target.y) : false;
  }

  // UnitCommander.moveUnitToInternal fallback: keep the exact target when the
  // direction field reaches it, otherwise scan back along the line in 0.2 steps.
  findMovePoint(unit, x, y) {
    const domain = UNIT_TYPES[unit.typeId].domain;
    const clamp = (px, py) => this.grid.isCoastTile(Math.floor(px), Math.floor(py))
      ? this.grid.clampPositionToDomain(domain, px, py) : [px, py];
    const targetInBounds = this.grid.inBoundsTile(Math.floor(x), Math.floor(y));
    if (targetInBounds && this.hasPathToPosition(unit, x, y)) return clamp(x, y);

    // A docked unit inherits its host's tile. When that tile has no usable
    // render position for the unit's domain (e.g. ground troops inside a
    // Chinook hovering over water), even a path to its own tile fails and the
    // move order would be rejected. Only in that case path from the nearest
    // passable neighbour of the host; emergeFromHost() places the unit there
    // on the next sim step. A unit docked in a building keeps the host's
    // approach tile via renderPositions and must keep the original fallback.
    let start = null;
    const selfPathOk = this.grid.inBoundsTile(Math.floor(unit.x), Math.floor(unit.y))
      && this.hasPathToPosition(unit, unit.x, unit.y);
    if (unit.hostedIn !== null && !selfPathOk) {
      const host = this.unitById(unit.hostedIn);
      if (host) {
        const hx = Math.floor(host.x), hy = Math.floor(host.y);
        let bestD = Infinity;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = hx + dx, ny = hy + dy;
          if (!this.grid.inBoundsTile(nx, ny) || !this.grid.canDomainEnter(domain, nx, ny)) continue;
          const d = (nx - x) ** 2 + (ny - y) ** 2;
          if (d < bestD) { bestD = d; start = [nx, ny]; }
        }
      }
    }
    if (start && targetInBounds && this.hasPathToPosition(unit, x, y, start)) return clamp(x, y);

    const sx = start ? start[0] + 0.5 : unit.x;
    const sy = start ? start[1] + 0.5 : unit.y;
    const vx = x - sx, vy = y - sy;
    const dist = Math.hypot(vx, vy);
    if (dist === 0) return [sx, sy];
    let bestX = sx, bestY = sy, bestDiff = Infinity;
    for (let d = dist + 1.5; d >= 0.2; d -= 0.2) {
      const px = sx + d * vx / dist, py = sy + d * vy / dist;
      if (!this.grid.inBoundsTile(Math.floor(px), Math.floor(py))) continue;
      if (!this.grid.canDomainEnter(domain, Math.floor(px), Math.floor(py))) continue;
      if (!this.hasPathToPosition(unit, px, py, start)) continue;
      const diff = Math.abs(d - dist);
      if (diff < bestDiff) { bestDiff = diff; bestX = px; bestY = py; }
    }
    if (bestDiff === Infinity && unit.hostedIn !== null) return null;
    return clamp(bestX, bestY);
  }

  findReachablePoint(unit, x, y) { return this.findMovePoint(unit, x, y); }

  moveUnitTo(unitId, x, y) {
    const u = this.unitById(unitId);
    if (!u) return false;
    const player = this.player(u.owner);
    return player ? Commander.moveUnitToInternal(this, player, u, x, y, false) : false;
  }

  setRallyPoint(buildingId, x, y) {
    const b = this.unitById(buildingId);
    if (!b) return false;
    const player = this.player(b.owner);
    return player ? Commander.setRallyPoint(this, player, b, x, y) : false;
  }

  buildUnit(buildingId, typeId) {
    const b = this.unitById(buildingId);
    if (!b || this.isDestroyed(b)) return false;
    const bt = UNIT_TYPES[b.typeId];
    const t = UNIT_TYPES[typeId];
    if (!t || bt.producedBy.indexOf(typeId) < 0) return false;
    const pl = this.player(b.owner);
    if (!pl || pl.resources < t.cost) return false;
    if (b.subUnits.length >= bt.capacity) return false;
    // create hosted unit with count = cost (port of addHostedUnit)
    const u = this.spawn(typeId, b.x, b.y, b.owner, b.angle);
    u.hostedIn = b.id;
    u.count = t.cost;
    b.subUnits.push(u.id);
    pl.resources -= t.cost;
    return u.id;
  }

  periodicPoint2() {
    // WorldSimulator.java:820-861: production advance (garrison healing lives
    // in stepUnit's docked branch). Only the FIRST unfinished sub-unit of each
    // host advances per 0.2s tick - Java breaks out of the loop - so a base
    // builds its queue one unit at a time instead of all at once.
    for (const b of this.units) {
      if (b.hostedIn !== null || this.isDestroyed(b)) continue;
      const bt = UNIT_TYPES[b.typeId];
      if (bt.speed !== 0) continue;
      for (const sid of b.subUnits) {
        const s = this.unitById(sid);
        if (!s || s.count <= 0 || this.isDestroyed(s)) continue;
        s.count = Math.max(0, s.count - PRODUCTION_STEP);
        // onUnitConstructed() only announces completion: the unit stays docked
        // in its building-panel slot until the player orders it onto the map.
        if (s.count === 0) this.emit('onConstruct', s, b);
        break;
      }
    }
  }

  periodicIncome() {
    for (const pl of this.players) {
      if (!pl.alive) continue;
      let buildings = 0;
      for (const u of this.units) {
        if (u.owner === pl.id && !this.isDestroyed(u) && UNIT_TYPES[u.typeId].building) buildings++;
      }
      pl.resources += buildings * pl.income;
    }
  }

  updateFogOfWar(player) {
    const fow = player.fogOfWar;
    if (player.fog) fow.setAllVisible(0);
    if (!player.explore && !player.fog) return;
    for (const u of this.units) {
      const owner = this.player(u.owner);
      const friendly = u.owner === player.id
        || (player.team != null && owner && owner.team === player.team);
      if (!friendly) continue;
      const r = UNIT_TYPES[u.typeId].vision || 0;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) === r && Math.abs(dy) === r) continue;
          const tx = Math.floor(u.x) + dx, ty = Math.floor(u.y) + dy;
          if (!this.grid.inBoundsTile(tx, ty)) continue;
          fow.setExplored(tx, ty, 1);
          fow.setVisible(tx, ty, 1);
        }
      }
    }
  }

  isUnitVisible(player, unit) {
    if (!player || !player.fogOfWar) return true;
    const fow = player.fogOfWar;
    if (!fow.isPositionExplored(unit.x, unit.y)) return false;
    return UNIT_TYPES[unit.typeId].speed === 0 || fow.isPositionVisible(unit.x, unit.y);
  }

  hasTeams() {
    return this.players.length > 0 && this.players[0].team != null;
  }

  activeSideCount() {
    if (this.hasTeams()) {
      const teams = new Set();
      for (const pl of this.players) {
        if (pl.alive && pl.team != null) teams.add(pl.team);
      }
      return teams.size;
    }
    return this.players.filter(pl => pl.alive).length;
  }

  checkElimination() {
    for (const pl of this.players) {
      if (!pl.alive) continue;
      const any = this.units.some(u => u.owner === pl.id && !this.isDestroyed(u));
      if (!any) { pl.alive = false; pl.resources = 0; }
    }
  }

  checkVictory() {
    if (this.gameOver || !this.mode || !this.mode.isGameOver()) return;
    const winners = this.mode.getPlayers();
    const winnerIds = winners.map(p => p.id);
    const winner = winners[0] || null;
    this.gameOver = {
      winnerIds,
      winnerId: winner ? winner.id : -1,
      winnerTeam: winner ? winner.team : null,
      reason: this.mode.gameOverReason(),
    };
  }
}

const TerrainNeighbors = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

module.exports = {
  World, DT, TICK_RATE, TerrainNeighbors, DIFFICULTY_LEVELS, normalizeDifficulty,
  RANDOM_MAP_SIZES, RANDOM_SCENARIOS, RANDOM_NATIONS, createRandomMap,
};
