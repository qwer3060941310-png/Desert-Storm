// WeChat Mini Game entry point.
// Uses wx.createCanvas() + touch events; falls back to a DOM canvas when the
// game is compiled to H5 by the IDE preview (so both environments work).
const { Game } = require('./js/game.js');
const { Assets } = require('./js/sprites.js');
const { LoadingScreen } = require('./js/loading.js');
const { bootProgress } = require('./js/boot-progress.js');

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
// Keep canvas pixels and touch coordinates in the same unit. WeChat's
// touch.clientX/Y follow the visible viewport, so multiplying the canvas by
// pixelRatio here made every UI hit test miss on high-DPR devices.
const SYSTEM_INFO = (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null;
let W = SYSTEM_INFO ? (SYSTEM_INFO.windowWidth || SYSTEM_INFO.screenWidth) : (typeof window !== 'undefined' ? window.innerWidth : 1280);
let H = SYSTEM_INFO ? (SYSTEM_INFO.windowHeight || SYSTEM_INFO.screenHeight) : (typeof window !== 'undefined' ? window.innerHeight : 720);

canvas.width = W;
canvas.height = H;

const raf = getRaf();
const assets = new Assets('./');
const game = new Game(canvas, raf, assets);
game.setViewport(W, H, W, H);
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
    if (nw === canvas.width && nh === canvas.height) return;
    canvas.width = nw;
    canvas.height = nh;
    W = nw;
    H = nh;
    game.setViewport(nw, nh, nw, nh);
    game.renderer.offsetY = nh * 0.18;
    game.setSafeArea(SYSTEM_INFO && SYSTEM_INFO.safeArea, nw, nh);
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
  // The artwork is drawn in device pixels, like the boot phase.
  if (ctx0.setTransform) ctx0.setTransform(1, 0, 0, 1, 0, 0);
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
  loadingRunning = false;      // the game loop takes over the drawing
  loading.startFade();         // and fades the artwork into the home screen
  game.start(Date.now());
  const errs = game.loadErrors();
  if (errs.length) {
    console.error('[DSF] 贴图加载失败', errs.join(' | '));
  }
  if (typeof console !== 'undefined' && console.log) {
    console.log('[DSF] mini-game started', W, H, 'state', game.state,
      'units', game.world.units.length, 'sprites', game.renderer.useSprites,
      'unitCfg', Object.keys(assets.units).length, 'uiFont', game.ui.font ? game.ui.font.glyphs.size : 0);
  }
}).catch((e) => {
  console.error('[DSF] asset load failed, starting with fallback', e && e.message);
  loadingRunning = false;
  game.start(Date.now());
});
