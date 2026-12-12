// Sprite config parser + texture loader. Reads the ORIGINAL graphic_unit.cfg /
// graphic_site.cfg so frames, offsets and 8-direction mapping match the game 1:1.
// Assets are loaded via wx.createImage() in mini game, Image in H5.
const { textFor } = require('./embedded-text.js');

// Parse one ':' separated frame list. SpriteSheetLoader turns each
// "cx cy tx ty tw th S|D..|T.." into a SpriteRegion anchored at
// (cx - tw/2, cy - th/2) with UV (offX + tx, offY + ty); progress/base frames
// use fx/fy, timed (T) frames use ax/ay.
function parseFrames(part, offX, offY) {
  const chunks = part.split(':').map(s => s.trim()).filter(s => s.length);
  const frames = [];
  for (const ch of chunks) {
    const m = ch.match(/^\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+([SDT][^\s]*)\s*$/);
    if (!m) continue;
    const cx = +m[1], cy = +m[2], tx = +m[3], ty = +m[4], w = +m[5], h = +m[6];
    const kind = m[7][0];
    let duration = 0;
    if (kind === 'D') duration = Math.round(parseFloat(m[7].slice(1)) * 10000);
    else if (kind === 'T') duration = parseInt(m[7].slice(1), 10) || 0;
    frames.push({
      x: cx - w / 2, y: cy - h / 2,
      u: (offX || 0) + tx, v: (offY || 0) + ty, w, h,
      kind, duration,
    });
  }
  return frames;
}

function parseUnitCfg(text) {
  const lines = text.split(/\r?\n/);
  const result = {};
  let cur = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('unit:')) {
      const p = line.trim().split(/\s+/);
      // unit: <KEY> <fx> <fy> <ax> <ay> [sheet]
      cur = {
        key: p[1], fx: +p[2] || 0, fy: +p[3] || 0, ax: +p[4] || 0, ay: +p[5] || 0,
        sheet: p[6] || null,
        items: [],
      };
      result[cur.key] = cur;
    } else if (line.startsWith('unit-item:') && cur && cur.items.length < 8) {
      // unit-item: <hx> <hy> | <base/progress frames> [| <timed frames>]
      // hx/hy are the HUD anchor for the flag, health bar and badges.
      if (/\bnone\b/.test(line)) { cur.items.push(null); continue; }
      const segs = line.slice(line.indexOf(':') + 1).split('|');
      const head = segs[0].trim().match(/^\s*(-?\d+)\s+(-?\d+)\s*$/);
      // SpriteSheetLoader: a "T" segment is a timed (always animating) loop;
      // otherwise the segment holds the static S base + D move frames.
      const onlyTimed = /T\d/.test(segs[1] || '');
      cur.items.push({
        hx: head ? +head[1] : 0, hy: head ? +head[2] : 0,
        frames: onlyTimed ? [] : parseFrames(segs[1] || '', cur.fx, cur.fy),
        timed: parseFrames(onlyTimed ? (segs[1] || '') : (segs[2] || ''), cur.ax, cur.ay),
      });
    }
  }
  return result;
}

function parseSiteCfg(text) {
  const lines = text.split(/\r?\n/);
  const result = {};
  let cur = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('site:')) {
      const key = line.trim().split(/\s+/)[1];
      cur = { key, items: [] };
      result[key] = cur;
    } else if (line.startsWith('site-item:') && cur) {
      const body = line.slice(line.indexOf('|') >= 0 ? line.indexOf('|') + 1 : line.length);
      const head = (line.match(/site-item:\s*(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/) || []);
      if (head.length >= 7) {
        cur.items.push({
          hx: +head[1], hy: +head[2],
          u: +head[3], v: +head[4], w: +head[5], h: +head[6],
          extra: parseFrames(body, 0, 0),
        });
      }
    }
  }
  return result;
}

// UnitSpriteAnimation.getProgressRegion(isGuarding, moveProgress): the static
// S region stands still, guarding units cycle their D frames by distance.
function progressFrame(item, guarding, moveProgress) {
  if (!item || !item.frames.length) return null;
  const base = item.frames.find(f => f.kind === 'S');
  if (!guarding && base) return base;
  const moves = item.frames.filter(f => f.kind !== 'S');
  if (!moves.length) return base || null;
  let total = 0; for (const f of moves) total += f.duration || 1;
  let acc = (moveProgress * 10000) % (total || 1);
  for (const f of moves) { acc -= (f.duration || 1); if (acc < 0) return f; }
  return moves[moves.length - 1];
}

// UnitSpriteAnimation.getTimedRegion(gameTimeMillis): rotor/water loops.
function timedFrame(item, nowMs) {
  const frames = item && item.timed;
  if (!frames || !frames.length) return null;
  let total = 0; for (const f of frames) total += f.duration || 1;
  let acc = nowMs % (total || 1);
  for (const f of frames) { acc -= (f.duration || 1); if (acc < 0) return f; }
  return frames[frames.length - 1];
}

function makeImage() {
  if (typeof wx !== 'undefined' && wx.createImage) return wx.createImage();
  if (typeof Image !== 'undefined') return new Image();
  return { src: '', onload: null, onerror: null };
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = makeImage();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(new Error('load failed: ' + src));
    img.src = src;
  });
}

// WeChat subpackage loader (shared by Assets and UI.load).
function loadSubpackage(name, onProgress) {
  if (typeof wx === 'undefined' || !wx.loadSubpackage) return Promise.resolve(true);
  return new Promise((resolve) => {
    try {
      const task = wx.loadSubpackage({
        name,
        success: () => resolve(true),
        fail: (e) => { console.warn('[DSF] subpackage fail', e && e.errMsg); resolve(false); },
      });
      if (task && typeof task.onProgressUpdate === 'function') {
        task.onProgressUpdate((p) => { if (onProgress) onProgress(Math.round((p.progress || 0) * 0.25)); });
      }
    } catch (e) {
      console.warn('[DSF] subpackage error', e && e.message);
      resolve(false);
    }
  });
}

// Large original textures live in the "ui" subpackage to keep the main
// package below WeChat's 4MB limit; small configs stay in assets/.
const SUBPKG_IMAGES = ['texture_units.png', 'texture_gui.png'];

// Asset manager: loads textures + cfg text. Paths work in H5 and mini game.
class Assets {
  constructor(base) {
    this.base = base || '';
    this.images = {};
    this.unitCfg = null;
    this.siteCfg = null;
    this.ready = false;
  }
  path(name) { return this.base + (SUBPKG_IMAGES.indexOf(name) >= 0 ? 'subpkg/' : 'assets/') + name; }

  async load() {
    // The subpackage must be loaded before its images can be read on wx.
    await loadSubpackage('ui');
    const names = ['texture_tiles.png', 'texture_units.png', 'texture_gui.png',
      'infantry.png', 'texture_flags_xxx.png'];
    const imgs = await Promise.all(names.map(n => loadImage(this.path(n)).catch(e => { console.warn('[DSF] img fail', n, e.message); return null; })));
    names.forEach((n, i) => { this.images[n] = imgs[i]; });
    this.unitCfg = await this.loadText('graphic_unit.cfg');
    this.siteCfg = await this.loadText('graphic_site.cfg');
    // parse
    this.units = this.unitCfg ? parseUnitCfg(this.unitCfg) : {};
    this.sites = this.siteCfg ? parseSiteCfg(this.siteCfg) : {};
    this.ready = true;
    return this;
  }
  loadText(name) {
    return new Promise((resolve) => {
      const embedded = textFor(name);
      if (embedded !== null) { resolve(embedded); return; }
      const p = this.path(name);
      if (typeof wx !== 'undefined' && wx.getFileSystemManager) {
        const fs = wx.getFileSystemManager();
        // wx's filesystem manager resolves paths relative to the code package;
        // a leading "./" is not accepted on every runtime, so try both forms.
        for (const candidate of [p.replace(/^\.\//, ''), p]) {
          try { resolve(fs.readFileSync(candidate, 'utf8')); return; } catch (e) { /* try next */ }
        }
        console.warn('[DSF] cfg fail', name);
        resolve('');
      } else if (typeof fetch !== 'undefined') {
        fetch(p).then(r => r.ok ? r.text() : '').then(resolve).catch(() => resolve(''));
      } else resolve('');
    });
  }
}

module.exports = {
  parseUnitCfg, parseSiteCfg, parseFrames, progressFrame, timedFrame,
  Assets, loadImage, loadSubpackage, SUBPKG_IMAGES,
};
