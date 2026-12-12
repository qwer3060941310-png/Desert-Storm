// JS port of io/WorldSerializer.load() header/map parsing for .world text maps.
// Reads the embedded map module's `lines` array (Latin-1 decoded).
const { CODE_TO_ID, TERRAIN_BY_CODE } = require('./data.js');
const { TerrainGrid } = require('./terrain.js');

const PIPE = 0xA6; // the byte 0xA6 renders as the vertical grid separator

function parseWorld(mapModule) {
  const lines = mapModule.lines || [];
  const ruleset = (lines[0] || '').slice(0, 3).toLowerCase(); // 'dsf'
  const out = {
    ruleset,
    width: 0, height: 0,
    name: '', info: '', goal: 'SUPREMACY', goalSpec: 'SUPREMACY', goalArgs: [], timeLimit: 0,
    nations: [], // {id, nation, team, money, income, fog, explore, delay}
    unitsOverride: {}, // 'B2' -> {typeId, cargo:[], angle}
    sites: [], // {x,y,terrainId,variant}
    units: [], // {x,y,typeId,owner}
    grid: null,
  };

  let section = '';
  const gridLines = [];
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    const t = line.trim();
    if (t === '' || t.startsWith('#') || raw.startsWith('  ')) continue;
    if (/^[a-z]+:$/.test(t)) { section = t.slice(0, -1); continue; }
    const eq = t.indexOf('=');

    if (section === 'setup') {
      if (eq < 0) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim();
      if (k === 'size') {
        const m = v.match(/(\d+)\s*[xX]\s*(\d+)/);
        if (m) { out.width = +m[1]; out.height = +m[2]; }
      } else if (k === 'name') out.name = v;
      else if (k === 'info') out.info = v;
      else if (k === 'goal') {
        out.goalSpec = v;
        out.goal = v.split('(')[0].trim().toUpperCase();
        const inner = v.match(/\(([^)]*)\)/);
        out.goalArgs = inner ? inner[1].split(',').map(s => s.trim()) : [];
      } else if (k === 'time_limit') out.timeLimit = parseInt(v, 10) || 0;
    } else if (section === 'nations') {
      if (eq < 0) continue;
      const id = parseInt(t.slice(0, eq).trim(), 10);
      const parts = t.slice(eq + 1).trim().split(/\s+/);
      if (isNaN(id) || parts.length < 7) continue;
      out.nations.push({
        id, nation: parts[0], team: parts[1] === 'N/A' ? null : parts[1], money: +parts[2], income: +parts[3],
        fog: parts[4] === 'YES', explore: parts[5] === 'YES', delay: +parts[6] || 0,
      });
    } else if (section === 'units') {
      if (eq < 0) continue;
      const key = t.slice(0, eq).trim();
      const val = t.slice(eq + 1).trim();
      // e.g. B2 = BASE_STATION(BATTLE_TANK, ARTILLERY)-000
      const typeName = val.split('(')[0].trim();
      const cargoM = val.match(/\(([^)]*)\)/);
      const angleM = val.match(/-(\d{3})$/);
      const typeId = nameToId(typeName);
      out.unitsOverride[key] = {
        typeId,
        cargo: cargoM ? cargoM[1].split(',').map(s => nameToId(s.trim())).filter(n => n >= 0) : [],
        angle: angleM ? +angleM[1] : 0,
      };
    } else if (section === 'map') {
      // Keep only data rows (start with 'x', ' ', '-', '+', '#', or 0xA6), skip comments.
      if (t.startsWith('#')) continue;
      if (/^[a-z]+:/.test(t)) continue;
      gridLines.push(line);
    }
  }

  // Parse grid: alternating corner rows (even index) and content rows (odd index).
  // Each cell occupies 4 characters. Corner at char 4*x; content chars 4x+1..4x+3.
  const W = out.width, H = out.height;
  out.grid = new TerrainGrid(W, H);
  for (let row = 0; row < gridLines.length; row++) {
    const line = gridLines[row];
    const n = row >> 1; // tile row index
    if (n >= H + 1) break;
    if ((row & 1) === 0) {
      // Corner row: n in 0..H
      for (let x = 0; x <= W; x++) {
        const c = line.charAt(4 * x);
        out.grid.setCornerLand(x, n, c !== ' ' && c !== '\u0000');
      }
    } else {
      // Content row: n in 0..H-1
      if (n >= H) continue;
      for (let x = 0; x < W; x++) {
        const c1 = line.charAt(4 * x + 1);
        const c2 = line.charAt(4 * x + 2);
        const c3 = line.charAt(4 * x + 3);
        if (c1 === ' ' || c1 === '') {
          // terrain site
          const tt = TERRAIN_BY_CODE[c2];
          if (tt) out.sites.push({ x, y: n, terrainId: tt.id, variant: variantOf(c3, tt.variants) });
        } else {
          // WorldSerializer dispatch: first check two-char override key (c1,c2),
          // else type = single char c1 (paintUnit), c2 = facing/cargo index.
          let typeId = -1;
          let angle = 0;
          let cargo = [];
          const key2 = c1 + c2;
          const ov = out.unitsOverride[key2];
          if (ov && ov.typeId >= 0) {
            typeId = ov.typeId;
            angle = ov.angle;
            cargo = ov.cargo;
          } else if (CODE_TO_ID[c1] !== undefined) {
            typeId = CODE_TO_ID[c1];
            // facing index from c2: i13 = digit or A-Z, n = i13%4, angle=(n-1)*pi/2
            let i13 = 0;
            const cc = c2.charCodeAt(0);
            if (cc >= 48 && cc <= 57) i13 = cc - 48;
            else if (cc >= 65 && cc <= 90) i13 = 10 + cc - 65;
            const facing = i13 % 4;
            angle = (facing - 1) * Math.PI / 2;
          }
          if (typeId >= 0) {
            const owner = c3 === ' ' ? -1 : (c3.charCodeAt(0) - 48);
            out.units.push({ x, y: n, typeId, owner: isNaN(owner) ? -1 : owner, angle, cargo });
          }
        }
      }
    }
  }
  // MapDefinition.paintSite() -> TerrainGrid.setSite(): a site occupies its
  // GridCell and therefore blocks Ground/Water/Amphibian entry (Air ignores it).
  for (const s of out.sites) {
    if (!out.grid.inBoundsTile(s.x, s.y)) continue;
    const at = out.grid.idx(s.x, s.y);
    out.grid.site[at] = s.terrainId;
    out.grid.siteVariant[at] = s.variant;
  }
  return out;
}

function variantOf(ch, variants) {
  if (ch === ' ' || ch === '') return 0;
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return (code - 48) % variants;
  if (code >= 65 && code <= 90) return (10 + code - 65) % variants;
  return 0;
}

function nameToId(name) {
  const map = {
    GENERAL: 0, HUMVEE: 1, BATTLE_TANK: 2, ARTILLERY: 3, MISSILE_TANK: 4,
    '4X4': 5, MECHANIC: 6, TRUCK: 7, FIGHTER_PLANE: 8, HELICOPTER: 9,
    GUNBOAT: 10, SUBMARINE: 11, CRUISER: 12, CHINNOOK: 13, CARRIER: 14,
    TRANSPORT_SHIP: 15, HOVERCRAFT: 16, BASE_STATION: 17, SHIPYARD: 18,
    AIRFIELD: 19, OILFIELD: 20, INFANTRY: 21,
  };
  return map[name] !== undefined ? map[name] : -1;
}

module.exports = { parseWorld };
