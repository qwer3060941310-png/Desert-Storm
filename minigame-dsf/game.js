// WeChat Mini Game entry point.
// Uses wx.createCanvas() + touch events; falls back to a DOM canvas when the
// game is compiled to H5 by the IDE preview (so both environments work).
const { Game } = require('./js/game.js');
const { Assets } = require('./js/sprites.js');
const { LoadingScreen } = require('./js/loading.js');
const { bootProgress } = require('./js/boot-progress.js');
const { pixelRatioOf, computeRenderScale } = require('./js/display.js');

function getCanvas() {
  if (typeof wx !== 'undefined' && wx.createCanvas) {
    return wx.createCanvas();
  }
  // H5 preview fallback (IDE compiles mini game to a browser canvas).
  if (typeof document !== 'undefined') {
    let c = document.getElementById('gameCanvas');
    if (!c) {
      c = document.createElement('canvas');
      c.id = 'gameCanvas';
      document.body.appendChild(c);
      document.body.style.margin = '0';
      document.body.style.overflow = 'hidden';
    }
    return c;
  }
  throw new Error('No canvas environment');
}

function getRaf() {
  if (typeof requestAnimationFrame !== 'undefined') {
    const host = typeof window !== 'undefined' ? window : globalThis;
    return requestAnimationFrame.bind(host);
  }
  if (typeof wx !== 'undefined' && wx.requestAnimationFrame) return wx.requestAnimationFrame.bind(wx);
  return (fn) => setTimeout(() => fn(Date.now()), 33);
}

const canvas = getCanvas();
// The on-screen canvas is presented at exactly the size the game sets: since
// WeChat 7.0.3 the platform no longer scales it up to the physical screen.
// A canvas of logical size alone is therefore stretched by the system and the
// whole frame turns soft - that is what made the phone picture blurry. The
// backing store carries the device pixels instead and the 2D context is
// scaled by the same factor (see js/display.js).
const SYSTEM_INFO = (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null;
let W = SYSTEM_INFO ? (SYSTEM_INFO.windowWidth || SYSTEM_INFO.screenWidth) : (typeof window !== 'undefined' ? window.innerWidth : 1280);
let H = SYSTEM_INFO ? (SYSTEM_INFO.windowHeight || SYSTEM_INFO.screenHeight) : (typeof window !== 'undefined' ? window.innerHeight : 720);
// The touch coordinates stay in logical pixels: WeChat reports them relative
// to the visible viewport, so every hit test keeps working unchanged.
const DEVICE_PIXEL_RATIO = SYSTEM_INFO && SYSTEM_INFO.pixelRatio
  ? pixelRatioOf(SYSTEM_INFO)
  : pixelRatioOf(typeof window !== 'undefined' ? window.devicePixelRatio : 1);
const RENDER_SCALE = computeRenderScale(W, H, DEVICE_PIXEL_RATIO);

canvas.width = Math.max(1, Math.round(W * RENDER_SCALE));
canvas.height = Math.max(1, Math.round(H * RENDER_SCALE));
// In the browser preview the canvas is a DOM node: its CSS size has to stay
// the logical size, otherwise the backing store would resize the page too.
if (canvas.style) {
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
}

const raf = getRaf();
const assets = new Assets('./');
const game = new Game(canvas, raf, assets);
game.devicePixelRatio = DEVICE_PIXEL_RATIO;
game.setViewport(W, H, W, H);
// The saved quality setting decides the render scale ("auto" renders at the
// device pixel ratio and lets the performance guard lower it).
game.applyRenderQuality(game.settings.renderQuality || 'auto');
game.renderer.offsetY = H * 0.18;
game.setSafeArea(SYSTEM_INFO && SYSTEM_INFO.safeArea, W, H);

// Pointer events: unified touch (wx, multi-touch) + mouse (H5).
if (typeof wx !== 'undefined' && wx.onTouchStart) {
  wx.onTouchStart((e) => game.touchStart(e.touches || (e.changedTouches || []).map(t => ({ ...t }))));
  wx.onTouchMove((e) => game.touchMove(e.touches || []));
  wx.onTouchEnd((e) => game.touchEnd(e.touches || [], e.changedTouches || []));
  wx.onTouchCancel && wx.onTouchCancel((e) => game.touchEnd(e.touches || [], e.changedTouches || []));
} else if (typeof canvas.addEventListener === 'function') {
  canvas.addEventListener('mousedown', (e) => game.pointerDown(e.clientX, e.clientY));
  canvas.addEventListener('mousemove', (e) => game.pointerMove(e.clientX, e.clientY));
  canvas.addEventListener('mouseup', (e) => game.pointerUp(e.clientX, e.clientY));
  canvas.addEventListener('wheel', (e) => { game.zoom(e.deltaY < 0 ? 1 : -1); });
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    const nw = window.innerWidth, nh = window.innerHeight;
    if (nw === W && nh === H) return;
    W = nw;
    H = nh;
    game.devicePixelRatio = pixelRatioOf(window.devicePixelRatio);
    game.setViewport(nw, nh, nw, nh);
    game.applyRenderQuality(game.settings.renderQuality || 'auto');
    game.renderer.offsetY = nh * 0.18;
    game.setSafeArea(SYSTEM_INFO && SYSTEM_INFO.safeArea, nw, nh);
    if (canvas.style) {
      canvas.style.width = nw + 'px';
      canvas.style.height = nh + 'px';
    }
  });
}

// Load original textures/configs and the UI subpackage, then start the loop.
const ctx0 = canvas.getContext('2d');

// The first-launch loading screen: the battle commander artwork with the
// real download progress of the sound bank and the UI textures.
const loading = new LoadingScreen({ base: './' });
bootProgress.onChange((r) => loading.setRatio(r));
game.loadingOverlay = loading;

let loadingRunning = true;
function loadingLoop() {
  if (!loadingRunning) return;
  // The artwork is drawn in logical pixels; the context carries the device
  // scale, so the loading screen is as sharp as the game itself.
  const s = game.renderScale || 1;
  if (ctx0.setTransform) ctx0.setTransform(s, 0, 0, s, 0, 0);
  loading.draw(ctx0, W, H, 1);
  raf(loadingLoop);
}

if (typeof window !== 'undefined') window.__dsf = game; // debug handle

// Draw right away, so the screen shows the bar instead of a black frame
// while the artwork is still decoded.
raf(loadingLoop);

loading.load().then(() => {
  // The texture phase and the UI phase are independent - the ui and audio
  // subpackages are downloaded together and every image is decoded in
  // parallel - so both phases run at the same time.
  return Promise.all([assets.load(), game.loadUI()]);
}).then(() => {
  // Choose the render scale while the loading artwork is still up: a short
  // off-screen probe picks the highest scale this device can sustain, and the
  // result is locked so the picture never drops in sharpness mid-game.
  game.warmupRenderQuality();
  loadingRunning = false;      // the game loop takes over the drawing
  loading.startFade();         // and fades the artwork into the home screen
  game.start(Date.now());
  // Account gate: the login panel is the first screen after the loading
  // overlay; offline entry stays available so play is never blocked.
  game.showLoginGate();
  const errs = game.loadErrors();
  if (errs.length) {
    console.error('[DSF] 贴图加载失败', errs.join(' | '));
  }
  if (typeof console !== 'undefined' && console.log) {
    console.log('[DSF] mini-game started', W, H, 'dpr', DEVICE_PIXEL_RATIO,
      'renderScale', game.renderScale, 'state', game.state,
      'units', game.world.units.length, 'sprites', game.renderer.useSprites,
      'unitCfg', Object.keys(assets.units).length, 'uiFont', game.ui.font ? game.ui.font.glyphs.size : 0);
  }
}).catch((e) => {
  console.error('[DSF] asset load failed, starting with fallback', e && e.message);
  game.warmupRenderQuality();
  loadingRunning = false;
  game.start(Date.now());
  game.showLoginGate();
});
