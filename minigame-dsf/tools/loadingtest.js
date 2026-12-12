// Gate for the first-launch loading screen.
//
// The screen has to follow the design artwork (the metallic slot, the golden
// fill with its blue glow cap and the real percentage) and the bar has to
// follow the real download: the ratio of the finished files.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { LoadingScreen } = require('../js/loading.js');
const { BootProgress, bootProgress } = require('../js/boot-progress.js');
const { BOOT_GROUPS, BOOT_FILE_COUNT, BOOT_BYTES } = require('../js/boot-manifest.js');

const root = path.join(__dirname, '..');

// --- The boot manifest describes the files that are really downloaded ---
const mainFiles = BOOT_GROUPS.main.map(f => f[0]);
for (const f of ['assets/loading/bg.jpg', 'assets/loading/bar_slot.png', 'assets/loading/bar_fill.png']) {
  assert.ok(mainFiles.includes(f), `the loading artwork must be part of the boot: ${f}`);
}
const GROUP_DIR = { ui: 'subpkg', audio: 'audio', main: '' };
for (const group of Object.keys(BOOT_GROUPS)) {
  for (const [name, size] of BOOT_GROUPS[group]) {
    const p = path.join(root, GROUP_DIR[group], name);
    assert.ok(fs.existsSync(p), `manifest file missing: ${group}/${name}`);
    assert.strictEqual(fs.statSync(p).size, size, `manifest size is stale: ${group}/${name}`);
  }
}
assert.strictEqual(BOOT_FILE_COUNT,
  Object.keys(BOOT_GROUPS).reduce((n, g) => n + BOOT_GROUPS[g].length, 0),
  'the file count must match the manifest');
assert.ok(BOOT_FILE_COUNT >= 40, 'the boot really fetches dozens of files');

// --- The progress follows the finished files ---
const progress = new BootProgress();
assert.strictEqual(progress.ratio(), 0, 'the bar starts empty');
const uiTotal = BOOT_BYTES.ui;
progress.reportBytes('ui', 0, uiTotal);
assert.strictEqual(progress.done.ui, 0, 'no bytes means no finished file');
progress.reportBytes('ui', uiTotal / 2, uiTotal);
const half = progress.done.ui;
assert.ok(half > 0 && half < BOOT_GROUPS.ui.length, 'half the bytes finish some files');
progress.reportBytes('ui', uiTotal / 2 - 1, uiTotal);
assert.ok(progress.done.ui <= half, 'the progress never goes backwards');
progress.reportBytes('ui', uiTotal, uiTotal);
assert.strictEqual(progress.done.ui, BOOT_GROUPS.ui.length, 'a finished download finishes every file');
for (let i = 0; i < BOOT_GROUPS.main.length; i++) progress.reportFile('main');
assert.strictEqual(progress.done.main, BOOT_GROUPS.main.length);
progress.reportBytes('audio', BOOT_BYTES.audio, BOOT_BYTES.audio);
assert.strictEqual(progress.done.audio, BOOT_GROUPS.audio.length);
assert.strictEqual(progress.ratio(), 1, 'the bar is full when every file is there');
progress.reportFile('main');
assert.strictEqual(progress.ratio(), 1, 'a file that is counted twice must not overflow the bar');

// The shared instance follows the same rules and notifies its listeners.
const seen = [];
bootProgress.onChange(r => seen.push(r));
bootProgress.reportFile('main');
assert.ok(seen.length > 0, 'the loading screen is notified about the progress');
assert.ok(seen[seen.length - 1] > 0, 'the ratio grows with the finished files');

// --- The layout follows the artwork on every canvas ---
const loading = new LoadingScreen({ base: './' });
loading.images = {
  bg: { width: 2048, height: 1152 },
  slot: { width: 951, height: 72 },
  fill: { width: 676, height: 72 },
};

const SIZES = [
  [1920, 1080], [1280, 720], [1024, 768], [844, 390], [812, 375], [667, 375], [640, 360], [390, 844],
];
for (const [w, h] of SIZES) {
  const L = loading.layout(w, h);
  const tag = `${w}x${h}`;
  assert.ok(L.barW > 0 && L.boxH > 0, `${tag}: the bar needs a size`);
  assert.ok(L.boxX >= 0 && L.boxX + L.barW <= w, `${tag}: the bar must stay on the screen`);
  assert.ok(L.boxTop >= 0 && L.boxTop + L.boxH <= h, `${tag}: the bar must stay on the screen`);
  // The slot keeps the 951:72 aspect of the artwork.
  const aspect = L.barW / L.boxH;
  assert.ok(Math.abs(aspect - 951 / 72) < 0.5, `${tag}: the slot aspect is ${aspect}`);
  // The visible band sits at the bottom of the screen.
  const bandBottom = L.bandTop + L.bandH;
  assert.ok(Math.abs(bandBottom - h * 0.955) <= 1.5, `${tag}: the bar must sit at the bottom`);
  assert.ok(bandBottom <= h, `${tag}: the bar must not leave the screen`);
  // The label is either above the bar or, when the artwork subtitle is in the
  // way, inside the slot - never on top of the subtitle.
  const bgRect = loading.backgroundRect(w, h);
  const subtitleBottom = bgRect.y + 1012 * bgRect.scale;
  assert.ok(L.labelY - L.labelSize >= 0, `${tag}: the label must stay on the screen`);
  if (L.labelBaseline === 'middle') {
    assert.ok(L.labelY > L.bandTop && L.labelY < L.bandTop + L.bandH,
      `${tag}: the label inside the bar is centred in it`);
  } else {
    assert.ok(L.labelY <= L.bandTop, `${tag}: the label sits above the bar`);
    assert.ok(L.labelY - L.labelSize >= subtitleBottom,
      `${tag}: the label must not cover the artwork subtitle`);
  }
  // The percentage sits inside the right end of the slot.
  assert.ok(L.pctRight <= L.boxX + L.barW, `${tag}: the percentage must stay inside the bar`);
  assert.ok(L.pctRight > L.boxX + L.barW * 0.6, `${tag}: the percentage belongs to the right end`);
  assert.ok(L.pctY - L.pctSize / 2 >= L.bandTop - 1 && L.pctY + L.pctSize / 2 <= L.bandTop + L.bandH + 1,
    `${tag}: the percentage is centred in the bar`);
  assert.ok(L.pctSize >= 11 && L.labelSize >= 10, `${tag}: the text must stay readable`);
}

// The background covers the screen and is anchored to the bottom, so a wide
// screen never pushes the artwork title into the bar.
const wide = loading.backgroundRect(1200, 500);
assert.ok(wide.w >= 1200 && wide.h >= 500, 'the artwork must cover the screen');
assert.ok(Math.abs(wide.y + wide.h - 500) < 0.01, 'the artwork is anchored to the bottom');
const exact = loading.backgroundRect(1280, 720);
assert.ok(Math.abs(exact.w - 1280) < 0.01 && Math.abs(exact.h - 720) < 0.01,
  'a 16:9 screen shows the artwork uncut');

// --- The drawing uses the artwork ---
const calls = [];
const ctxStub = new Proxy({}, {
  get(t, k) {
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (k === 'drawImage') return (...a) => calls.push(['drawImage', ...a]);
    if (k === 'fillRect') return (...a) => calls.push(['fillRect', ...a]);
    if (k === 'fillText') return (...a) => calls.push(['fillText', ...a]);
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
loading.setRatio(0.72);
loading.draw(ctxStub, 1280, 720, 1);
const L = loading.layout(1280, 720);
const images = calls.filter(c => c[0] === 'drawImage');
assert.strictEqual(images[0][1], loading.images.bg, 'the artwork is drawn first');
assert.ok(Math.abs(images[0][2] - (1280 - images[0][4]) / 2) < 0.01, 'the artwork is centred');
const slotCall = images.find(c => c[1] === loading.images.slot);
assert.ok(slotCall, 'the metal slot must be drawn');
assert.strictEqual(slotCall[2], L.boxX);
assert.strictEqual(slotCall[3], L.boxTop);
assert.strictEqual(slotCall[4], L.barW);
assert.strictEqual(slotCall[5], L.boxH);
// The golden body is clipped to the progress, the blue glow rides the front.
const bodyCall = images.find(c => c[1] === loading.images.fill && c[2] === 0);
assert.ok(bodyCall, 'the golden body must be drawn');
assert.strictEqual(bodyCall[8], Math.round(L.barW * 620 / 676), 'the body keeps the artwork scale');
const capCall = images.find(c => c[1] === loading.images.fill && c[2] === 620);
assert.ok(capCall, 'the glow cap must be drawn');
assert.ok(Math.abs((capCall[6] + capCall[8]) - (L.boxX + L.barW * 0.72)) < 1.5,
  'the glow cap sits at the leading edge');
const texts = calls.filter(c => c[0] === 'fillText');
assert.ok(texts.some(t => t[1] === 'LOADING'), 'the LOADING label must be drawn');
assert.ok(texts.some(t => t[1] === '72%'), 'the real percentage must be drawn');
const pctTexts = texts.filter(t => t[1] === '72%');
assert.ok(pctTexts.length >= 2, 'the percentage is drawn with a shadow');
assert.strictEqual(pctTexts[pctTexts.length - 1][3], L.pctY, 'the percentage is centred');

// The percentage follows the real progress.
loading.setRatio(0.25);
calls.length = 0;
loading.draw(ctxStub, 1280, 720, 1);
assert.ok(calls.some(c => c[0] === 'fillText' && c[1] === '25%'), 'the percentage follows the progress');
loading.setRatio(0.72);

// --- The artwork fades into the home screen ---
const fade = new LoadingScreen({ base: './', fadeDuration: 400 });
assert.strictEqual(fade.update(100), 1, 'the artwork stays until the fade starts');
fade.startFade();
assert.ok(Math.abs(fade.update(200) - 0.5) < 1e-6, 'the fade is linear');
assert.strictEqual(fade.update(200), 0, 'the artwork is gone at the end');
assert.strictEqual(fade.update(200), 0, 'the fade does not restart');

console.log(`LOADING_OK ${SIZES.length} canvas sizes, ${BOOT_FILE_COUNT} boot files, `
  + `ui ${BOOT_GROUPS.ui.length} / audio ${BOOT_GROUPS.audio.length} / main ${BOOT_GROUPS.main.length}`);
