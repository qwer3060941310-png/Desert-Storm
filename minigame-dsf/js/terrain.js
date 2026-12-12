// JS port of world/TerrainGrid.java: four-corner land/water model + domain passability.
// Coordinates are tile centers (x+0.5, y+0.5); corners are at integer coordinates.
const { Domain } = require('./data.js');

class TerrainGrid {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.gw = width + 1;
    this.gh = height + 1;
    // true = land corner; false = water corner (matches Java blockedGrid semantics:
    // Java stores "blocked", here we store "land" directly for clarity).
    this.land = new Uint8Array(this.gw * this.gh);
    // per-cell static site terrain id (-1 none) and variant index
    this.site = new Int16Array(width * height).fill(-1);
    this.siteVariant = new Int16Array(width * height).fill(0);
    // GridCell.unit: only immobile units occupy a cell (World.spawnUnit).
    // staticUnitType / staticUnitDir let the pathfinder redirect a blocked tile
    // to the building's approach tile (TerrainGrid.buildTerrainWithPathFinder).
    this.staticUnit = new Uint8Array(width * height);
    this.staticUnitType = new Int16Array(width * height).fill(-1);
    this.staticUnitDir = new Int8Array(width * height).fill(-1);
    // per-cell list of dynamic units (ids), filled by world
    this.cellUnits = new Array(width * height);
    for (let i = 0; i < this.cellUnits.length; i++) this.cellUnits[i] = [];
  }

  idx(x, y) { return y * this.width + x; }
  cornerIdx(x, y) { return y * this.gw + x; }

  setCornerLand(x, y, isLand) {
    if (x < 0 || y < 0 || x >= this.gw || y >= this.gh) return;
    this.land[this.cornerIdx(x, y)] = isLand ? 1 : 0;
  }
  isCornerLand(x, y) {
    if (x < 0 || y < 0 || x >= this.gw || y >= this.gh) return false;
    return this.land[this.cornerIdx(x, y)] === 1;
  }

  // Four corners of tile (x,y): (x,y) (x+1,y) (x+1,y+1) (x,y+1)
  // Java GameScreen: mask = (isCornerLand?0:1) + ... ; bit=1 means WATER.
  cornerMask(x, y) {
    let m = 0;
    if (!this.isCornerLand(x, y)) m |= 1;
    if (!this.isCornerLand(x + 1, y)) m |= 2;
    if (!this.isCornerLand(x + 1, y + 1)) m |= 4;
    if (!this.isCornerLand(x, y + 1)) m |= 8;
    return m;
  }
  // mask 0 = all four corners land (no water bits); mask 15 = all water.
  isAllLandTile(x, y) { return this.cornerMask(x, y) === 0; }
  isAllWaterTile(x, y) { return this.cornerMask(x, y) === 0b1111; }
  isCoastTile(x, y) {
    const m = this.cornerMask(x, y);
    return m !== 0 && m !== 0b1111;
  }

  // TerrainGrid.isLandAtPoint: bilinear corner test used by torpedo grounding.
  isLandAtPoint(fx, fy) {
    const tx = Math.floor(fx), ty = Math.floor(fy);
    const lx = fx - tx, ly = fy - ty;
    const c00 = this.isCornerLand(tx, ty) ? 1 : 0;
    const c10 = this.isCornerLand(tx + 1, ty) ? 1 : 0;
    const c01 = this.isCornerLand(tx, ty + 1) ? 1 : 0;
    const c11 = this.isCornerLand(tx + 1, ty + 1) ? 1 : 0;
    return c00 * (1 - lx) * (1 - ly) + c10 * lx * (1 - ly)
      + c01 * (1 - lx) * ly + c11 * lx * ly >= 0.5;
  }

  inBoundsTile(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }

  // GridCell.isBlocked(): ANY site (cliff, mountain, flora, bridge, ...) or an
  // immobile unit on the tile blocks it. Sites are painted by the .world parser;
  // static units are registered by World.spawn(). There is no per-terrain-type
  // passability rule in the original: all 12 TerrainType sites block equally.
  isCellBlocked(x, y) {
    if (!this.inBoundsTile(x, y)) return false;
    const at = this.idx(x, y);
    return this.site[at] >= 0 || this.staticUnit[at] === 1;
  }
  setStaticUnit(x, y, on, typeId = -1, dir = -1) {
    if (!this.inBoundsTile(x, y)) return;
    const at = this.idx(x, y);
    this.staticUnit[at] = on ? 1 : 0;
    this.staticUnitType[at] = on ? typeId : -1;
    this.staticUnitDir[at] = on ? dir : -1;
  }

  // TerrainGrid.canDomainEnter(): Air ignores everything, Amphibian ignores the
  // land/water split, Ground needs at least one land corner, Water at least one
  // water corner. Coast tiles (mixed corners) are enterable by both, but the
  // position is clamped to the correct side by clampPositionToDomain().
  canDomainEnter(domain, x, y) {
    if (!this.inBoundsTile(x, y)) return false;
    if (domain === Domain.Air) return true;
    if (this.isCellBlocked(x, y)) return false;
    if (domain === Domain.Ground) return !this.isAllWaterTile(x, y);
    if (domain === Domain.Water) return !this.isAllLandTile(x, y);
    return true; // Amphibian
  }

  // TerrainGrid.canDomainMoveBetween: corner-level passability for one edge of
  // the direction-field graph. Java's blockedGrid true == land == our land array.
  canDomainMoveBetween(domain, x, y, nx, ny) {
    if (!this.canDomainEnter(domain, nx, ny)) return false;
    const dx = nx - x, dy = ny - y;
    if (dx !== 0 && dy !== 0) {
      if (!this.canDomainEnter(domain, x + dx, y)) return false;
      if (!this.canDomainEnter(domain, x, y + dy)) return false;
    }
    const corner = (cx, cy) => this.isCornerLand(cx, cy);
    if (domain === Domain.Ground) {
      if (y === ny) {
        if (x === nx) return true;
        if (x < nx) return corner(nx, y) || corner(nx, y + 1);
        return corner(x, y) || corner(x, y + 1);
      }
      if (x === nx) {
        if (y < ny) return corner(x, ny) || corner(x + 1, ny);
        return corner(x, y) || corner(x + 1, y);
      }
      if (x < nx) return y < ny ? corner(nx, ny) : corner(nx, y);
      return y < ny ? corner(x, ny) : corner(x, y);
    }
    if (domain === Domain.Water) {
      if (y === ny) {
        if (x === nx) return true;
        if (x < nx) return !corner(nx, y) || !corner(nx, y + 1);
        return !corner(x, y) || !corner(x, y + 1);
      }
      if (x === nx) {
        if (y < ny) return !corner(x, ny) || !corner(x + 1, ny);
        return !corner(x, y) || !corner(x + 1, y);
      }
      if (x < nx) return y < ny ? !corner(nx, ny) : !corner(nx, y);
      return y < ny ? !corner(x, ny) : !corner(x, y);
    }
    return true;
  }

  // Movement cost: orthogonal 10000, diagonal 14142 (scaled /10000 -> 1 / 1.4142)
  static edgeCost(dx, dy) { return (dx !== 0 && dy !== 0) ? 1.4142 : 1.0; }

  // TerrainGrid.clampPositionToDomain(): coast tiles are clamped against the
  // nearest wet/dry corner geometry. Ground uses the land mask, Water the water
  // mask; both share the same switch on the four corner bits.
  clampPositionToDomain(domain, fx, fy) {
    let mask;
    if (domain === Domain.Ground) mask = ~this.cornerMask(Math.floor(fx), Math.floor(fy)) & 15;
    else if (domain === Domain.Water) mask = this.cornerMask(Math.floor(fx), Math.floor(fy));
    else return [fx, fy];
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = x0 + 1, y1 = y0 + 1;
    // Radial clamp about a corner, radius 0.25 when outside / 0.75 when inside.
    const radial = (cx, cy, radius, outside) => {
      const dx = fx - cx, dy = fy - cy;
      const d2 = dx * dx + dy * dy;
      const limit = radius * radius;
      if (outside ? d2 <= limit : d2 >= limit) return;
      const d = Math.sqrt(d2);
      fx = cx + dx * radius / d;
      fy = cy + dy * radius / d;
    };
    switch (mask) {
      case 1: radial(x0, y0, 0.25, true); break;
      case 2: radial(x1, y0, 0.25, true); break;
      case 3: if (fy - y0 > 0.25) fy = y0 + 0.25; break;
      case 4: radial(x1, y1, 0.25, true); break;
      case 6: if (x1 - fx > 0.25) fx = x1 - 0.25; break;
      case 7: radial(x0, y1, 0.75, false); break;
      case 8: radial(x0, y1, 0.25, true); break;
      case 9: if (fx - x0 > 0.25) fx = x0 + 0.25; break;
      case 11: radial(x1, y1, 0.75, false); break;
      case 12: if (y1 - fy > 0.25) fy = y1 - 0.25; break;
      case 13: radial(x1, y0, 0.75, false); break;
      case 14: radial(x0, y0, 0.75, false); break;
      default: break;
    }
    return [fx, fy];
  }

  // 8-neighbor list
  static neighbors() {
    const out = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        out.push([dx, dy]);
      }
    }
    return out;
  }
}
TerrainGrid.NEIGHBORS = TerrainGrid.neighbors();

module.exports = { TerrainGrid };
