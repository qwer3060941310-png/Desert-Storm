// Canvas 2D isometric renderer using the ORIGINAL textures + frame configs.
// Projection, tile UV selection (mask+hash), unit frames and draw order mirror
// app/support/IsoMathHelper.java and screen/GameScreen.java.
const { UNIT_TYPES, TERRAIN, TERRAIN_BY_CODE, ID, Layer, Domain, HEALTH_SCALE, Ammo, AMMO } = require('./data.js');
const { progressFrame, timedFrame } = require('./sprites.js');

// GameScreen.java:202 zPixelScale, :2950 volley visibility threshold, and
// world.js EFFECT_TIME (the original EffectTimer counts UP, world.js counts DOWN).
const Z_PIXEL_SCALE = Math.round(64 / Math.sqrt(2));
const VOLLEY_MIN_INTENSITY = 0.35;
const EFFECT_TIME = 1.5;

// Original uses 2:1 isometric: toScreenX(x,y,128)=(x-y)*64, toScreenY(x,y,64)=(x+y)*32.
// So scale=tile width (128); X factor = scale/2, Y factor = scale/4.
const BASE_TILE = 128;
const TEAM_COLORS = ['#3b82f6', '#ef4444', '#eab308', '#a855f7', '#22c55e', '#f97316', '#06b6d4', '#ec4899', '#94a3b8', '#84cc16'];
// DsfRuleset Faction ids -> rows of texture_flags_xxx.png (32px per row).
const FACTION_IDS = {
  USA: 0, AFGHANISTAN: 1, FRANCE: 2, ENGLAND: 3, ITALY: 4,
  SAUDI_ARABIA: 5, IRAQ: 6, IRAN: 7, EGYPT: 8, REBELS: 9,
};

function toScreenX(x, y, scale) { return (x - y) * (scale / 2); }
function toScreenY(x, y, scale) { return (x + y) * (scale / 4); }
function fromScreen(sx, sy, scale) {
  const a = scale / 2, b = scale / 4; // sx=(x-y)*a ; sy=(x+y)*b
  const d = sx / a, s = sy / b;
  return [(s + d) / 2, (s - d) / 2];
}

// Deterministic hash matching java HashUtils.hash(x,y) well enough for stable variants.
function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >> 13)) * 1274126177 | 0;
  return (h ^ (h >> 16)) >>> 0;
}

class Renderer {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = assets;
    this.scale = BASE_TILE;
    this.cameraX = 20;
    this.cameraY = 20;
    // The logical viewport: the projection, the culling and the hit tests
    // work in these pixels. The canvas backing store is the physical size,
    // "logical size x renderScale" (see js/display.js).
    this.viewW = canvas.width || 1280;
    this.viewH = canvas.height || 720;
    this.renderScale = 1;
    this.offsetX = this.viewW / 2;
    this.offsetY = 80;
    this.selected = new Set();
    this.hovered = new Set(); // GameScreen.hoveredUnits: unit under the pointer
    this.targeted = new Set(); // tapped enemy/neutral unit: click feedback marker
    this.buildMode = null;
    this.orderMode = null; // pending unit-panel order (attack/patrol/rally/deploy)
    this.hudBuildTypes = [];
    this._buttonRects = [];
    this._tutorialNextRect = null;
    this.tutorial = null;       // TutorialHintBox (tutorial session only)
    this.sessionMessage = null; // SessionMode victory/defeat message
    this.hud = null;            // original texture_gui.png widget tree
    this.useSprites = false; // flips true once assets ready
    this.renderDetails = true; // UserConfig.isRenderDetails(): timed sprite loops
    this.frameCounter = 0;   // Java GameScreen frame counter (kept for debug)
    // GameScreen.gameTimeMillis: accumulated raw frame delta, independent of
    // the fixed-step world clock. All rendered sprite animation uses this.
    this.gameTimeMillis = 0;
    // GameScreen invalid-click marker: single 0.2s sprite, optionally following
    // the unit that was tapped (world.getGameTime() is world.time here).
    this.clickMarkerUntil = -1;
    this.clickedUnitId = null;
    this.clickMarkerX = 0;
    this.clickMarkerY = 0;
  }

  // The device pixel ratio the frame is rendered with.
  setRenderScale(scale) {
    const s = Number(scale);
    if (!Number.isFinite(s) || s <= 0) return this.renderScale;
    this.renderScale = s;
    this.resize(this.viewW, this.viewH);
    return s;
  }

  resize(w, h) {
    this.viewW = w;
    this.viewH = h;
    this.offsetX = w / 2;
    // The backing store is the physical pixel size. WeChat 7.0.3+ draws the
    // on-screen canvas at exactly this size, so it has to carry the device
    // pixels - a canvas of logical size alone would be stretched by the
    // system and the whole picture would turn soft.
    const s = this.renderScale;
    const cw = Math.max(1, Math.round(w * s));
    const ch = Math.max(1, Math.round(h * s));
    const canvas = this.canvas;
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;
  }

  // Snap a logical coordinate to the drawing grid. At an integer render scale
  // the logical pixel grid already sits on the device grid, so the original
  // rounding is kept and the picture stays the same at every scale. A
  // fractional scale needs the device grid, otherwise the anti-aliased tile
  // edges are resampled and show a seam between the tiles.
  snap(v) { return this.snapTo(this.renderScale, v); }

  snapTo(scale, v) {
    if (!scale || scale === 1 || Number.isInteger(scale)) return Math.round(v);
    return Math.round(v * scale) / scale;
  }

  // Every render scale resamples each anti-aliased diamond separately when
  // tiles are blitted straight to the main canvas, so even integer scales can
  // leave seams where two edges no longer complement. Composite the whole
  // terrain/fog layer at 1x first and scale it once. Devices without an
  // offscreen canvas (the Node test stubs) keep the direct path.
  getLayerCanvas() {
    if (this._layerCanvas === undefined) {
      let canvas = null;
      if (typeof wx !== 'undefined' && wx.createCanvas) canvas = wx.createCanvas();
      else if (typeof document !== 'undefined' && document.createElement) {
        canvas = document.createElement('canvas');
      }
      this._layerCanvas = canvas;
      this._layerCtx = canvas ? canvas.getContext('2d') : null;
    }
    if (!this._layerCtx) return null;
    const s = this.renderScale;
    const w = Math.max(1, Math.round(this.viewW * s));
    const h = Math.max(1, Math.round(this.viewH * s));
    if (this._layerCanvas.width !== w) this._layerCanvas.width = w;
    if (this._layerCanvas.height !== h) this._layerCanvas.height = h;
    this._layerCtx.setTransform(s, 0, 0, s, 0, 0);
    this._layerCtx.clearRect(0, 0, this.viewW, this.viewH);
    this._layerCtx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in this._layerCtx) this._layerCtx.imageSmoothingQuality = 'high';
    return this._layerCtx;
  }

  // Semi-transparent diamond edges leave visible grid lines even when tiles
  // overlap: source-over of two partially transparent edges never reaches
  // alpha 1. Build a one-time copy of the terrain rows where every non-empty
  // edge pixel takes the RGB of the nearest fully opaque pixel. Transparent
  // corners stay transparent; the diamond edges become solid colour.
  getTileAtlas() {
    const img = this.assets && this.assets.images['texture_tiles.png'];
    if (!img || this._tileAtlas !== undefined) return this._tileAtlas || img;
    this._tileAtlas = img;
    if (typeof img.width !== 'number' || typeof img.height !== 'number') return img;
    let canvas = null;
    if (typeof wx !== 'undefined' && wx.createCanvas) canvas = wx.createCanvas();
    else if (typeof document !== 'undefined' && document.createElement) canvas = document.createElement('canvas');
    if (!canvas) return img;
    canvas.width = img.width; canvas.height = img.height;
    const c = canvas.getContext('2d');
    if (!c || !c.getImageData || !c.putImageData) return img;
    c.drawImage(img, 0, 0);
    let data;
    try { data = c.getImageData(0, 0, canvas.width, canvas.height); } catch (e) { return img; }
    const px = data.data, w = canvas.width;
    const rows = Math.min(384, canvas.height);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (px[i + 3] === 0 || px[i + 3] === 255) continue;
        let best = -1, bd = Infinity;
        for (let dy = -3; dy <= 3; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= rows) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const j = (ny * w + nx) * 4;
            if (px[j + 3] !== 255) continue;
            const d = dx * dx + dy * dy;
            if (d < bd) { bd = d; best = j; }
          }
        }
        if (best >= 0) {
          px[i] = px[best]; px[i + 1] = px[best + 1]; px[i + 2] = px[best + 2];
        }
        px[i + 3] = 255;
      }
    }
    c.putImageData(data, 0, 0);
    this._tileAtlas = canvas;
    return canvas;
  }

  worldToScreen(x, y) {
    const sx = toScreenX(x, y, this.scale) - toScreenX(this.cameraX, this.cameraY, this.scale) + this.offsetX;
    const sy = toScreenY(x, y, this.scale) - toScreenY(this.cameraX, this.cameraY, this.scale) + this.offsetY;
    return [sx, sy];
  }
  screenToWorld(sx, sy) {
    const wx = sx - this.offsetX + toScreenX(this.cameraX, this.cameraY, this.scale);
    const wy = sy - this.offsetY + toScreenY(this.cameraX, this.cameraY, this.scale);
    return fromScreen(wx, wy, this.scale);
  }

  render(world) {
    const ctx = this.ctx;
    const W = this.viewW, H = this.viewH;
    const s = this.renderScale;
    // Draw in logical pixels: the context carries the device scale, so the
    // pixels land on the device grid while the projection stays unchanged.
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // The original renders the 1x art with a linear filter (libGDX
    // TextureFilter.Linear); keeping it linear keeps the painted edges smooth
    // instead of turning the sand gradients into blocks.
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W + 1, H + 1);
    // Deep-water colour matches the mask-15 water tile, so any sub-pixel seam
    // between diamonds cannot expose the container behind the canvas.
    ctx.fillStyle = '#159291';
    ctx.fillRect(0, 0, W + 1, H + 1);
    this.useSprites = !!(this.assets && this.assets.ready && this.assets.images['texture_tiles.png']);
    this.frameCounter++;

    const blitLayer = () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this._layerCanvas, 0, 0);
      ctx.restore();
    };
    const layerCtx = this.getLayerCanvas();
    if (layerCtx) {
      this.drawTerrain(world, layerCtx, s);
      blitLayer();
    } else {
      this.drawTerrain(world);
    }
    // GameScreen.render():2326-2336 emits the selection rings and order marks
    // before the base layer queue (:2347, drawSite at :2349). Painting them
    // before drawSites() leaves mountains/trees and buildings covering the
    // decal instead of a white ellipse covering the nearby art.
    this.drawSelectionRings(world);
    this.drawSelectionMarkers(world);
    this.drawSites(world);
    this.drawRallyPointFlags(world);

    const player = world.player(0);
    // GameScreen keeps destroyed units in the base layer queue until their
    // EffectTimer has played out, so they can draw the destruction explosion.
    // Docked units (queued / in production / finished inside a base) live in
    // the building panel's slot grid, not on the map.
    const order = world.units.filter(u => (!world.isDestroyed(u) || u.effects > 0)
      && u.hostedIn === null && world.isUnitVisible(player, u)).slice();
    order.sort((a, b) => {
      const la = UNIT_TYPES[a.typeId].layer, lb = UNIT_TYPES[b.typeId].layer;
      if (la !== lb) return la - lb;
      return (a.x + a.y) - (b.x + b.y);
    });
    // GameScreen.render(): under layer -> torpedoes -> base layer -> other
    // volleys -> upper layer. Volleys must not be drawn before their own layer.
    const drawLayer = (layer) => {
      for (const u of order) if (UNIT_TYPES[u.typeId].layer === layer) this.drawUnit(world, u);
    };
    drawLayer(Layer.Under);
    this.drawVolleys(world, player, true);
    drawLayer(Layer.Base);
    this.drawVolleys(world, player, false);
    drawLayer(Layer.Upper);
    // GameScreen.render() draws the fog/exploration quads (:2405/:2438) AFTER
    // the base/upper layer queues (:2347/:2380), so buildings in explored-but-
    // unseen tiles are darkened together with their terrain. Drawing fog before
    // units left an uncaptured building bright against the dimmed surroundings.
    const fogCtx = this.getLayerCanvas();
    if (fogCtx) {
      this.drawFog(world, fogCtx, s);
      blitLayer();
    } else {
      this.drawFog(world);
    }
    // These are UI decals, not ground rings: paint them over the sprites so
    // the original 0.2s invalid-click marker stays legible on top of the
    // building it targeted. Selected own units/buildings get the ONE original
    // atlas ring from drawSelectionRings() -- no extra procedural ellipse here.
    this.drawClickMarker(world);
    this.drawTargetIndicator(world);
    this.drawSelectionBox();

    if (this.hud) this.hud.draw(world);
    else {
      if (this.useSprites) this.drawMinimapSprites(world); else this.drawMinimap(world);
      this.drawHud(world);
    }
    this.drawTutorial(world);
  }

  // GameScreen.render():2377-2401 takes the selection box from
  // texture_units.png: (336,1232) is a thin white vertical line and
  // (352,1216) a thin white horizontal line. The original also stretches a
  // 10% white fill frame (304,1232) over the middle; skip it so the box only
  // shows its edges and the map stays fully visible underneath. The same
  // coordinates in texture_gui.png are opaque grey - never use that atlas here.
  drawSelectionBox() {
    const g = this.game;
    if (!g || !g.boxSelecting || !g.boxStart || !g.boxEnd) return;
    const ctx = this.ctx;
    const x0 = Math.min(g.boxStart[0], g.boxEnd[0]);
    const x1 = Math.max(g.boxStart[0], g.boxEnd[0]);
    const y0 = Math.min(g.boxStart[1], g.boxEnd[1]);
    const y1 = Math.max(g.boxStart[1], g.boxEnd[1]);
    const w = x1 - x0, h = y1 - y0;
    const atlas = this.assets && this.assets.images['texture_units.png'];
    if (atlas) {
      ctx.drawImage(atlas, 336, 1232, 16, 16, x0 - 8, y0, 16, h);
      ctx.drawImage(atlas, 336, 1232, 16, 16, x0 + w - 8, y0, 16, h);
      ctx.drawImage(atlas, 352, 1216, 16, 16, x0, y0 - 8, w, 16);
      ctx.drawImage(atlas, 352, 1216, 16, 16, x0, y0 + h - 8, w, 16);
    } else {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, y0, w, h);
    }
  }

  // IsoMathHelper: inverse projection of the four viewport corners. Drawing
  // only [0,world.width) x [0,world.height) leaves the area beyond the map as
  // bare container when the camera reaches an edge; out-of-range corners are
  // water, so the same tile loop can extend the ocean across the whole canvas.
  visibleTileBounds() {
    const W = this.viewW, H = this.viewH;
    const p = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => this.screenToWorld(x, y));
    return {
      minX: Math.floor(Math.min(...p.map(c => c[0]))) - 2,
      maxX: Math.ceil(Math.max(...p.map(c => c[0]))) + 2,
      minY: Math.floor(Math.min(...p.map(c => c[1]))) - 2,
      maxY: Math.ceil(Math.max(...p.map(c => c[1]))) + 2,
    };
  }

  // ---- terrain: original draws flush 128x64 RECTANGLES at (toScreenX-64, toScreenY).
  // The tile images themselves carry the diamond shape + transparency, so neighbors
  // tile seamlessly. X uses scale/2, Y uses scale/4 (2:1 isometric). ----
  drawTerrain(world, target, gridScale) {
    const ctx = target || this.ctx;
    const grid = gridScale === undefined ? this.renderScale : gridScale;
    const g = world.grid;
    const s = this.scale;
    const tw = s;       // tile image width  (128 at scale 128)
    const th = s / 2;   // tile image height (64 at scale 128)
    // One device pixel of extra width/height makes the anti-aliased diamond
    // edges overlap instead of leaving a crack at 0.5x zoom. Growing only the
    // far side keeps the tile origin on the device pixel grid.
    const bleed = target ? 1 / grid : 0;
    const tiles = this.getTileAtlas();
    const b = this.visibleTileBounds();
    for (let ty = b.minY; ty <= b.maxY; ty++) {
      for (let tx = b.minX; tx <= b.maxX; tx++) {
        const [sx, sy] = this.worldToScreen(tx, ty); // tile projection point
        // Snap to the device pixel grid: fractional coordinates make Canvas
        // resample the anti-aliased diamond edges, leaving a dark seam
        // between the tiles.
        const dx = this.snapTo(grid, sx - tw / 2), dy = this.snapTo(grid, sy);
        if (dx < -tw || dx > this.viewW + tw || dy < -th || dy > this.viewH + th) continue;
        const mask = g.cornerMask(tx, ty);
        if (this.useSprites) {
          const uv = this.tileUv(mask, tx, ty, g, world);
          ctx.drawImage(tiles, uv.u, uv.v, uv.w, uv.h,
            dx, dy, tw + bleed, th + bleed);
        } else {
          // mask 0 = all land (sand), mask 15 = all water (deep-water teal).
          const fill = mask === 0 ? '#b89b63' : mask === 15 ? '#159291' : '#6b8f6a';
          ctx.fillStyle = fill;
          ctx.fillRect(dx, dy, tw, th);
        }
      }
    }
  }

  // Port of GameScreen.createGlResources tile UV logic (texture_tiles.png 1024x1024).
  tileUv(mask, x, y, g, world) {
    const h = hash2(x, y) >>> 0;
    let u = 0, v = 0, w = 128, hgt = 64;
    // mask bit=1 means WATER (matches Java GameScreen). Texture rows measured:
    // v=256 -> sand/land (mask 0), v=320 -> teal water (mask 15).
    if (mask === 0) { // all land
      v = 256; u = 128 * (h % 6);
    } else if (mask === 15) { // all water
      v = 320; u = 128 * (h % 6);
    } else {
      // coast / partial: columns 0..7 by mask nibble, rows by hash parity
      const m = mask >= 8 ? mask - 8 : mask - 1;
      v = 128 * (h % 2) + (mask >= 8 ? 64 : 0);
      u = 128 * Math.max(0, Math.min(7, m));
    }
    return { u: u % 1024, v: v % 1024, w, h: hgt };
  }

  // GameScreen fog/exploration masks: corner bits 1,2,4,8; UV rows 512/576
  // (fog) and 640/704 (exploration) of texture_tiles.png.
  drawFog(world, target, gridScale) {
    const player = world.player(0);
    if (!player || !player.fogOfWar) return;
    const fow = player.fogOfWar;
    const ctx = target || this.ctx;
    const grid = gridScale === undefined ? this.renderScale : gridScale;
    const tiles = this.assets && this.assets.images['texture_tiles.png'];
    const s = this.scale, tw = s, th = s / 2;
    const bleed = target ? 1 / grid : 0;
    const drawLayer = (isSet, vBase, fill, skip) => {
      const b = this.visibleTileBounds();
      for (let ty = b.minY; ty <= b.maxY; ty++) {
        for (let tx = b.minX; tx <= b.maxX; tx++) {
          if (skip && skip(tx, ty)) continue;
          let mask = 0;
          if (!isSet(tx, ty)) mask |= 1;
          if (!isSet(tx + 1, ty)) mask |= 2;
          if (!isSet(tx + 1, ty + 1)) mask |= 4;
          if (!isSet(tx, ty + 1)) mask |= 8;
          if (mask === 0) continue;
          const [sx, sy] = this.worldToScreen(tx, ty);
          const dx = this.snapTo(grid, sx - tw / 2), dy = this.snapTo(grid, sy);
          if (dx < -tw || dx > this.viewW + tw || dy < -th || dy > this.viewH + th) continue;
          if (this.useSprites && tiles) {
            ctx.drawImage(tiles, 128 * (mask % 8), vBase + (mask >= 8 ? 64 : 0),
              128, 64, dx, dy, tw + bleed, th + bleed);
          } else {
            ctx.fillStyle = fill;
            ctx.fillRect(dx, dy, tw, th);
          }
        }
      }
    };
    // GameScreen.updateFogOfWarGeometry(): a fog quad is masked out (i11=0)
    // when all four corners are unexplored -- those tiles belong to the
    // exploration pass, so drawing fog there too darkens them differently from
    // the surrounding fully-explored-but-unseen terrain.
    const unexplored = (x, y) => !fow.isCornerExplored(x, y) && !fow.isCornerExplored(x + 1, y)
      && !fow.isCornerExplored(x + 1, y + 1) && !fow.isCornerExplored(x, y + 1);
    if (player.fog) drawLayer((x, y) => fow.isCornerVisible(x, y), 512, 'rgba(0,0,0,0.55)', unexplored);
    if (player.explore) drawLayer((x, y) => fow.isCornerExplored(x, y), 640, 'rgba(0,0,0,0.75)');
  }

  drawSites(world) {
    if (!this.useSprites || !this.assets.sites) return;
    const ctx = this.ctx;
    const z = this.scale / BASE_TILE;
    const sites = world.map.sites || [];
    for (const s of sites) {
      const tt = TERRAIN[s.terrainId];
      if (!tt) continue;
      const set = this.assets.sites[tt.key];
      if (!set || !set.items.length) continue;
      const item = set.items[s.variant % set.items.length] || set.items[0];
      const img = this.assets.images['texture_units.png'];
      if (!img) continue;
      const [sx, sy] = this.worldToScreen(s.x + 0.5, s.y + 0.5);
      if (sx < -160 || sx > this.viewW + 160 || sy < -160 || sy > this.viewH + 160) continue;
      const frame = item.extra && item.extra.length ? item.extra[0] : null;
      const u = frame ? frame.u : item.u, v = frame ? frame.v : item.v;
      const w = frame ? frame.w : item.w, h = frame ? frame.h : item.h;
      const ox = frame ? frame.x : item.hx - item.w / 2;
      const oy = frame ? frame.y : item.hy - item.h / 2;
      ctx.drawImage(img, u, v, w, h, sx + ox * z, sy + oy * z, w * z, h * z);
    }
  }

  // GameScreen.drawUnitMoveTargetMarker(): a building's rally point gets an
  // animated 48x80 flag from texture_units.png (8 frames at v=1040), drawn in
  // the base layer queue so it sits under the units. i2 = gameTimeMillis/100.
  drawRallyPointFlags(world) {
    const img = this.assets && this.assets.images['texture_units.png'];
    if (!img) return;
    const z = this.scale / BASE_TILE;
    const frame = Math.floor(this.gameTimeMillis / 100) % 8;
    const player = world.player(0);
    const owner = player ? player.id : 0;
    for (const u of world.units) {
      if (world.isDestroyed(u) || u.owner !== owner || !u.hasMoveTarget) continue;
      const [sx, sy] = this.worldToScreen(u.moveX, u.moveY);
      if (sx < -64 || sx > this.viewW + 64 || sy < -128 || sy > this.viewH + 128) continue;
      this.drawSprite(img, frame * 48, 1040, 48, 80, sx - 4 * z, sy - 70 * z, z);
    }
  }

  // GameScreen.drawSprite: (x, y, u, v, w, h) in world pixels, scaled by cameraZoom.
  drawSprite(img, u, v, w, h, x, y, z) {
    if (!img) return false;
    this.ctx.drawImage(img, u, v, w, h, x, y, w * z, h * z);
    return true;
  }

  // GameScreen.render():2295/2358 - torpedoes go under the base layer, every
  // other ammo type goes between the base and upper layers.
  drawVolleys(world, player, torpedoes) {
    for (const u of world.units) {
      if (!u.volleyActive || !u.volley) continue;
      if ((u.volley.ammo === Ammo.Torpedo) !== torpedoes) continue;
      this.drawVolley(world, u, player);
    }
  }

  // Port of GameScreen.drawVolley():2946. The five AmmoType frame strips are
  // hard-coded in the original renderer (there is no graphic_effect.cfg), so
  // their UVs live here as well. world.js owns the flight/hit state.
  drawVolley(world, unit, player) {
    const v = unit.volley;
    const target = world.unitById(v.targetId);
    if (!target) return;
    const own = player && target.owner === player.id;
    if (!(own || (player && world.isUnitVisible(player, unit)))) return;
    if (!(v.intensity > VOLLEY_MIN_INTENSITY)) return;
    const ammo = AMMO[v.ammo];
    if (!ammo) return;
    const z = this.scale / BASE_TILE;
    const [sx, sy] = this.worldToScreen(v.origin.x, v.origin.y);
    if (sx < -160 || sx > this.viewW + 160 || sy < -200 || sy > this.viewH + 200) return;
    const px = Math.round(sx), py = Math.round(sy);
    const lift = Math.trunc(v.origin.z * Z_PIXEL_SCALE) * z;
    const angle = Math.atan2(v.direction.y, v.direction.x);
    const i11 = (Math.floor(angle * 8 / Math.PI + 0.5) + 18) & 0xF;
    let f;
    switch (v.ammo) {
      case Ammo.Bullets:
        f = { u: 160, v: 1280, w: 16, h: 16, ox: -8, oy: -8 };
        break;
      case Ammo.Shell:
        f = { u: i11 * 16, v: 1152, w: 16, h: 16, ox: -8, oy: -8 };
        break;
      case Ammo.Missile: {
        const pitch = Math.atan2(v.direction.z, Math.hypot(v.direction.x, v.direction.y));
        if (pitch < -0.2) f = { u: i11 * 64, v: 976, w: 64, h: 48, ox: -32, oy: -24 };
        else if (pitch > 0.2) f = { u: i11 * 64, v: 928, w: 64, h: 48, ox: -32, oy: -24 };
        else f = { u: i11 * 64, v: 896, w: 64, h: 32, ox: -32, oy: -16 };
        break;
      }
      case Ammo.Cannonball:
        f = { u: 256 + (Math.floor(this.gameTimeMillis / 25) % 4) * 16, v: 1296, w: 16, h: 16, ox: -8, oy: -8 };
        break;
      case Ammo.Torpedo:
        f = { u: i11 * 64, v: 1328, w: 64, h: 32, ox: -32, oy: -16 };
        break;
      default: return;
    }
    const img = this.assets && this.assets.images['texture_units.png'];
    if (!this.drawSprite(img, f.u, f.v, f.w, f.h, px + f.ox * z, py + f.oy * z - lift, z)) {
      // Subpackage texture missing: still show the shot as a small flash.
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.arc(px, py - lift, Math.max(3, 6 * z), 0, Math.PI * 2);
      ctx.fillStyle = v.ammo === Ammo.Torpedo ? '#93c5fd' : '#fde047';
      ctx.fill();
    }
    // GameScreen.drawVolley():2996 - staggered missile/torpedo exhaust trail.
    if (this.renderDetails && img && ammo.subProjectiles > 0) {
      const stripU = v.ammo === Ammo.Missile ? 0 : 128;
      for (let n = 0; n < ammo.subProjectiles; n++) {
        const p = v.projectiles[n];
        if (!p || !p.active) continue;
        const frame = Math.trunc((world.time - p.launchTime) / ammo.animationDuration * 2);
        if (frame < 0 || frame >= 8) continue;
        const [tx, ty] = this.worldToScreen(p.position.x, p.position.y);
        const tlift = Math.trunc(p.position.z * Z_PIXEL_SCALE) * z;
        this.drawSprite(img, stripU + frame * 16, 1312, 16, 16,
          Math.round(tx) - 8 * z, Math.round(ty) - 8 * z - tlift, z);
      }
    }
  }

  // EffectTimer.getTime() counts UP in Java while world.js counts the 1.5s
  // effect DOWN; converting lets the original frame indices apply unchanged.
  hitEffectElapsed(u) {
    const elapsed = EFFECT_TIME - u.effects;
    return elapsed >= 0 && elapsed < EFFECT_TIME ? elapsed : -1;
  }

  // GameScreen.drawUnitSpriteAndOverlays():2843 - ±1px shake for 0.4s.
  hitShake(elapsed, z) {
    if (elapsed < 0 || elapsed >= 0.4) return 0;
    return (Math.trunc(elapsed * 30) & 1) === 0 ? -z : z;
  }

  // GameScreen.drawUnitSpriteAndOverlays():2911 - eight 80x64 impact frames
  // at (384 + frame*80, 1072), jittered by the low bits of the game time.
  drawHitEffect(world, u, sx, sy, z, elapsed) {
    const frame = Math.floor(15 * elapsed);
    if (frame >= 8) return;
    const img = this.assets && this.assets.images['texture_units.png'];
    const seed = Math.trunc(1000 * (world.time - elapsed)) | 0;
    const ox = ((seed & 0xF) - 8) << 1;
    const oy = (((seed & 0xF0) >> 4) - 8) << 1;
    const lift = Math.trunc(UNIT_TYPES[u.typeId].moveFactor * Z_PIXEL_SCALE);
    const x = sx + (ox - 48) * z, y = sy + (oy - 48 - lift) * z;
    if (!this.drawSprite(img, 384 + frame * 80, 1072, 80, 64, x, y, z)) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.arc(sx + ox * z, sy + oy * z, (10 + frame * 3) * z, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,${180 - frame * 12},60,${0.9 - frame * 0.1})`;
      ctx.fill();
    }
  }

  // GameScreen.drawUnitSpriteAndOverlays():2822 - destruction explosion:
  // two 8-frame strips over water, one 14-frame strip over land.
  drawDestroyedEffect(world, u, sx, sy, z) {
    const elapsed = this.hitEffectElapsed(u);
    if (elapsed < 0) return;
    const n = Math.floor(13 * elapsed);
    const water = !!(world.grid && world.grid.isAllWaterTile
      && world.grid.isAllWaterTile(Math.floor(u.x), Math.floor(u.y)));
    let f = null;
    if (water) {
      if (n < 8) f = { u: 448 + n * 96, v: 1232 };
      else if (n < 16) f = { u: 448 + (n - 8) * 96, v: 1136 };
    } else if (n < 14) f = { u: 448 + n * 96, v: 1232 };
    if (!f) return;
    const lift = Math.trunc(UNIT_TYPES[u.typeId].moveFactor * Z_PIXEL_SCALE);
    const img = this.assets && this.assets.images['texture_units.png'];
    if (!this.drawSprite(img, f.u, f.v, 96, 96, sx - 48 * z, sy - (48 + lift) * z, z)) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.arc(sx, sy, (18 + n * 2) * z, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,140,40,${Math.max(0, 0.85 - n * 0.05)})`;
      ctx.fill();
    }
  }

  drawUnitFrame(set, frame, sx, sy, z, dir) {
    const img = (set.sheet && this.assets.images[set.sheet]) || this.assets.images['texture_units.png'];
    if (!img) return;
    const x = sx + frame.x * z, y = sy + frame.y * z;
    const w = frame.w * z, h = frame.h * z;
    // GameScreen.drawSpriteMirrored: only the mod infantry sheet needs UV flipping.
    if (set.sheet && DIRECTION_VEC[dir] && DIRECTION_VEC[dir][0] < 0) {
      this.ctx.save();
      this.ctx.translate(x + w / 2, 0);
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(img, frame.u, frame.v, frame.w, frame.h, -w / 2, y, w, h);
      this.ctx.restore();
    } else {
      this.ctx.drawImage(img, frame.u, frame.v, frame.w, frame.h, x, y, w, h);
    }
  }

  drawUnit(world, u) {
    const ctx = this.ctx;
    const t = UNIT_TYPES[u.typeId];
    let [sx, sy] = this.worldToScreen(u.x, u.y);
    if (sx < -160 || sx > this.viewW + 160 || sy < -200 || sy > this.viewH + 200) return;
    const z = this.scale / BASE_TILE;
    const elapsed = this.hitEffectElapsed(u);
    // Same predicate as World.isDestroyed(), kept local so drawUnit() also
    // works with the minimal world stubs used by the renderer tests.
    if (u.health <= 0 && !t.capturable) { this.drawDestroyedEffect(world, u, sx, sy, z); return; }
    sx += this.hitShake(elapsed, z);
    const lift = t.flyHeight > 0 ? 16 : 0;
    let item = null;
    let set = null;

    if (this.useSprites && this.assets.units) {
      set = this.assets.units[t.key];
      if (set) {
        // UnitSpriteTable.getAnimation() indexes the 8 cfg columns by
        // Direction.getIndex() directly. Structures only define diagonal
        // columns (1,3,5,7), so fall back to the nearest valid one.
        item = set.items[u.dir] || set.items[u.dir | 1] || set.items.find(Boolean) || null;
        const frame = progressFrame(item, u.guarding, u.moveProgress);
        if (frame) this.drawUnitFrame(set, frame, sx, sy, z, u.dir);
        if ((!frame || this.renderDetails)) {
          const timed = timedFrame(item, this.gameTimeMillis);
          if (timed) this.drawUnitFrame(set, timed, sx, sy, z, u.dir);
        }
      }
    }

    ctx.save();
    if (!this.useSprites || !item) {
      const size = (t.speed === 0 ? 22 : 12 + t.size * 14) * z;
      const color = u.owner >= 0 ? TEAM_COLORS[u.owner % TEAM_COLORS.length] : '#9ca3af';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2, size * 0.9, size * 0.45, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
      ctx.beginPath();
      if (t.speed === 0) ctx.rect(sx - size, sy - lift - size, size * 2, size * 2);
      else if (u.typeId === ID.INFANTRY || u.typeId === ID.GENERAL) ctx.arc(sx, sy - lift, size * 0.7, 0, Math.PI * 2);
      else { ctx.moveTo(sx, sy - lift - size * 0.6); ctx.lineTo(sx + size, sy - lift); ctx.lineTo(sx, sy - lift + size * 0.6); ctx.lineTo(sx - size, sy - lift); ctx.closePath(); }
      ctx.fillStyle = color; ctx.fill();
    }
    // Selection rings are a ground decal. GameScreen.render() emits them in
    // their own pass before the base layer queue (:2326 vs :2347), so they are
    // drawn by drawSelectionRings(), never on top of the sprite here.
    this.drawUnitOverlays(world, u, t, sx, sy, item, z);
    if (elapsed >= 0) this.drawHitEffect(world, u, sx, sy, z, elapsed);
    // GameScreen.drawUnitSpriteAndOverlays():2918 - smoke while badly damaged.
    // Neutral capturable structures spawn at 0 health, so the original 25%
    // condition made every unowned building smoke. A building only smokes
    // once it has been captured (owner >= 0) and drops below half health;
    // mobile units keep the original damage threshold.
    const damagedBuilding = t.speed === 0
      ? u.owner >= 0 && u.health > 0 && u.health < HEALTH_SCALE / 2
      : u.health <= 250;
    if (damagedBuilding) {
      const atlas = this.assets && this.assets.images['texture_units.png'];
      const slift = Math.trunc(t.moveFactor * Z_PIXEL_SCALE);
      const smokeFrame = Math.floor(this.gameTimeMillis / 100) % 6;
      if (!this.drawSprite(atlas, 1984, 1664 + smokeFrame * 64, 64, 64,
        sx - 27 * z, sy - (87 + slift) * z, z)) {
        ctx.beginPath();
        ctx.arc(sx, sy - 40 * z, 8 * z, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(80,80,80,0.5)'; ctx.fill();
      }
    }
    ctx.restore();
  }

  // GameScreen.drawUnitSpriteAndOverlays: the flag, the VERTICAL 10-segment
  // health bar, altitude bar, rank/group/carrier badges, all from the original
  // atlas. texture_flags_xxx.png is composited at (1792,1024) in Java, so its
  // cells are read from a separate image here.
  drawUnitOverlays(world, u, t, sx, sy, item, z) {
    if (u.owner < 0) return; // Java: only units with an owner get a flag
    const ctx = this.ctx;
    const atlas = this.assets && this.assets.images['texture_units.png'];
    const flags = this.assets && this.assets.images['texture_flags_xxx.png'];
    const n = sx + (item ? item.hx : 0) * z;
    const i13 = sy + (item ? item.hy : -34) * z;
    const player = world.players.find(p => p.id === u.owner);
    const faction = FACTION_IDS[player && player.nation] || 0;
    const wave = (Math.floor(this.gameTimeMillis / 100) + u.id) % 8;
    const put = (u0, v0, w, h, x, y) => this.drawSprite(atlas, u0, v0, w, h, x, y, z);

    if (flags) {
      this.drawSprite(flags, wave * 32, faction * 32, 32, 32, n, i13 - 12 * z, z);
    } else {
      // Fallback flag: blue canton + red/white stripes, same 32x32 footprint.
      const f = 32 * z, fx = n, fy = i13 - 12 * z;
      ctx.fillStyle = '#f8fafc'; ctx.fillRect(fx, fy, f, f);
      ctx.fillStyle = '#dc2626';
      for (let i = 0; i < 5; i++) ctx.fillRect(fx, fy + (i * 2 + 1) * f / 10, f, f / 10);
      ctx.fillStyle = '#1d4ed8'; ctx.fillRect(fx, fy, f * 0.45, f * 0.55);
    }

    // hpFrames = floor(health * 9 / healthScale); frames are 16x32 at v=1216.
    const hpFrames = Math.max(0, Math.min(9, Math.floor(u.health * 9 / HEALTH_SCALE)));
    const barX = n - 9 * z, barY = i13 - 18 * z;
    if (!put(16 * hpFrames, 1216, 16, 32, barX, barY)) {
      const w = 12 * z, h = 32 * z, seg = h / 10;
      ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fillRect(barX, barY, w, h);
      for (let i = 0; i < 10; i++) {
        if (i >= 10 - hpFrames) ctx.fillStyle = i < 3 ? '#ef4444' : i < 5 ? '#eab308' : '#f8fafc';
        else ctx.fillStyle = '#334155';
        ctx.fillRect(barX + 1, barY + h - (i + 1) * seg + 1, w - 2, seg - 2);
      }
    }
    if (t.flyHeight > 0) {
      const alt = Math.max(0, Math.min(9, Math.round(u.progress * 9 / t.flyHeight)));
      put(16 * alt, 1248, 16, 32, n - 16 * z, barY);
    }
    if (t.isGeneral) put(144, 1296, 16, 16, n + 6 * z, i13 - 9 * z);
    else if (u.owner === 0) {
      if (u.orderMode === 'rally') put(256, 1312, 16, 16, n + 6 * z, i13 - 9 * z);
      else if (u.orderMode === 'repair') put(272, 1312, 16, 16, n + 6 * z, i13 - 9 * z);
      else if (u.orderMode === 'auto' || u.hostedAuto) put(304, 1312, 16, 16, n + 6 * z, i13 - 9 * z);
    }
    if (u.rank >= 1 && u.rank <= 3) put(416, 1136 + (u.rank - 1) * 16, 32, 16, n - 2 * z, i13 - 28 * z);
    if (u.groupId != null && u.owner === 0) {
      const dom = t.domain === Domain.Amphibian ? 1 : t.domain;
      const bx = n - 13 * z, by = i13 - 35 * z;
      put(208 + 16 * dom, 1296, 16, 16, bx, by);
      if (!put(272 + 16 * (u.groupId % 10), 1152, 16, 16, bx, by)) {
        ctx.fillStyle = '#f59e0b'; ctx.font = `${12 * z}px sans-serif`;
        ctx.fillText(String(u.groupId), bx + 4 * z, by + 13 * z);
      }
    }
    // GameScreen.java:2903-2910 draws the "battery" grid beside the flag for
    // every unitType.canCarry() -- i.e. capacity > 0 -- which covers mobile
    // transports (Chinook, Transport, Hovercraft, Carrier) as well as the
    // producing buildings. Grey cells at 1280 = loaded/queued count, yellow
    // overlay at 1264 = active count.
    const badge = this.cargoBadge(world, u, t);
    if (badge) {
      put(16 * Math.min(9, badge.count), 1280, 16, 32, n - 23 * z, i13 - 19 * z);
      if (badge.active > 0) put(176 + 16 * Math.min(9, badge.active), 1264, 16, 32, n - 23 * z, i13 - 19 * z);
    }
  }

  // UnitType.canCarry() == capacity > 0, and UnitList.getActiveCount() counts
  // sub-units that are still building (count > 0) or not yet deployed. Kept as
  // a pure helper so the head badge can be regression-tested without a canvas.
  cargoBadge(world, u, t) {
    if (!t || !(t.capacity > 0)) return null;
    const subs = u.subUnits || [];
    const active = subs.filter((id) => {
      const su = world.unitById(id);
      if (!su || su.health <= 0) return false;
      const st = UNIT_TYPES[su.typeId];
      const deployed = su.hostedIn === null
        || (su.health >= HEALTH_SCALE && (st.flyHeight === 0 || su.progress >= st.flyHeight));
      return su.count > 0 || !deployed;
    }).length;
    return { count: subs.length, active };
  }

  // GameScreen.drawUnitSelectionAndOrders():2607-2619 - the selection ring is
  // a flat ground decal, so the original renders it in its own pass before the
  // base layer queue. Both marks use ONE copy of the original UV strip: the
  // 160x80 white building ring (1152 + i%4*160, 1024), the 96x48 white mobile
  // ring (1408 + i%4*96, 1104) and the 96x48 yellow hover ring (i%4*96, 1168).
  // Call order in render() puts them UNDER the sprites, not over the building.
  drawSelectionRings(world) {
    const ctx = this.ctx;
    const z = this.scale / BASE_TILE;
    const atlas = this.assets && this.assets.images['texture_units.png'];
    const i = Math.floor(this.gameTimeMillis / 100) % 4;
    const visible = (u) => {
      if (!u || world.isDestroyed(u) || u.hostedIn !== null) return null;
      const [vx, vy] = this.worldToScreen(u.x, u.y);
      return vx >= -160 && vx <= this.viewW + 160 && vy >= -200 && vy <= this.viewH + 200 ? u : null;
    };
    const ellipse = (sx, sy, rx, ry, color) => {
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    };
    // GameScreen keeps a selected unit out of hoveredUnits: the yellow ring
    // never overlaps the white one.
    for (const id of this.selected) {
      const u = visible(world.unitById(id));
      if (!u) continue;
      const t = UNIT_TYPES[u.typeId];
      const [sx, sy] = this.worldToScreen(u.x, u.y);
      if (t.speed === 0) {
        if (!this.drawSprite(atlas, 1152 + i * 160, 1024, 160, 80, sx - 80 * z, sy - 40 * z, z)) {
          ellipse(sx, sy, 40 * z, 20 * z, '#ffffff');
        }
      } else if (!this.drawSprite(atlas, 1408 + i * 96, 1104, 96, 48, sx - 48 * z, sy - 24 * z, z)) {
        ellipse(sx, sy, 30 * z, 15 * z, '#ffffff');
      }
    }
    for (const id of this.hovered) {
      if (this.selected.has(id)) continue;
      const u = visible(world.unitById(id));
      if (!u) continue;
      const t = UNIT_TYPES[u.typeId];
      const [sx, sy] = this.worldToScreen(u.x, u.y);
      // GameScreen.drawUnitSelectionAndOrders(): hovered buildings use the
      // same 160x80 white ring as selected buildings (bl=false branch),
      // including neutral/unowned ones. Mobile hover uses the yellow ring.
      if (t.speed === 0) {
        if (!this.drawSprite(atlas, 1152 + i * 160, 1024, 160, 80, sx - 80 * z, sy - 40 * z, z)) {
          ellipse(sx, sy, 40 * z, 20 * z, '#ffffff');
        }
      } else if (!this.drawSprite(atlas, i * 96, 1168, 96, 48, sx - 48 * z, sy - 24 * z, z)) {
        ellipse(sx, sy, 30 * z, 15 * z, '#ffd11a');
      }
    }
  }

  // GameScreen.drawUnitSelectionAndOrders(): the guard position of a unit
  // that is still walking to it is marked with the red ring strip
  // (768 + n*96, 1024), animated with six frames (0,1,2,3,2,1) every 160 ms.
  // The retail "click marker" sprite (896,320) only flashes for 0.2 s and this
  // atlas copy does not ship it, so the animated ring is used instead.
  drawGuardPositionRing(sx, sy, z, frame) {
    const atlas = this.assets && this.assets.images['texture_units.png'];
    if (this.drawSprite(atlas, 768 + frame * 96, 1024, 96, 48, sx - 48 * z, sy - 24 * z, z)) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 30 * z, 15 * z, 0, 0, Math.PI * 2);
    ctx.strokeStyle = '#fc0024'; ctx.lineWidth = 2; ctx.stroke();
  }

  // GameScreen.render():2471-2498 draws a SECOND destination marker for every
  // selected unit with a guard position: an 80x64 strip at UV
  // ((bl ? 480 : 0) + n*80, 768), six frames at 120ms, blitted at (s-41, sy-72).
  // It is a column of orange downward chevrons pointing at the red ring above.
  // The shipped tropical atlas has submarine art at that UV (the original
  // Desert atlas is not bundled), so reproduce the intended chevrons with
  // Canvas 2D -- the same procedural fallback drawClickMarker() uses -- while
  // keeping the original footprint (80x64 at s-41/sy-72), colour and timing.
  drawGuardChevrons(sx, sy, z, frame) {
    const ctx = this.ctx;
    const x = sx - 41 * z;          // original sprite top-left
    const y = sy - 72 * z;
    const w = 80 * z, h = 64 * z;
    const phase = (frame % 6) / 6;  // six frames flow toward the target
    ctx.save();
    ctx.fillStyle = '#f16213';
    const widths = [27, 23, 19];
    for (let i = 0; i < widths.length; i++) {
      const hw = widths[i] * 0.5 * z;
      const hh = 14 * z;
      const cx = x + w / 2;
      const cy = y + (4 + i * 17 + phase * 8) * z;
      ctx.beginPath();
      ctx.moveTo(cx - hw, cy - hh / 2);
      ctx.lineTo(cx + hw, cy - hh / 2);
      ctx.lineTo(cx, cy + hh / 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // GameScreen.drawUnitSelectionAndOrders(): the rally point of a selected
  // building is marked with the rotating arrow sprite - eight frames of 64x32
  // played every 60 ms.
  drawRallyPointArrows(sx, sy, z, frame) {
    const atlas = this.assets && this.assets.images['texture_units.png'];
    const frames = [
      [256, 1120], [320, 1120], [320, 1264], [320, 1296],
      [384, 1200], [384, 1232], [384, 1264], [384, 1296],
    ];
    const f = frames[frame] || frames[0];
    if (this.drawSprite(atlas, f[0], f[1], 64, 32, sx - 32 * z, sy - 16 * z, z)) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 30 * z, 15 * z, 0, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
  }

  // GameScreen.drawUnitSelectionAndOrders(): in rally or repair order mode
  // the original draws a dotted path of 16x16 arrows (144, 1280) from the
  // rally position to the guard position, following the reachable neighbours
  // of the unit's domain (TerrainGrid.findReachableNeighbor).
  drawOrderPath(world, u) {
    const atlas = this.assets && this.assets.images['texture_units.png'];
    if (!atlas) return;
    const z = this.scale / BASE_TILE;
    const domain = UNIT_TYPES[u.typeId].domain;
    const gx = u.guardX, gy = u.guardY;
    let cx = u.rally.x, cy = u.rally.y;
    let neighbor = world.pathfinder.findReachableNeighbor(domain, cx, cy, gx, gy);
    let acc = 0;
    let nx = Math.trunc(cx) + neighbor.dx + 0.5;
    let ny = Math.trunc(cy) + neighbor.dy + 0.5;
    // The original loop is unbounded; the cap only guards against a path
    // field that never reaches the target.
    for (let step = 0; step < 2048; step++) {
      if (cx === gx && cy === gy) break;
      if (!neighbor.valid) break;                         // Neighbor.None
      if (neighbor.dx === 0 && neighbor.dy === 0) break;  // Neighbor.Center
      const dx = nx - cx, dy = ny - cy;
      const len = Math.hypot(dx, dy);
      if (len > acc) {
        acc = 0.4;
        cx += dx * acc / len;
        cy += dy * acc / len;
        const [sx, sy] = this.worldToScreen(cx, cy);
        this.drawSprite(atlas, 144, 1280, 16, 16, sx - 8 * z, sy - 8 * z, z);
        continue;
      }
      acc = Math.max(acc - len, 1e-4);
      neighbor = world.pathfinder.findReachableNeighbor(domain, cx, cy, gx, gy);
      cx = nx; cy = ny;
      nx = Math.trunc(cx) + neighbor.dx + 0.5;
      ny = Math.trunc(cy) + neighbor.dy + 0.5;
      if (Math.trunc(nx) !== Math.trunc(gx) || Math.trunc(ny) !== Math.trunc(gy)) continue;
      nx = gx; ny = gy;
    }
  }

  // GameScreen.drawUnitSelectionAndOrders(): the order markers are only drawn
  // for the selected units - the red ring on the guard position of a unit that
  // is still walking to it, the rotating arrows on the rally point of a
  // building. Units that are not selected show nothing, exactly like in the
  // original, so a base that auto-deploys a crowd of units does not cover the
  // map with markers.
  drawSelectionMarkers(world) {
    const z = this.scale / BASE_TILE;
    const n = Math.floor(this.gameTimeMillis / 160) % 6;
    const ring = n < 4 ? n : 6 - n;
    const arrows = Math.floor(this.gameTimeMillis / 60) % 8;
    const chevrons = Math.floor(this.gameTimeMillis / 120) % 6;
    for (const id of this.selected) {
      const u = world.unitById(id);
      if (!u || world.isDestroyed(u) || u.hostedIn !== null) continue;
      // Java: the ring is suppressed when the unit has arrived (the guard
      // position holds the unit itself, isGuardingActive()) or when it is
      // escorting another unit.
      if (u.guarding && u.guardUnitId === null
        && (Math.abs(u.guardX - u.x) >= 0.05 || Math.abs(u.guardY - u.y) >= 0.05)) {
        const [sx, sy] = this.worldToScreen(u.guardX, u.guardY);
        this.drawGuardChevrons(sx, sy, z, chevrons);
        this.drawGuardPositionRing(sx, sy, z, ring);
      }
      if (u.hasMoveTarget) {
        const [sx, sy] = this.worldToScreen(u.moveX, u.moveY);
        this.drawRallyPointArrows(sx, sy, z, arrows);
      }
      // Java: the dotted order path is only drawn while a single unit is
      // selected, in rally or repair order mode, and only when the unit has
      // both a guard position and a rally position.
      if (this.selected.size <= 1
        && (u.orderMode === 'rally' || u.orderMode === 'repair')
        && u.guarding && u.rally) {
        this.drawOrderPath(world, u);
      }
    }
  }

  // GameScreen invalid-click marker: the Java build blits one static 128x64
  // frame at (896,320) for 0.2 world seconds. The shipped tropical atlas has
  // ship art at that UV, so keep the original footprint/timing but draw the
  // intended black disc + white cross with Canvas 2D instead.
  drawClickMarker(world) {
    if (!(this.clickMarkerUntil > world.time)) return;
    const ctx = this.ctx;
    const z = this.scale / BASE_TILE;
    let sx = this.clickMarkerX, sy = this.clickMarkerY;
    const followed = this.clickedUnitId === null ? null : world.unitById(this.clickedUnitId);
    if (followed) {
      const p = this.worldToScreen(followed.x, followed.y);
      sx = p[0]; sy = p[1];
    }
    const rx = 32 * z, ry = 16 * z;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = Math.max(1, 2 * z);
    ctx.stroke();
    const dx = 18 * z, dy = 9 * z;
    ctx.beginPath();
    ctx.moveTo(sx - dx, sy - dy);
    ctx.lineTo(sx + dx, sy + dy);
    ctx.moveTo(sx + dx, sy - dy);
    ctx.lineTo(sx - dx, sy + dy);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, 3 * z);
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // Tapped enemy/neutral units get a red on-top mark for immediate feedback.
  // Selected own units do NOT: the original draws only ONE selection ring (the
  // atlas decal in drawSelectionRings()), so adding a second procedural ellipse
  // + caret here made selected mobiles and buildings show two circles at once.
  drawTargetIndicator(world) {
    const ctx = this.ctx;
    const z = this.scale / BASE_TILE;
    const player = world.player(0);
    for (const id of this.targeted) {
      const u = world.unitById(id);
      if (!u || world.isDestroyed(u) || u.hostedIn !== null) continue;
      if (player && !world.isUnitVisible(player, u)) continue;
      const [sx, sy] = this.worldToScreen(u.x, u.y);
      const t = UNIT_TYPES[u.typeId];
      const rx = (t.speed === 0 ? 44 : 26 + t.size * 26) * z;
      const ry = rx * 0.5;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2 * z, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = '#ff5a4d';
      ctx.lineWidth = Math.max(2, 2.5 * z);
      ctx.stroke();
      const top = sy - (t.speed === 0 ? 70 : 30 + t.size * 26) * z;
      ctx.beginPath();
      ctx.moveTo(sx, top + 10 * z);
      ctx.lineTo(sx - 6 * z, top);
      ctx.lineTo(sx + 6 * z, top);
      ctx.closePath();
      ctx.fillStyle = '#ff5a4d';
      ctx.fill();
      ctx.restore();
    }
  }

  drawMinimap(world) { this.drawMinimapSprites(world); }
  drawMinimapSprites(world) {
    const ctx = this.ctx;
    const size = 132, x = this.viewW - size - 12, y = 12;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - 3, y - 3, size + 6, size + 6);
    const cell = size / Math.max(world.width, world.height);
    for (let ty = 0; ty < world.height; ty++) for (let tx = 0; tx < world.width; tx++) {
      const mask = world.grid.cornerMask(tx, ty);
      ctx.fillStyle = mask === 0 ? '#20405c' : mask === 15 ? '#8a7d63' : '#6b8f6a';
      ctx.fillRect(x + tx * cell, y + ty * cell, cell + 0.5, cell + 0.5);
    }
    for (const u of world.units) {
      if (world.isDestroyed(u) || u.hostedIn !== null) continue;
      ctx.fillStyle = u.owner >= 0 ? TEAM_COLORS[u.owner % TEAM_COLORS.length] : '#9ca3af';
      const s = UNIT_TYPES[u.typeId].speed === 0 ? 3 : 2;
      ctx.fillRect(x + u.x * cell - s / 2, y + u.y * cell - s / 2, s, s);
    }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
    ctx.strokeRect(x + (this.cameraX - 8) * cell, y + (this.cameraY - 6) * cell, 16 * cell, 12 * cell);
  }

  drawHud(world) {
    const ctx = this.ctx;
    const pl = world.player(0);
    ctx.fillStyle = 'rgba(15,23,42,0.85)'; ctx.fillRect(0, this.viewH - 72, this.viewW, 72);
    ctx.fillStyle = '#e2e8f0'; ctx.font = '14px sans-serif';
    ctx.fillText(`Resources: ${pl ? pl.resources : 0}`, 12, this.viewH - 50);
    ctx.fillText(`Units: ${world.units.filter(u => u.owner === 0 && !world.isDestroyed(u)).length}`, 12, this.viewH - 28);
    ctx.fillText(`Time: ${Math.floor(world.time)}s`, 140, this.viewH - 50);
    const selBase = [...this.selected].map(id => world.unitById(id)).find(u => u && UNIT_TYPES[u.typeId].speed === 0);
    this.hudBuildTypes = selBase ? UNIT_TYPES[selBase.typeId].producedBy : [];
    const startX = 300; this._buttonRects = [];
    for (let i = 0; i < this.hudBuildTypes.length; i++) {
      const tid = this.hudBuildTypes[i], t = UNIT_TYPES[tid];
      const bx = startX + i * 96, by = this.viewH - 62, bw = 90, bh = 44;
      const affordable = pl && pl.resources >= t.cost;
      ctx.fillStyle = affordable ? '#334155' : '#1e293b'; ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = this.buildMode && this.buildMode.typeId === tid ? '#22d3ee' : '#475569'; ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = affordable ? '#f8fafc' : '#64748b'; ctx.font = '11px sans-serif';
      ctx.fillText(t.name.slice(0, 10), bx + 4, by + 16); ctx.fillText(`${t.cost}`, bx + 4, by + 34);
      this._buttonRects.push({ x: bx, y: by, w: bw, h: bh, typeId: tid, selBaseId: selBase.id });
    }
    if (world.gameOver) {
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(0, this.viewH / 2 - 30, this.viewW, 60);
      ctx.fillStyle = '#fbbf24'; ctx.font = '24px sans-serif'; ctx.textAlign = 'center';
      const winnerLabel = world.gameOver.winnerTeam || (world.gameOver.winnerIds || []).join(', ') || 'none';
      ctx.fillText(this.sessionMessage || `Game Over - ${winnerLabel} wins`,
        this.viewW / 2, this.viewH / 2 + 8);
      ctx.textAlign = 'left';
    }
  }

  // TutorialHintBox.showPointerAt(): original hintPointerRegion with the ±10px
  // bobbing animation; the hint box itself is drawn by Hud (texture_gui.png).
  drawTutorial(world) {
    const box = this.tutorial;
    if (!box || !box.isVisible()) return;
    const action = box.action();
    if (!action || action.type !== 'arrow' || !world.units[action.unit]) return;
    const ctx = this.ctx;
    const u = world.units[action.unit];
    const [sx, sy] = this.worldToScreen(u.x, u.y);
    const bob = Math.sin(Date.now() / 250) * 10;
    const gui = this.hud ? this.hud.ui.gui : (this.assets && this.assets.images['texture_gui.png']);
    const f = { x: 549, y: 403, w: 63, h: 70 };
    if (gui) ctx.drawImage(gui, f.x, f.y, f.w, f.h, sx - 31, sy - 50 + bob, f.w, f.h);
    else {
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 18 + bob);
      ctx.lineTo(sx - 8, sy - 32 + bob);
      ctx.lineTo(sx + 8, sy - 32 + bob);
      ctx.closePath(); ctx.fill();
    }
  }

  hitTutorialNext(sx, sy) {
    const r = this._tutorialNextRect;
    return !!(r && sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h);
  }

  hitBuildButton(sx, sy) {
    for (const b of this._buttonRects) if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) return b;
    return null;
  }
}

const DIRECTION_VEC = [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]];
module.exports = { Renderer, toScreenX, toScreenY, fromScreen, TEAM_COLORS };
