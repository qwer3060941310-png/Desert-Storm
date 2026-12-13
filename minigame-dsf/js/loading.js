// First-launch loading screen.
//
// The layout follows the design artwork (背景图 / 进度 / 进度槽 / 进度百分比):
// the battle commander artwork fills the screen, a metallic slot sits near the
// bottom with the golden fill growing from the left and the blue glow at its
// leading edge, "LOADING" above the left end and the real percentage inside
// the right end.
//
// The percentage asset of the design folder is a static "72%" sample, so the
// number is drawn at runtime to show the real download progress.
const { loadImage } = require('./sprites.js');
const { bootProgress } = require('./boot-progress.js');

// The artwork boxes are 72 rows tall; these are the rows that actually carry
// pixels, so the slot, the golden body and the percentage keep the
// proportions of the design instead of a guessed bar height.
//   进度槽.png 951x72 - the metal band runs from row 11 to row 58.
//   进度.png   676x72 - the golden body runs from row 20 to row 48, the blue
//                       glow cap from column 620 to column 676.
//   进度百分比.png 65x27 - the sample number is 27/72 of the box height.
const BOX_H = 72;
const SLOT_W = 951;
const SLOT_TOP = 11;
const SLOT_BOTTOM = 58;
const FILL_W = 676;
const FILL_H = 72;
const BODY_END = 620;
const CAP_START = 620;
const CAP_END = 676;
const PCT_BOX_H = 27;

// The subtitle "BATTLEFIELD COMMANDER" of the artwork ends at this row of the
// 1152 tall background; the label must never be pushed into it.
const ART_H = 1152;
const ART_SUBTITLE_END = 1012;

const GOLD = '#e8d5a0';
const WHITE = '#ffffff';

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

class LoadingScreen {
  constructor(options) {
    const o = options || {};
    this.base = o.base || './';
    this.images = { bg: null, slot: null, fill: null };
    this.ratio = 0;
    this.alpha = 1;
    this.fadeMs = 0;
    this.fading = false;
    this.fadeDuration = o.fadeDuration || 420;
    this.loaded = false;
  }

  // The three artwork files live in the main package, so they are available
  // as soon as the code package is there.
  async load() {
    const files = [['bg', 'bg.jpg'], ['slot', 'bar_slot.png'], ['fill', 'bar_fill.png']];
    await Promise.all(files.map(async ([key, name]) => {
      const img = await loadImage(this.base + 'assets/loading/' + name).catch((e) => {
        console.warn('[DSF] loading art fail', name, e && e.message);
        return null;
      });
      this.images[key] = img;
      bootProgress.reportFile('main');
    }));
    this.loaded = true;
    return this;
  }

  setRatio(ratio) { this.ratio = Math.max(0, Math.min(1, ratio || 0)); }

  startFade() { this.fading = true; }

  update(deltaMs) {
    if (!this.fading) return this.alpha;
    this.fadeMs += deltaMs || 0;
    this.alpha = Math.max(0, 1 - this.fadeMs / this.fadeDuration);
    return this.alpha;
  }

  // The background artwork is scaled to cover the screen. It is anchored to
  // the bottom so a wide screen never pushes the title into the progress bar.
  backgroundRect(w, h) {
    const bg = this.images.bg;
    if (!bg || !bg.width || !bg.height) return null;
    const scale = Math.max(w / bg.width, h / bg.height);
    const dw = bg.width * scale;
    const dh = bg.height * scale;
    return { x: (w - dw) / 2, y: h - dh, w: dw, h: dh, scale };
  }

  // The layout scales with the canvas, so the same screen works on a phone
  // in landscape and on a desktop browser window.
  layout(w, h) {
    const barW = clamp(Math.round(w * 0.46), 240, 920);
    // The slot keeps the 951:72 aspect of the artwork, so the metal band and
    // the golden body stay as thin as the design intends.
    const boxH = clamp(Math.round(barW * BOX_H / SLOT_W), 16, 80);
    const bandH = Math.round(boxH * (SLOT_BOTTOM - SLOT_TOP) / BOX_H);
    const bandBottom = Math.round(h * 0.955);
    const bandTop = bandBottom - bandH;
    const boxTop = bandTop - Math.round(boxH * SLOT_TOP / BOX_H);
    const boxX = Math.round((w - barW) / 2);
    const labelSize = clamp(Math.round(boxH * 0.36), 11, 20);
    const pctSize = clamp(Math.round(boxH * PCT_BOX_H / BOX_H), 11, 26);
    const inset = Math.round(barW * 0.014);

    // "LOADING" sits above the left end of the bar - unless the artwork
    // subtitle is in the way, then it moves inside the slot.
    const bgRect = this.backgroundRect(w, h);
    const subtitleBottom = bgRect ? bgRect.y + ART_SUBTITLE_END * bgRect.scale : 0;
    const labelGap = Math.max(3, Math.round(boxH * 0.06));
    let labelY = bandTop - labelGap;
    let labelBaseline = 'alphabetic';
    if (labelY - labelSize < subtitleBottom + 4) {
      labelY = bandTop + Math.round(bandH / 2);
      labelBaseline = 'middle';
    }

    return {
      boxX, boxTop, barW, boxH, bandTop, bandH, labelSize, pctSize, inset,
      labelX: boxX + Math.round(barW * 0.012),
      labelY, labelBaseline,
      pctRight: boxX + barW - inset,
      pctY: bandTop + bandH / 2,
    };
  }

  draw(ctx, w, h, alpha) {
    if (!ctx) return;
    const a = alpha === undefined ? this.alpha : alpha;
    ctx.save();
    if (a < 1) ctx.globalAlpha = Math.max(0, Math.min(1, a));

    // The artwork fills the screen, cropped like a background image.
    const bg = this.images.bg;
    const bgRect = this.backgroundRect(w, h);
    if (bgRect) {
      ctx.drawImage(bg, bgRect.x, bgRect.y, bgRect.w, bgRect.h);
    } else {
      ctx.fillStyle = '#0d141d';
      ctx.fillRect(0, 0, w, h);
    }

    // A soft scrim keeps the bar readable over the bright sand.
    const scrimH = Math.round(h * 0.28);
    if (ctx.createLinearGradient) {
      const grad = ctx.createLinearGradient(0, h - scrimH, 0, h);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.5)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, h - scrimH, w, scrimH);
    }

    const L = this.layout(w, h);
    const slot = this.images.slot;
    if (slot && slot.width) ctx.drawImage(slot, L.boxX, L.boxTop, L.barW, L.boxH);

    const fill = this.images.fill;
    const fillW = Math.round(L.barW * this.ratio);
    if (fill && fill.width && fillW > 0) {
      const scale = L.barW / FILL_W;
      const capW = Math.max(8, Math.round((CAP_END - CAP_START) * scale));
      // The golden body keeps its gradient and is revealed by the clip, the
      // blue glow travels with the leading edge.
      ctx.save();
      ctx.beginPath();
      ctx.rect(L.boxX, L.boxTop, fillW, L.boxH);
      ctx.clip();
      ctx.drawImage(fill, 0, 0, BODY_END, FILL_H,
        L.boxX, L.boxTop, Math.round(BODY_END * scale), L.boxH);
      ctx.restore();
      ctx.drawImage(fill, CAP_START, 0, CAP_END - CAP_START, FILL_H,
        L.boxX + fillW - capW, L.boxTop, capW, L.boxH);
    }

    // A thin dark keyline gives the boot text the same stamped-metal look as
    // the in-game font, without depending on the UI subpackage being loaded.
    const keyline = (value, tx, ty, fill) => {
      ctx.fillStyle = 'rgba(3,6,10,0.9)';
      ctx.fillText(value, tx - 1, ty);
      ctx.fillText(value, tx + 1, ty);
      ctx.fillText(value, tx, ty - 1);
      ctx.fillText(value, tx, ty + 1);
      ctx.fillStyle = fill;
      ctx.fillText(value, tx, ty);
    };

    // "LOADING" above the left end of the bar.
    ctx.textAlign = 'left';
    ctx.textBaseline = L.labelBaseline;
    ctx.font = `bold ${L.labelSize}px sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillText('LOADING', L.labelX + 1, L.labelY + 1);
    keyline('LOADING', L.labelX, L.labelY, GOLD);

    // The real percentage inside the right end of the bar.
    const pct = Math.round(this.ratio * 100) + '%';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${L.pctSize}px sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText(pct, L.pctRight + 1, L.pctY + 1);
    keyline(pct, L.pctRight, L.pctY, WHITE);
    ctx.restore();
  }
}

module.exports = { LoadingScreen };
