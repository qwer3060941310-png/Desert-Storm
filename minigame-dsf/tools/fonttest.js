// Font effect gate: the original one-blit-per-glyph path must stay untouched,
// while opt-in presets add predictable keylines/bevels/halos and scaling.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { BMFont, UI, resolveFontFx, fontFxPasses } = require('../js/ui.js');
const { FONT_FX } = require('../js/ui-config.js');
const { Game } = require('../js/game.js');

const root = path.join(__dirname, '..');
const fnt = fs.readFileSync(path.join(root, 'subpkg', 'font_default_zh.fnt'), 'utf8');
const font = new BMFont(fnt, { width: 2048, height: 751 });

// --- presets and pass expansion ---
assert.strictEqual(font.size, 21, 'the fnt header size is parsed');
assert.strictEqual(resolveFontFx(null), null);
assert.strictEqual(resolveFontFx('nope'), null, 'unknown presets are inert');
assert.strictEqual(resolveFontFx('title'), FONT_FX.title);
const custom = { shadow: { dx: 2, dy: 3 } };
assert.strictEqual(resolveFontFx(custom), custom, 'raw fx objects pass through');
assert.strictEqual(fontFxPasses(null).length, 0);
assert.strictEqual(fontFxPasses(resolveFontFx('hud')).length, 1, 'HUD adds one keyline pass');
assert.strictEqual(fontFxPasses(resolveFontFx('button')).length, 1);
assert.strictEqual(fontFxPasses(resolveFontFx('title')).length, 3, 'title = bevel + drop shadow');
assert.strictEqual(fontFxPasses(resolveFontFx('highlight')).length, 12, 'highlight = 8-way keyline + 4-way halo');
const titlePasses = fontFxPasses(resolveFontFx('title'));
assert.deepStrictEqual(titlePasses.map(p => [p.ox, p.oy]), [[-1, -1], [1, 1], [1, 2]]);
for (const p of fontFxPasses(resolveFontFx('highlight'))) {
  assert.ok(p.alpha > 0 && p.alpha < 1, 'effect passes are translucent');
}

// --- scale helpers ---
assert.strictEqual(font.scaleFor(), 1);
assert.strictEqual(font.scaleFor({ scale: 0 }), 1);
assert.strictEqual(font.scaleFor({ scale: 2 }), 2);
assert.strictEqual(font.scaleFor({ scale: 99 }), 4, 'scale is clamped');
assert.strictEqual(font.scaleFor({ scale: -1 }), 1);
const aAdvance = font.glyph('A').xadvance;
assert.strictEqual(font.measure('AA'), aAdvance * 2, 'unscaled measurement is unchanged');
assert.strictEqual(font.measure('AA', 2), aAdvance * 4, 'measurement follows the scale');
assert.deepStrictEqual(font.wrap('AAAA', aAdvance * 2.5), ['AA', 'AA']);
assert.deepStrictEqual(font.wrap('AAAA', aAdvance * 2.5, 2), ['A', 'A', 'A', 'A']);

// --- the default draw path is byte-for-byte the old behaviour ---
function recorder() {
  const calls = [];
  return {
    calls,
    ctx: {
      globalAlpha: 1,
      save() {}, restore() {},
      drawImage(...args) { calls.push(args); },
    },
  };
}
const plain = recorder();
font.draw(plain.ctx, 'Ag', 10, 100, { color: '#ffffff' });
assert.strictEqual(plain.calls.length, 2, 'no fx means one blit per glyph');
assert.deepStrictEqual(plain.calls.map(c => [c[5], c[6], c[7], c[8]]), [
  [10 + font.glyph('A').xoffset, 100 + font.ascent + font.glyph('A').yoffset,
    font.glyph('A').width, font.glyph('A').height],
  [10 + aAdvance + font.glyph('g').xoffset, 100 + font.ascent + font.glyph('g').yoffset,
    font.glyph('g').width, font.glyph('g').height],
]);
assert.strictEqual(plain.calls[0][1], font.glyph('A').x, 'plain colours still blit straight from the atlas');
const scaled = recorder();
font.draw(scaled.ctx, 'A', 10, 100, { color: '#ffffff', scale: 2 });
assert.strictEqual(scaled.calls.length, 1);
assert.strictEqual(scaled.calls[0][7], font.glyph('A').width * 2);
assert.strictEqual(scaled.calls[0][8], font.glyph('A').height * 2);
assert.strictEqual(scaled.calls[0][5], Math.round(10 + font.glyph('A').xoffset * 2));
const wrapped = recorder();
font.draw(wrapped.ctx, 'A\nA', 10, 100, { color: '#ffffff', scale: 2 });
assert.strictEqual(wrapped.calls[1][6] - wrapped.calls[0][6], font.lineHeight * 2,
  'line spacing scales with the glyphs');

// --- effects are ordered: passes first, main glyph last, alpha restored ---
const fxRec = recorder();
font.draw(fxRec.ctx, 'A', 10, 100, { color: '#ffffff', fx: 'title' });
assert.strictEqual(fxRec.calls.length, 4, 'title draws 3 passes plus the glyph');
const main = fxRec.calls[3];
assert.strictEqual(main[1], font.glyph('A').x, 'the last blit is the real glyph');
for (let i = 0; i < 3; i++) {
  assert.strictEqual(fxRec.calls[i][5], main[5] + titlePasses[i].ox, 'pass x offsets');
  assert.strictEqual(fxRec.calls[i][6], main[6] + titlePasses[i].oy, 'pass y offsets');
  assert.strictEqual(fxRec.calls[i][1], 0, 'tinted copies come from cached canvases');
}
assert.strictEqual(fxRec.ctx.globalAlpha, 1, 'globalAlpha is restored after a pass');

const customRec = recorder();
customRec.ctx.globalAlpha = 0.5;
font.draw(customRec.ctx, 'A', 10, 100, { color: '#ff0000', fx: 'hud' });
assert.strictEqual(customRec.calls.length, 2);
assert.strictEqual(customRec.ctx.globalAlpha, 0.5, 'caller alpha survives an fx draw');
assert.strictEqual(customRec.calls[0][2], 0, 'shadow pass is a cached tinted canvas');
assert.strictEqual(customRec.calls[1][1], 0, 'tinted main glyph is also cached');

// --- UI wrappers keep the baseline and metrics in sync with the scale ---
const uiCalls = [];
const ui = Object.create(UI.prototype);
ui.ctx = {};
ui.h = 720;
ui.font = {
  glyphs: new Map([['A'.charCodeAt(0), {}]]),
  capHeight: 17,
  lineHeight: 22,
  scaleFor: font.scaleFor.bind(font),
  measure: font.measure.bind(font),
  wrap: font.wrap.bind(font),
  draw(ctx, value, x, y, opts) { uiCalls.push({ value, x, y, opts }); },
};
ui.images = { 'texture_font_zh.png': {} };
ui.text('A', 50, 100, { fx: 'title', scale: 2 });
assert.strictEqual(uiCalls[0].y, 720 - 100 - 17 * 2, 'scaled text keeps its baseline');
assert.strictEqual(uiCalls[0].opts.fx, 'title');
assert.strictEqual(ui.measure('AA', { scale: 2 }), aAdvance * 4);
assert.strictEqual(ui.lineHeight({ scale: 2 }), 44);
assert.deepStrictEqual(ui.wrap('AAAA', aAdvance * 2.5, { scale: 2 }), ['A', 'A', 'A', 'A']);
ui.text('A', 50, 100, {});
assert.strictEqual(uiCalls[1].y, 720 - 100 - 17, 'unscaled baseline unchanged');

// --- HUD opts into the keyline by default, and can turn it off ---
const ctxStub = new Proxy({}, {
  get(t, k) {
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const game = new Game({ width: 1280, height: 720, getContext: () => ctxStub }, () => {}, null,
  { getItem: () => null, setItem() {}, removeItem() {} });
const hudOpts = [];
const savedFont = game.ui.font;
const savedImage = game.ui.images['texture_font_zh.png'];
game.ui.font = {
  glyphs: new Map([['A'.charCodeAt(0), {}]]),
  draw(ctx, value, x, y, opts) { hudOpts.push(opts); },
};
game.ui.images['texture_font_zh.png'] = {};
game.hud.label('A', 0, 0, { color: '#ffffff' });
assert.strictEqual(hudOpts[0].fx, 'hud', 'HUD text gets a keyline over the map');
game.hud.label('A', 0, 0, { color: '#000000', fx: null });
assert.strictEqual(hudOpts[1].fx, null, 'pre-shadowed labels opt out');
game.ui.font = savedFont;
game.ui.images['texture_font_zh.png'] = savedImage;

// --- loading screen text gets the same stamped-metal keyline ---
const { LoadingScreen } = require('../js/loading.js');
const loadingCalls = [];
const loadingCtx = new Proxy({}, {
  get(t, k) {
    if (k === 'fillText') return (...a) => loadingCalls.push(['fillText', ...a]);
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const loading = new LoadingScreen({ base: './' });
loading.images = {
  bg: { width: 2048, height: 1152 },
  slot: { width: 951, height: 72 },
  fill: { width: 676, height: 72 },
};
loading.setRatio(0.72);
loading.draw(loadingCtx, 1280, 720, 1);
const l = loading.layout(1280, 720);
const loadingTexts = loadingCalls.filter(c => c[1] === 'LOADING');
assert.ok(loadingTexts.length >= 6, 'LOADING has a keyline and a drop shadow');
assert.strictEqual(loadingTexts[loadingTexts.length - 1][2], l.labelX);
const pctTexts = loadingCalls.filter(c => c[1] === '72%');
assert.ok(pctTexts.length >= 6, 'the percentage has a keyline and a drop shadow');
assert.strictEqual(pctTexts[pctTexts.length - 1][3], l.pctY);

console.log('FONT_OK presets scale default-path fx-orders hud loading');
