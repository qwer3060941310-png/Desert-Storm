// Canvas 2D UI foundation for the original menu screens: BMFont text, buttons,
// nine-patch panels, the shared scrolling menu background and resource loading.
const { loadImage, loadSubpackage, peekLoadErrors, recordLoadError } = require('./sprites.js');
const { textFor } = require('./embedded-text.js');
const { COLORS, FONT_FX, FRAMES, MENU_BG, DIALOG_INSETS, LAYOUT } = require('./ui-config.js');

const UI_IMAGE_NAMES = ['launcher_bg.png', 'logo_application.png', 'menu_background.png', 'texture_font_zh.png'];

function makeCanvas() {
  if (typeof wx !== 'undefined' && wx.createCanvas) return wx.createCanvas();
  if (typeof document !== 'undefined') return document.createElement('canvas');
  return { width: 0, height: 0, getContext: () => ({ drawImage() {}, fillRect() {} }) };
}

function cleanFontImage(img) {
  if (!img || !img.width || !img.height) return img;
  try {
    const c = makeCanvas();
    c.width = img.width;
    c.height = img.height;
    const cctx = c.getContext('2d');
    cctx.drawImage(img, 0, 0);
    const pixels = cctx.getImageData(0, 0, c.width, c.height);
    const data = pixels.data;
    // The original glyph atlas uses alpha ~128 for the empty box background and
    // ~223+ for strokes. Removing that box is required on colored button frames.
    for (let i = 3; i < data.length; i += 4) {
      const a = data[i];
      data[i] = a <= 140 ? 0 : Math.min(255, Math.round((a - 140) * 255 / 85));
    }
    cctx.putImageData(pixels, 0, 0);
    return c;
  } catch (e) {
    // getImageData is unavailable on some runtimes. The un-cleaned atlas still
    // renders, so keep it instead of dropping the whole font.
    console.warn('[DSF] font atlas cleanup failed', e && e.message);
    return img;
  }
}

function readText(path) {
  return new Promise((resolve) => {
    const embedded = textFor(path);
    if (embedded !== null) { resolve(embedded); return; }
    if (typeof wx !== 'undefined' && wx.getFileSystemManager) {
      const fs = wx.getFileSystemManager();
      for (const candidate of [path.replace(/^\.\//, ''), path]) {
        try { resolve(fs.readFileSync(candidate, 'utf8')); return; } catch (e) { /* try next */ }
      }
      console.warn('[DSF] ui text fail', path);
      resolve('');
      return;
    }
    if (typeof fetch !== 'undefined') {
      fetch(path).then(r => r.ok ? r.text() : '').then(resolve).catch(() => resolve(''));
      return;
    }
    resolve('');
  });
}

// Resolve a named preset ('title', 'button', ...) to the object in ui-config.
function resolveFontFx(fx) {
  if (!fx) return null;
  if (typeof fx === 'string') return FONT_FX[fx] || null;
  return fx;
}

// Expand a preset into ordered (offset, colour, alpha) passes. Every pass
// reuses the same glyph rectangle through tinted(), so the atlas is sampled
// once and the coloured copies are cached per glyph/colour.
function fontFxPasses(fx) {
  const passes = [];
  if (!fx) return passes;
  if (fx.outline) {
    const w = Math.max(1, fx.outline.width || 1);
    const alpha = fx.outline.alpha == null ? 0.9 : fx.outline.alpha;
    const color = fx.outline.color || '#05080c';
    for (let ox = -w; ox <= w; ox++) {
      for (let oy = -w; oy <= w; oy++) {
        if (ox || oy) passes.push({ ox, oy, color, alpha });
      }
    }
  }
  if (fx.glow) {
    const r = Math.max(1, fx.glow.radius || 2);
    const alpha = fx.glow.alpha == null ? 0.25 : fx.glow.alpha;
    const color = fx.glow.color || '#ffe000';
    passes.push({ ox: -r, oy: 0, color, alpha }, { ox: r, oy: 0, color, alpha },
      { ox: 0, oy: -r, color, alpha }, { ox: 0, oy: r, color, alpha });
  }
  if (fx.emboss) {
    passes.push({ ox: -1, oy: -1, color: '#ffffff', alpha: 0.32 });
    passes.push({ ox: 1, oy: 1, color: '#000000', alpha: 0.55 });
  }
  if (fx.shadow) {
    const shadows = Array.isArray(fx.shadow) ? fx.shadow : [fx.shadow];
    for (const s of shadows) {
      if (!s) continue;
      passes.push({
        ox: s.dx || 0, oy: s.dy === undefined ? 1 : s.dy,
        color: s.color || '#05080c', alpha: s.alpha == null ? 0.7 : s.alpha,
      });
    }
  }
  return passes;
}

class BMFont {
  constructor(fntText, image) {
    this.image = image;
    this.glyphs = new Map();
    this.lineHeight = LAYOUT.fontLineHeight;
    this.ascent = LAYOUT.fontAscent;
    this.capHeight = 17;
    this._tinted = new Map();
    this._fallbackLines = [];
    this.size = 21;

    if (!fntText) return;
    const info = /size=(\d+)/.exec(fntText);
    if (info) this.size = parseInt(info[1], 10);
    for (const line of fntText.split(/\r?\n/)) {
      if (!line.startsWith('char ')) continue;
      const g = {};
      const re = /([a-zA-Z]+)=(-?\d+)/g;
      let m;
      while ((m = re.exec(line)) !== null) g[m[1]] = parseInt(m[2], 10);
      if (g.id === undefined || g.width === undefined) continue;
      this.glyphs.set(g.id, {
        id: g.id, x: g.x || 0, y: g.y || 0,
        width: g.width, height: g.height,
        xoffset: g.xoffset || 0, yoffset: g.yoffset || 0,
        xadvance: g.xadvance === undefined ? g.width : g.xadvance,
      });
    }
    // BitmapFont: capHeight = height of 'M'. Used to turn a bottom-left
    // baseline into the y-down line top that draw() expects.
    const cap = this.glyph('M');
    if (cap) this.capHeight = cap.height;
  }

  glyph(ch) { return this.glyphs.get(ch.charCodeAt(0)) || null; }

  // An opt-in multiplier for glyph geometry. 1 keeps the original pixel
  // layout; the clamp stops a bad preset from covering the whole screen.
  scaleFor(options) {
    const s = options && Number(options.scale);
    return Number.isFinite(s) && s > 0 ? Math.max(0.25, Math.min(4, s)) : 1;
  }

  measure(text, scale) {
    const s = scale || 1;
    let width = 0;
    for (let i = 0; i < text.length; i++) {
      const g = this.glyph(text.charAt(i));
      if (g) width += g.xadvance * s;
    }
    return width;
  }

  fitCount(text, start, maxWidth, scale) {
    const s = scale || 1;
    let used = 0;
    let count = 0;
    while (start + count < text.length) {
      const g = this.glyph(text.charAt(start + count));
      if (g) {
        if (count > 0 && used + (g.width + g.xoffset) * s > maxWidth) break;
        used += g.xadvance * s;
      }
      count++;
    }
    return Math.max(1, count);
  }

  wrap(text, maxWidth, scale) {
    const lines = [];
    for (const paragraph of String(text == null ? '' : text).split('\n')) {
      let pos = 0;
      if (paragraph.length === 0) { lines.push(''); continue; }
      do {
        const count = this.fitCount(paragraph, pos, maxWidth, scale);
        lines.push(paragraph.slice(pos, pos + count));
        pos += count;
      } while (pos < paragraph.length);
    }
    return lines;
  }

  tinted(g, color) {
    if (!this.image || !color || color === COLORS.white) return this.image;
    const key = g.id + ':' + color;
    if (this._tinted.has(key)) return this._tinted.get(key);
    const c = makeCanvas();
    c.width = g.width;
    c.height = g.height;
    const cctx = c.getContext('2d');
    cctx.drawImage(this.image, g.x, g.y, g.width, g.height, 0, 0, g.width, g.height);
    // Multiply preserves the original glyph shading/outline; source-in would
    // flatten it to a solid color and turn small Chinese text into noise.
    cctx.globalCompositeOperation = 'multiply';
    cctx.fillStyle = color;
    cctx.fillRect(0, 0, g.width, g.height);
    cctx.globalCompositeOperation = 'destination-in';
    cctx.drawImage(this.image, g.x, g.y, g.width, g.height, 0, 0, g.width, g.height);
    this._tinted.set(key, c);
    return c;
  }

  // y is the y-down top of the first line, matching Label.drawWrappedText
  // (i3 += lineHeight) and drawGlyph (i4 + glyph.yOffset). Glyph rectangles
  // must not be flipped: BMFont's yOffset is measured from the line top.
  draw(ctx, text, x, y, options) {
    const opts = options || {};
    const color = opts.color || COLORS.white;
    const plainAlpha = {
      [COLORS.white]: 1,
      [COLORS.panelTitle]: 0.92,
      [COLORS.caption]: 0.74,
      [COLORS.captionDark]: 0.68,
      [COLORS.listText]: 0.82,
    };
    const alpha = plainAlpha[color];
    const scale = this.scaleFor(opts);
    const passes = fontFxPasses(resolveFontFx(opts.fx));
    ctx.save();
    const baseAlpha = ctx.globalAlpha;
    if (alpha !== undefined) ctx.globalAlpha = baseAlpha * alpha;
    const lines = opts.maxWidth > 0 ? this.wrap(text, opts.maxWidth, scale) : String(text == null ? '' : text).split('\n');
    for (let row = 0; row < lines.length; row++) {
      const line = lines[row];
      const lineW = this.measure(line, scale);
      let startX = x;
      if (opts.align === 'center') startX += ((opts.maxWidth || 0) - lineW) / 2;
      else if (opts.align === 'right') startX += (opts.maxWidth || 0) - lineW;
      const lineY = y + row * this.lineHeight * scale;
      let penX = startX;
      for (let i = 0; i < line.length; i++) {
        const g = this.glyph(line.charAt(i));
        if (!g || !g.width || !g.height) { if (g) penX += g.xadvance * scale; continue; }
        const dw = g.width * scale;
        const dh = g.height * scale;
        const dx = Math.round(penX + g.xoffset * scale);
        const dy = Math.round(lineY + this.ascent * scale + g.yoffset * scale);
        const isTinted = alpha === undefined;
        const img = isTinted ? this.tinted(g, color) : this.image;
        const sx = isTinted ? 0 : g.x;
        const sy = isTinted ? 0 : g.y;
        if (passes.length) {
          const passAlpha = baseAlpha * (alpha === undefined ? 1 : alpha);
          for (const p of passes) {
            ctx.globalAlpha = passAlpha * p.alpha;
            ctx.drawImage(this.tinted(g, p.color), 0, 0, g.width, g.height,
              dx + Math.round(p.ox * scale), dy + Math.round(p.oy * scale), dw, dh);
          }
          ctx.globalAlpha = passAlpha;
        }
        ctx.drawImage(img, sx, sy, g.width, g.height, dx, dy, dw, dh);
        penX += g.xadvance * scale;
      }
    }
    ctx.restore();
  }
}

class UIButton {
  constructor(x, y, style, label, data) {
    this.x = x;
    this.y = y;
    this.w = style.w;
    this.h = style.h;
    this.style = style;
    this.label = label || '';
    this.data = data === undefined ? null : data;
    this.textColor = null;
    this.state = 0; // NORMAL / HOVER / PRESSED / DISABLED
    this.enabled = true;
  }

  contains(px, py, ui) {
    const by = ui.h - py;
    return px >= this.x && px < this.x + this.w && by >= this.y && by < this.y + this.h;
  }

  down(px, py, ui) {
    if (!this.enabled || !this.contains(px, py, ui)) return false;
    if (this.state === 0 || this.state === 1) this.state = 2;
    return true;
  }

  move(px, py, ui) {
    if (!this.enabled) return false;
    this.state = this.contains(px, py, ui) ? (this.state === 2 ? 2 : 1) : 0;
    return this.state !== 0;
  }

  up(px, py, ui) {
    if (!this.enabled) return false;
    const inside = this.contains(px, py, ui);
    if (this.state === 2 && inside) this.state = 0;
    else this.state = inside ? 1 : 0;
    return this.state === 0 && inside && this.state !== 3;
  }

  click(px, py, ui) {
    return this.enabled && this.contains(px, py, ui);
  }

  reset() {
    if (this.enabled) this.state = 0;
  }
}

function drawNinePatch(ctx, image, patch, dx, dy, dw, dh, ui) {
  if (!image) return;
  const xs = [patch[0], patch[1], patch[2], patch[3]];
  const ys = [patch[4], patch[5], patch[6], patch[7]];
  const left = Math.min(xs[1] - xs[0], Math.max(1, dw / 2));
  const right = Math.min(xs[3] - xs[2], Math.max(1, dw / 2));
  const top = Math.min(ys[1] - ys[0], Math.max(1, dh / 2));
  const bottom = Math.min(ys[3] - ys[2], Math.max(1, dh / 2));
  const dxs = [dx, dx + left, dx + dw - right, dx + dw];
  const dys = [dy, dy + top, dy + dh - bottom, dy + dh];
  const sx = [xs[0], xs[1], xs[2], xs[3]];
  const sy = [ys[0], ys[1], ys[2], ys[3]];
  const topY = (bottomEdge) => ui.h - bottomEdge;
  // Source patches are in top-left texture order; destinations are bottom-left
  // logical order, so the bottom destination row must use the bottom source row.
  for (let row = 0; row < 3; row++) {
    const srcRow = 2 - row;
    for (let col = 0; col < 3; col++) {
      const sw = sx[col + 1] - sx[col];
      const sh = sy[srcRow + 1] - sy[srcRow];
      const dW = dxs[col + 1] - dxs[col];
      const dH = dys[row + 1] - dys[row];
      if (sw > 0 && sh > 0 && dW > 0 && dH > 0) {
        ctx.drawImage(image, sx[col], sy[srcRow], sw, sh, dxs[col], topY(dys[row + 1]), dW, dH);
      }
    }
  }
}

class MenuBackground {
  constructor() {
    this.plates = [
      { x: 0, y: 200, w: 752, h: 447 },
      { x: 1250, y: 0, w: -752, h: 447 },
      { x: 1024, y: 150, w: 752, h: 447 },
      { x: 2300, y: 50, w: -752, h: 447 },
      { x: 300, y: 700, w: 752, h: 447 },
      { x: 1150, y: 0, w: -752, h: 447 },
      { x: 1224, y: 650, w: 752, h: 447 },
      { x: 2100, y: 950, w: -752, h: 447 },
    ];
    this.floaters = [
      { x: -150, y: 150, w: 114, h: 104, v: 36, src: MENU_BG.floatA },
      { x: -300, y: 265, w: 114, h: 104, v: 41, src: MENU_BG.floatA },
      { x: -600, y: 385, w: 114, h: 104, v: 48, src: MENU_BG.floatA },
      { x: -150, y: 200, w: 216, h: 207, v: 255, src: MENU_BG.floatC },
      { x: -600, y: 582, w: 102, h: 104, v: 210, src: MENU_BG.floatB },
    ];
  }

  draw(ui, deltaMs) {
    const ctx = ui.ctx;
    const img = ui.images[MENU_BG_IMAGE];
    const d = Math.max(0, Math.min(100, deltaMs || 0));
    ui.drawRegionCover(img, MENU_BG.scene);

    for (const p of this.plates) {
      p.x -= d / 50;
      if (Math.max(p.x, p.x + p.w) < 0) p.x = 2048 + Math.abs(p.w);
      ui.drawRegion(img, MENU_BG.plate, p.x, p.y, p.w, p.h);
    }
    for (const f of this.floaters) {
      f.x += f.v * d / 1000;
      if (f.x > ui.w + 300) f.x = -300;
      ui.drawRegion(img, f.src, f.x, f.y, f.w, f.h);
    }

    const i4 = ui.w < 800 ? 0 : Math.floor((ui.w - 800) / 16);
    const lx = 100 + i4;
    // Mobile/portrait menu: the logo sits at the top-left over a wooden
    // curtain that runs the full screen height, well clear of the exit row.
    const ly = ui.h - (18 + i4) - MENU_BG.logo.h / 2;
    for (let i = 0; i < 15; i++) {
      ui.drawRegion(img, MENU_BG.curtain, lx - MENU_BG.curtain.w / 2, ui.h - (i + 1) * MENU_BG.curtain.h, MENU_BG.curtain.w, MENU_BG.curtain.h);
    }
    ui.drawRegion(img, MENU_BG.logo, lx - MENU_BG.logo.w / 2, ly - MENU_BG.logo.h / 2, MENU_BG.logo.w, MENU_BG.logo.h);
  }
}

const MENU_BG_IMAGE = 'menu_background.png';

class UI {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = assets;
    this.canvasW = canvas.width || 1280;
    this.canvasH = canvas.height || 720;
    // The device pixel ratio the menu is drawn with; the logical size above
    // stays the layout size (see js/display.js).
    this.renderScale = 1;
    this.w = 1280;
    this.h = 720;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.inputScaleX = 1;
    this.inputScaleY = 1;
    this.images = {};
    this.gui = assets && assets.images ? assets.images['texture_gui.png'] : null;
    this.font = null;
    this.ready = false;
    this.toastText = '';
    this.toastUntil = 0;
  }

  async load(onProgress) {
    await loadSubpackage('ui', (p) => { if (onProgress) onProgress(Math.round(p * 0.7)); }, 1);
    const base = (this.assets && this.assets.base || './');
    // The font text and the UI images do not depend on each other, and the
    // texture phase runs at the same time, so everything is fetched together.
    const [loaded, fnt] = await Promise.all([
      Promise.all(UI_IMAGE_NAMES.map((name) => {
        const path = base + 'subpkg/' + name;
        return loadImage(path).catch((e) => {
          console.warn('[DSF] ui image fail', name, e && e.message);
          recordLoadError('ui/' + name + ': ' + (e && e.message));
          return null;
        });
      })),
      readText(base + 'subpkg/font_default_zh.fnt'),
    ]);
    UI_IMAGE_NAMES.forEach((name, i) => { this.images[name] = loaded[i]; });
    if (onProgress) onProgress(80);
    const fontImage = cleanFontImage(this.images['texture_font_zh.png']);
    this.images['texture_font_zh.png'] = fontImage;
    this.font = new BMFont(fnt, fontImage);
    // The GUI atlas is decoded by the texture phase; when both phases run in
    // parallel it may still be missing, so wait for the assets to be done.
    if (this.assets && this.assets.readyPromise && !this.assets.images['texture_gui.png']) {
      await this.assets.readyPromise;
    }
    this.gui = this.assets && this.assets.images ? this.assets.images['texture_gui.png'] : null;
    this.ready = true;
    if (onProgress) onProgress(100);
    return this;
  }

  // The device pixel ratio the menu is drawn with.
  setRenderScale(scale) {
    const s = Number(scale);
    if (!Number.isFinite(s) || s <= 0) return this.renderScale;
    this.renderScale = s;
    return s;
  }

  // Keep the original 1280x720 layout density, but extend the logical canvas
  // along the wider axis so the menu background always fills the visible area.
  setViewport(canvasW, canvasH, inputW, inputH) {
    this.canvasW = canvasW;
    this.canvasH = canvasH;
    const aspect = canvasW / Math.max(1, canvasH);
    const baseAspect = 1280 / 720;
    const wideAspect = 1280 / 576;
    if (aspect >= wideAspect) {
      // Ultra-wide: keep the menu at a readable 1280-wide density and reduce
      // the logical height instead of shrinking every glyph horizontally.
      this.h = 576;
      this.w = Math.max(1280, Math.round(576 * aspect));
    } else if (aspect >= baseAspect) {
      this.w = 1280;
      this.h = Math.max(576, Math.round(1280 / aspect));
    } else {
      this.w = 1280;
      this.h = Math.max(720, Math.round(1280 / aspect));
    }
    this.scale = canvasW / this.w;
    this.offsetX = 0;
    this.offsetY = 0;
    this.inputScaleX = canvasW / (inputW || canvasW);
    this.inputScaleY = canvasH / (inputH || canvasH);
  }

  toLogical(px, py) {
    return [
      (px * this.inputScaleX - this.offsetX) / this.scale,
      (py * this.inputScaleY - this.offsetY) / this.scale,
    ];
  }

  begin() {
    const ctx = this.ctx;
    // The context carries the device scale, so the menu is drawn into the
    // physical pixel canvas while the layout keeps its logical pixels.
    const s = this.renderScale;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = '#0d141d';
    ctx.fillRect(0, 0, this.canvasW + 1, this.canvasH + 1);
    ctx.setTransform(this.scale * s, 0, 0, this.scale * s, this.offsetX * s, this.offsetY * s);
  }

  // Draw an atlas region using the original bottom-left destination coordinates.
  drawRegion(img, src, dx, dy, dw, dh) {
    if (!img || !src || !dw || !dh) return;
    const ctx = this.ctx;
    let left = dx;
    let width = dw;
    let flip = false;
    if (width < 0) { left = dx + dw; width = -dw; flip = true; }
    const top = this.h - (dy + Math.abs(dh));
    if (flip) {
      ctx.save();
      ctx.translate(left + width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(img, src.x, src.y, src.w, src.h, 0, top, width, Math.abs(dh));
      ctx.restore();
    } else {
      ctx.drawImage(img, src.x, src.y, src.w, src.h, left, top, width, Math.abs(dh));
    }
  }

  drawRegionCover(img, src) {
    if (!img || !src) return;
    const scale = Math.max(this.w / src.w, this.h / src.h);
    const dw = src.w * scale;
    const dh = src.h * scale;
    this.drawRegion(img, src, (this.w - dw) / 2, (this.h - dh) / 2, dw, dh);
  }

  // Run drawFn with the canvas clipped to a scroll viewport. Coordinates use
  // the original bottom-left logical system; the current transform is kept.
  clipped(x, y, w, h, drawFn) {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, this.h - (y + h), w, h);
    ctx.clip();
    try { drawFn(); } finally { ctx.restore(); }
  }

  ninePatch(patch, x, y, w, h, image) {
    drawNinePatch(this.ctx, image || this.gui, patch, x, y, w, h, this);
  }

  text(value, x, y, options) {
    const opts = options || {};
    if (this.font && this.font.glyphs.size && this.images['texture_font_zh.png']) {
      // Menu coordinates are bottom-left: y is the text baseline. Convert it
      // into the y-down line top, then let draw() advance lines downward.
      const scale = this.font.scaleFor(opts);
      this.font.draw(this.ctx, value, x, this.h - y - this.font.capHeight * scale, opts);
      return;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = opts.color || COLORS.white;
    ctx.font = '20px sans-serif';
    ctx.textBaseline = 'alphabetic';
    const lines = opts.maxWidth > 0 ? [String(value || '')] : String(value || '').split('\n');
    lines.forEach((line, i) => {
      let px = x;
      if (opts.align === 'center') px += ((opts.maxWidth || 0) - ctx.measureText(line).width) / 2;
      else if (opts.align === 'right') px += (opts.maxWidth || 0) - ctx.measureText(line).width;
      ctx.fillText(line, px, this.h - y + i * LAYOUT.fontLineHeight);
    });
    ctx.restore();
  }

  measure(value, options) { return this.font ? this.font.measure(String(value == null ? '' : value), this.font.scaleFor(options)) : String(value || '').length * 14; }
  wrap(value, maxWidth, options) { return this.font ? this.font.wrap(value, maxWidth, this.font.scaleFor(options)) : [String(value || '')]; }
  lineHeight(options) { return this.font ? this.font.lineHeight * this.font.scaleFor(options) : LAYOUT.fontLineHeight; }

  drawButton(button) {
    const img = this.gui;
    if (!img) {
      // The GUI atlas lives in the "ui" subpackage. Without it the button
      // would vanish entirely and the screen could not be left, so draw a
      // plain frame and keep the label readable.
      this.drawFallbackButton(button);
      return;
    }
    const s = button.style;
    const state = button.enabled ? Math.min(button.state, 2) : 3;
    const fx = s.fx[state] === undefined ? s.fx[s.fx.length - 1] : s.fx[state];
    const fy = s.fy[state] === undefined ? s.fy[s.fy.length - 1] : s.fy[state];
    this.drawRegion(img, { x: fx, y: fy, w: button.w, h: button.h }, button.x, button.y, button.w, button.h);
    if (!button.label) return;
    const color = button.textColor || COLORS.white;
    // Screens with scaled rows (e.g. the login form on a short viewport) set
    // these explicitly so the caption stays centred in the button instead of
    // sitting at the hard-coded 17px offset of a native-height frame.
    const scale = button.textScale || 1;
    const textY = button.textOffsetY == null ? 17 * scale : button.textOffsetY;
    const shadowY = button.textShadowOffsetY == null
      ? textY - scale : button.textShadowOffsetY;
    if (color !== COLORS.black) {
      this.ctx.save();
      this.ctx.globalAlpha *= 0.45;
      this.text(button.label, button.x, button.y + shadowY, {
        maxWidth: button.w, align: 'center', color: COLORS.black, scale,
      });
      this.ctx.restore();
    }
    this.text(button.label, button.x + 1, button.y + textY, {
      maxWidth: button.w, align: 'center', color, fx: 'button', scale,
    });
  }

  // Minimal stand-in for an atlas button so the menus stay usable when the
  // subpackage textures are unavailable.
  drawFallbackButton(button) {
    const ctx = this.ctx;
    const top = this.h - (button.y + button.h);
    ctx.save();
    ctx.fillStyle = 'rgba(20,26,34,0.88)';
    ctx.fillRect(button.x, top, button.w, button.h);
    ctx.strokeStyle = button.state === 2 ? COLORS.green : 'rgba(190,200,215,0.75)';
    ctx.lineWidth = 2;
    ctx.strokeRect(button.x + 1, top + 1, button.w - 2, button.h - 2);
    ctx.restore();
    if (!button.label) return;
    const scale = button.textScale || 1;
    const textY = button.textOffsetY == null ? 17 * scale : button.textOffsetY;
    this.text(button.label, button.x + 1, button.y + textY, {
      maxWidth: button.w, align: 'center', color: button.textColor || COLORS.white, scale,
    });
  }

  showToast(text, now) {
    this.toastText = text;
    this.toastUntil = now + 1800;
  }

  drawToast(now) {
    if (!this.toastText || now > this.toastUntil) return;
    const ctx = this.ctx;
    const w = Math.min(this.w - 40, Math.max(260, this.measure(this.toastText) + 48));
    const x = (this.w - w) / 2;
    const y = 34;
    ctx.save();
    ctx.fillStyle = COLORS.toastBg;
    ctx.fillRect(x, this.h - y - 46, w, 46);
    this.text(this.toastText, x + 20, y + 13, { maxWidth: w - 40, color: COLORS.white });
    ctx.restore();
  }
}

module.exports = {
  UI, UIButton, BMFont, MenuBackground,
  drawNinePatch, readText, loadSubpackage,
  resolveFontFx, fontFxPasses,
};
