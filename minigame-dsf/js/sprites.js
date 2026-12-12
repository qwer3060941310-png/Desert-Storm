// Sprite config parser + texture loader. Reads the ORIGINAL graphic_unit.cfg /
// graphic_site.cfg so frames, offsets and 8-direction mapping match the game 1:1.
// Assets are loaded via wx.createImage() in mini game, Image in H5.
const { textFor } = require('./embedded-text.js');
const { bootProgress } = require('./boot-progress.js');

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

// A code-package image must decode quickly; anything slower than this is
// treated as a failure so the next candidate path gets a chance.
const IMAGE_LOAD_TIMEOUT_MS = 15000;

// WeChat resolves local resources against the code package root. A path with
// a leading "./" only resolves inside the DevTools simulator, so on a real
// device the very same file silently fails to decode and the screen keeps
// the fallback placeholder. Try the package-root form first and keep the
// "./" form as a fallback so the browser preview still works.
function resourcePathCandidates(path) {
  const clean = String(path || '').replace(/^\.\//, '').replace(/^\//, '');
  if (!clean) return [];
  const list = [clean, './' + clean, '/' + clean];
  return list.filter((p, i) => p && list.indexOf(p) === i);
}

function loadImageOnce(src) {
  return new Promise((resolve, reject) => {
    const img = makeImage();
    let settled = false;
    // Some runtimes never fire onerror for a missing file, so a stuck load
    // must not hang the boot sequence forever.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('load timeout: ' + src));
    }, IMAGE_LOAD_TIMEOUT_MS);
    img.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('load failed: ' + src));
    };
    img.src = src;
  });
}

// Load one image, trying every accepted spelling of its path until one of
// them decodes. The error mentions every candidate so a device-only failure
// can be diagnosed from the console.
function loadImage(path) {
  const candidates = resourcePathCandidates(path);
  const attempt = (i) => {
    if (i >= candidates.length) {
      return Promise.reject(new Error('load failed: ' + path + ' (tried ' + candidates.join(', ') + ')'));
    }
    return loadImageOnce(candidates[i]).catch(() => attempt(i + 1));
  };
  return attempt(0);
}

// WeChat subpackage loader (shared by Assets and UI.load). Resolves to true
// on success; on failure it resolves false and records why, so the boot
// screen can tell the user what went wrong instead of showing a bare
// placeholder.
//
// One download per subpackage: the ui package is needed by the texture
// phase and by the UI phase, and both run at the same time, so the second
// caller joins the running task instead of starting another download.
const subpackageTasks = new Map();

function loadSubpackage(name, onProgress, scale) {
  const factor = scale === undefined ? 0.25 : scale;
  if (typeof wx === 'undefined' || !wx.loadSubpackage) {
    // The browser preview serves the package from the web server, so the
    // files are there as soon as the phase starts.
    bootProgress.reportGroup(name);
    return Promise.resolve(true);
  }
  let state = subpackageTasks.get(name);
  if (!state) {
    const listeners = [];
    state = { listeners, progress: 0, promise: null };
    state.promise = new Promise((resolve) => {
      const finish = (ok) => {
        if (ok) bootProgress.reportGroup(name);
        state.listeners.length = 0;
        resolve(ok);
      };
      try {
        const task = wx.loadSubpackage({
          name,
          success: () => finish(true),
          fail: (e) => {
            const why = (e && e.errMsg) || 'loadSubpackage failed';
            console.warn('[DSF] subpackage fail', why);
            subpackageErrors.push(name + ': ' + why);
            // A failed download must not be cached, the next caller retries.
            subpackageTasks.delete(name);
            finish(false);
          },
        });
        if (task && typeof task.onProgressUpdate === 'function') {
          task.onProgressUpdate((p) => {
            state.progress = p.progress || 0;
            // The real download progress: the bytes of this package are
            // mapped onto the files it delivers.
            bootProgress.reportBytes(name, p.totalBytesWritten || 0, p.totalBytesExpectedToWrite || 0);
            for (const l of state.listeners) l(state.progress);
          });
        }
      } catch (e) {
        console.warn('[DSF] subpackage error', e && e.message);
        subpackageErrors.push(name + ': ' + (e && e.message));
        finish(false);
      }
    });
    subpackageTasks.set(name, state);
  }
  if (onProgress) {
    const listener = (raw) => onProgress(Math.round(raw * factor));
    state.listeners.push(listener);
    // A caller that joins a running download sees its current progress.
    if (state.progress) listener(state.progress);
  }
  return state.promise;
}

// Every subpackage/image load failure seen in this session, for diagnostics.
const subpackageErrors = [];
function takeLoadErrors() { return subpackageErrors.splice(0, subpackageErrors.length); }
function peekLoadErrors() { return subpackageErrors.slice(); }
function recordLoadError(text) { subpackageErrors.push(text); }

// Large original textures live in the "ui" subpackage to keep the main
// package below WeChat's 4MB limit; small configs stay in assets/. The
// sound bank rides in its own "audio" subpackage.
const SUBPKG_IMAGES = ['texture_units.png', 'texture_gui.png'];

// The sound bank and the UI textures are independent downloads, so they are
// fetched together instead of one after the other.
const AUDIO_SUBPACKAGE = 'audio';

// Asset manager: loads textures + cfg text. Paths work in H5 and mini game.
class Assets {
  constructor(base) {
    this.base = base || '';
    this.images = {};
    this.unitCfg = null;
    this.siteCfg = null;
    this.ready = false;
    // Resolves when the texture phase is done, so a phase running in
    // parallel can wait for the atlas it needs.
    this.readyPromise = new Promise((resolve) => { this.resolveReady = resolve; });
  }
  path(name) { return this.base + (SUBPKG_IMAGES.indexOf(name) >= 0 ? 'subpkg/' : 'assets/') + name; }

  async load(onProgress) {
    // The subpackages must be loaded before their files can be read on wx.
    // The UI textures and the sound bank are independent downloads, so they
    // are fetched together and the progress bar follows the slower one.
    const download = [0, 0];
    const report = () => {
      if (onProgress) onProgress(Math.round(Math.max(download[0], download[1]) * 0.7));
    };
    await Promise.all([
      loadSubpackage('ui', (p) => { download[0] = p; report(); }, 1),
      loadSubpackage(AUDIO_SUBPACKAGE, (p) => { download[1] = p; report(); }, 1),
    ]);
    if (onProgress) onProgress(70);
    const names = ['texture_tiles.png', 'texture_units.png', 'texture_gui.png',
      'infantry.png', 'texture_flags_xxx.png'];
    const imgs = await Promise.all(names.map(n => loadImage(this.path(n)).catch(e => {
      console.warn('[DSF] img fail', n, e.message);
      subpackageErrors.push(n + ': ' + e.message);
      return null;
    })));
    names.forEach((n, i) => { this.images[n] = imgs[i]; });
    names.forEach(() => bootProgress.reportFile('main'));
    if (onProgress) onProgress(95);
    // The two cfg files do not depend on each other.
    const [unitCfg, siteCfg] = await Promise.all([
      this.loadText('graphic_unit.cfg'),
      this.loadText('graphic_site.cfg'),
    ]);
    this.unitCfg = unitCfg;
    this.siteCfg = siteCfg;
    bootProgress.reportFile('main');
    bootProgress.reportFile('main');
    // parse
    this.units = this.unitCfg ? parseUnitCfg(this.unitCfg) : {};
    this.sites = this.siteCfg ? parseSiteCfg(this.siteCfg) : {};
    this.ready = true;
    if (this.resolveReady) this.resolveReady(this);
    if (onProgress) onProgress(100);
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

// Forget the downloaded subpackages, so a later load starts a new download.
function clearSubpackageCache() { subpackageTasks.clear(); }

module.exports = {
  parseUnitCfg, parseSiteCfg, parseFrames, progressFrame, timedFrame,
  Assets, loadImage, loadSubpackage, clearSubpackageCache, SUBPKG_IMAGES, AUDIO_SUBPACKAGE,
  resourcePathCandidates, takeLoadErrors, peekLoadErrors, recordLoadError,
};
