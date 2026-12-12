// Port of world/DirectionFieldPathFinder.java + TerrainGrid.findNeighbor().
// The Java build() precomputes a W*H*W*H byte field for every possible target.
// We compute the same Dijkstra field for a target on demand and cache it,
// which is identical for queries but avoids a multi-MB allocation at load time.
const { Domain, UNIT_TYPES, DIRECTIONS } = require('./data.js');

const INT_MAX = 0x7fffffff;
const ORTHOGONAL_COST = 10000;
const DIAGONAL_COST = 14142;
const NEIGHBOR_TABLE = new Array(16).fill(null);

function neighborIndex(dx, dy) { return ((dy + 1) << 2) + (dx + 2); }
function makeNeighbor(dx, dy, valid) {
  return {
    index: valid ? neighborIndex(dx, dy) : 0,
    dx, dy,
    edgeOffsetX: dx === -1 ? 0.1 : dx === 1 ? 0.9 : 0.5,
    edgeOffsetY: dy === -1 ? 0.1 : dy === 1 ? 0.9 : 0.5,
    valid,
  };
}
NEIGHBOR_TABLE[0] = makeNeighbor(INT_MAX, INT_MAX, false); // Neighbor.None
for (let dy = -1; dy <= 1; dy++) {
  for (let dx = -1; dx <= 1; dx++) {
    NEIGHBOR_TABLE[neighborIndex(dx, dy)] = makeNeighbor(dx, dy, true);
  }
}
function neighborFromDelta(dx, dy) {
  if (dx < -1 || dx > 1 || dy < -1 || dy > 1) return NEIGHBOR_TABLE[0];
  return NEIGHBOR_TABLE[neighborIndex(dx, dy)] || NEIGHBOR_TABLE[0];
}
function maskBit(dx, dy) { return 1 << (((dy + 1) << 2) + (dx + 1)); }

class DirectionFieldPathFinder {
  constructor(grid, width, height) {
    this.grid = grid;
    this.width = width;
    this.height = height;
    this.fields = new Map();
    // TerrainGrid.buildTerrainWithPathFinder(): renderPositions / renderPositionsAlt.
    // A tile blocked by a site has no render position; a tile occupied by an
    // immobile unit is redirected to the neighbouring approach tile chosen by
    // the building's facing (and its producedBy domain for water buildings).
    this.renderPositions = new Array(width * height);
    this.renderPositionsAlt = new Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = this.idx(x, y);
        this.renderPositions[at] = this.renderPositionFor(Domain.Ground, x, y);
        this.renderPositionsAlt[at] = this.renderPositionFor(Domain.Water, x, y);
      }
    }
    this.tileRenderLists = null; // lazily built: needs Ground direction queries
  }

  idx(x, y) { return y * this.width + x; }
  inTile(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }

  renderPositionFor(domain, x, y) {
    if (this.grid.canDomainEnter(domain, x, y)) return [x, y];
    const at = this.idx(x, y);
    const typeId = this.grid.staticUnitType[at];
    if (typeId === undefined || typeId < 0) return null;
    const t = UNIT_TYPES[typeId];
    const waterProducer = t.producedBy.some(id => UNIT_TYPES[id].domain === Domain.Water);
    // Shipyards (producedBy hasDomain Water) use the opposite facing for the
    // ground field, and only they get a water-side approach tile.
    if (domain === Domain.Water && !waterProducer) return null;
    const facing = this.grid.staticUnitDir[at];
    if (facing === undefined || facing < 0) return null;
    const dir = DIRECTIONS[domain === Domain.Water || !waterProducer ? facing : ((facing + 4) & 7)];
    const nx = x + dir.dx, ny = y + dir.dy;
    return this.inTile(nx, ny) ? [nx, ny] : null;
  }

  // TerrainGrid.buildTerrainWithPathFinder(): for every ground render position,
  // collect reachable coast tiles in expanding square rings (max 12 per ring).
  buildSurroundingTiles() {
    if (this.tileRenderLists) return;
    const maxDim = Math.max(this.height, this.width);
    const lists = new Array(this.width * this.height).fill(null);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const start = this.renderPositions[this.idx(x, y)];
        if (!start) continue;
        const list = [];
        for (let ring = 1; ring < maxDim; ring++) {
          const right = ring << 1, down = ring << 2, left = right + down, perimeter = ring << 3;
          let cx = x - ring, cy = y - ring;
          for (let step = 0; step < perimeter; step++) {
            if (cx >= 0 && cx < this.width && cy >= 0 && cy < this.height
                && this.grid.isCoastTile(cx, cy)
                && this.grid.canDomainEnter(Domain.Ground, cx, cy)
                && this.findNeighbor(Domain.Ground, start[0], start[1], cx, cy).valid) {
              list.push([cx, cy]);
              if (list.length >= 12) break;
            }
            if (step < right) cx++;
            else if (step < down) cy++;
            else if (step < left) cx--;
            else cy--;
          }
        }
        if (list.length > 0) lists[this.idx(x, y)] = list;
      }
    }
    this.tileRenderLists = lists;
  }

  getSurroundingTiles(pos) {
    this.buildSurroundingTiles();
    if (!pos || !this.inTile(pos[0], pos[1])) return null;
    return this.tileRenderLists[this.idx(pos[0], pos[1])];
  }

  // TerrainGrid.getNearestSurroundingTile(): nearest coast render tile to `toward`.
  getNearestSurroundingTile(pos, toward) {
    const list = this.getSurroundingTiles(pos);
    if (!list) return null;
    const dist = (p) => (p[0] - toward[0]) ** 2 + (p[1] - toward[1]) ** 2;
    let best = list[0], bestDist = dist(best);
    for (let i = 1; i < list.length; i++) {
      const d = dist(list[i]);
      if (d < bestDist) { bestDist = d; best = list[i]; }
    }
    return best;
  }

  // Ground/Water flow field: for each tile, the neighbor with lower Dijkstra cost
  // toward the source (target) tile. Neighbor index 0 means unreachable.
  field(domain, tx, ty) {
    if (domain !== Domain.Ground && domain !== Domain.Water) return null;
    const key = `${domain}:${tx}:${ty}`;
    const cached = this.fields.get(key);
    if (cached) return cached;
    const N = this.width * this.height;
    const result = { directions: new Uint8Array(N), costs: new Int32Array(N) };
    result.directions.fill(0);
    result.costs.fill(INT_MAX);
    this.fields.set(key, result);
    if (!this.inTile(tx, ty) || !this.grid.canDomainEnter(domain, tx, ty)) return result;

    // sArray: 3x3 passability bitmask per tile, built from canDomainMoveBetween.
    const links = new Uint16Array(N);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let bits = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (this.grid.canDomainMoveBetween(domain, x, y, x + dx, y + dy)) bits |= maskBit(dx, dy);
          }
        }
        links[this.idx(x, y)] = bits;
      }
    }

    const costs = result.costs;
    const source = this.idx(tx, ty);
    costs[source] = 0;
    const queue = [];
    const inQueue = new Uint8Array(N);
    const settled = new Uint8Array(N);
    const insert = (node) => {
      let at = 0;
      while (at < queue.length && costs[queue[at]] < costs[node]) at++;
      queue.splice(at, 0, node);
      inQueue[node] = 1;
    };
    const remove = (node) => {
      const at = queue.indexOf(node);
      if (at >= 0) queue.splice(at, 1);
    };
    insert(source);
    while (queue.length > 0) {
      const current = queue[0];
      queue.shift();
      inQueue[current] = 0;
      settled[current] = 1;
      const cx = current % this.width, cy = Math.floor(current / this.width);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx, ny = cy + dy;
          if (!this.inTile(nx, ny) || !(links[current] & maskBit(dx, dy))) continue;
          const next = this.idx(nx, ny);
          const candidate = costs[current] + (dx !== 0 && dy !== 0 ? DIAGONAL_COST : ORTHOGONAL_COST);
          let queued, done;
          if (candidate < costs[next]) {
            if (inQueue[next]) { remove(next); inQueue[next] = 0; }
            else if (settled[next]) settled[next] = 0;
            queued = false; done = false;
          } else {
            queued = !!inQueue[next];
            done = !queued ? !!settled[next] : false;
          }
          if (!queued && !done) {
            costs[next] = candidate;
            insert(next);
            inQueue[next] = 1;
          }
        }
      }
    }

    const directions = result.directions;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const at = this.idx(x, y);
        const cost = costs[at];
        if (cost === INT_MAX) { directions[at] = 0; continue; }
        let best = cost, bestX = x, bestY = y;
        const linksHere = links[at];
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx, ny = y + dy;
            if (!this.inTile(nx, ny) || !(linksHere & maskBit(dx, dy))) continue;
            const c = costs[this.idx(nx, ny)];
            if (c < best) { best = c; bestX = nx; bestY = ny; }
          }
        }
        directions[at] = neighborFromDelta(Math.sign(bestX - x), Math.sign(bestY - y)).index;
      }
    }
    return result;
  }

  findDirection(domain, fromX, fromY, toX, toY) {
    if (domain === Domain.Ground || domain === Domain.Water) {
      const f = this.field(domain, toX, toY);
      return NEIGHBOR_TABLE[f.directions[this.idx(fromX, fromY)]] || NEIGHBOR_TABLE[0];
    }
    if (domain === Domain.Amphibian) {
      const ground = this.findDirection(Domain.Ground, fromX, fromY, toX, toY);
      return ground.valid ? ground : this.findDirection(Domain.Water, fromX, fromY, toX, toY);
    }
    // Domain.Air: direction field is not used; direct delta to the target.
    return neighborFromDelta(Math.sign(toX - fromX), Math.sign(toY - fromY));
  }

  renderPosition(domain, x, y) {
    if (!this.inTile(x, y)) return null;
    if (domain === Domain.Ground) return this.renderPositions[this.idx(x, y)];
    if (domain === Domain.Water) return this.renderPositionsAlt[this.idx(x, y)];
    if (domain === Domain.Amphibian) {
      return this.grid.isAllLandTile(x, y)
        ? this.renderPositions[this.idx(x, y)]
        : this.renderPositionsAlt[this.idx(x, y)];
    }
    return [x, y];
  }

  // TerrainGrid.findNeighbor: map coast positions onto their land/water render tile.
  findNeighbor(domain, fromX, fromY, toX, toY) {
    const fx = Math.floor(fromX), fy = Math.floor(fromY);
    const tx = Math.floor(toX), ty = Math.floor(toY);
    if (!this.inTile(fx, fy) || !this.inTile(tx, ty)) return NEIGHBOR_TABLE[0];
    let start, goal;
    switch (domain) {
      case Domain.Ground:
        start = this.renderPositions[this.idx(fx, fy)];
        goal = this.renderPositions[this.idx(tx, ty)];
        break;
      case Domain.Water:
        start = this.renderPositionsAlt[this.idx(fx, fy)];
        goal = this.renderPositionsAlt[this.idx(tx, ty)];
        break;
      case Domain.Amphibian:
        start = this.grid.isAllLandTile(fx, fy)
          ? this.renderPositions[this.idx(fx, fy)]
          : this.renderPositionsAlt[this.idx(fx, fy)];
        goal = this.grid.isAllLandTile(tx, ty)
          ? this.renderPositions[this.idx(tx, ty)]
          : this.renderPositionsAlt[this.idx(tx, ty)];
        break;
      default:
        start = [fx, fy];
        goal = [tx, ty];
    }
    if (!start || !goal) return NEIGHBOR_TABLE[0];
    const fromRenderTile = (start[0] === fx && start[1] === fy);
    let neighbor = this.findDirection(domain, start[0], start[1], goal[0], goal[1]);
    if (!neighbor.valid) {
      // Amphibian fallback: aim at the nearest reachable coast tile instead.
      if (domain !== Domain.Amphibian) return NEIGHBOR_TABLE[0];
      const alt = this.grid.isAllLandTile(start[0], start[1])
        ? this.getNearestSurroundingTile(start, goal)
        : this.getNearestSurroundingTile(goal, goal);
      if (!alt) return NEIGHBOR_TABLE[0];
      neighbor = this.findDirection(domain, start[0], start[1], alt[0], alt[1]);
      if (!neighbor.valid) return NEIGHBOR_TABLE[0];
    }
    return fromRenderTile ? neighbor : neighborFromDelta(start[0] - fx, start[1] - fy);
  }

  // TerrainGrid.findReachableNeighbor: walk the line back until a path exists.
  findReachableNeighbor(domain, fromX, fromY, toX, toY) {
    const direct = this.findNeighbor(domain, fromX, fromY, toX, toY);
    if (direct.valid) return direct;
    const dx = toX - fromX, dy = toY - fromY;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return NEIGHBOR_TABLE[0];
    for (let d = dist - 0.5; d >= 0.5; d -= 0.5) {
      const px = fromX + d * dx / dist;
      const py = fromY + d * dy / dist;
      const neighbor = this.findNeighbor(domain, fromX, fromY, px, py);
      if (neighbor.valid) return neighbor;
    }
    return NEIGHBOR_TABLE[0];
  }
}

module.exports = {
  DirectionFieldPathFinder, NEIGHBOR_TABLE, neighborFromDelta, neighborIndex,
  ORTHOGONAL_COST, DIAGONAL_COST,
};
