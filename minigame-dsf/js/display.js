// Device pixel ratio handling for the WeChat mini game.
//
// Since WeChat 7.0.3 the platform no longer scales the on-screen canvas up to
// the physical screen: the canvas is drawn at exactly the size the game sets.
// A canvas that is only as big as the logical window is therefore stretched by
// the system and the whole frame turns soft - that is what made the phone
// picture blurry.
//
// The fix is the standard one: the backing store becomes "logical size x
// device pixel ratio" and the 2D context is scaled by the same factor. The
// layout, the isometric projection and the hit tests keep working in logical
// pixels, while the pixels land on the device grid.
const MAX_RENDER_SCALE = 3;         // above 3 the 1x art gains nothing
const MIN_RENDER_SCALE = 0.75;      // below 1 the system has to upscale again
const MAX_CANVAS_PIXELS = 4200000;  // fill-rate budget of a single frame
const MAX_CANVAS_SIDE = 4096;       // Android/iOS hard limit per canvas side
// The ladder the performance guard walks down when a device cannot keep up.
const RENDER_SCALE_LADDER = [3, 2, 1.5, 1];

// The device pixel ratio of the screen; 1 when the platform reports none.
function pixelRatioOf(info) {
  const raw = typeof info === 'number' ? info : (info && info.pixelRatio);
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

// The render scale: how many device pixels one logical pixel covers.
function computeRenderScale(logicalW, logicalH, pixelRatio, options) {
  const o = options || {};
  const maxScale = o.maxScale || MAX_RENDER_SCALE;
  const budget = o.maxPixels || MAX_CANVAS_PIXELS;
  const maxSide = o.maxSide || MAX_CANVAS_SIDE;
  const w = Math.max(1, Number(logicalW) || 1);
  const h = Math.max(1, Number(logicalH) || 1);
  let s = Math.min(pixelRatioOf(pixelRatio), maxScale);
  // The canvas has to stay inside the platform limits ...
  s = Math.min(s, maxSide / w, maxSide / h);
  // ... and inside the fill-rate budget of one frame.
  const pixels = w * h * s * s;
  if (pixels > budget) s = s * Math.sqrt(budget / pixels);
  // A quarter step keeps the 128 pixel tiles on the device pixel grid.
  s = Math.floor(s * 4) / 4;
  return Math.max(MIN_RENDER_SCALE, s);
}

// The next lower scale of the ladder, or 0 when the scale is already 1.
function nextLowerScale(scale) {
  for (const s of RENDER_SCALE_LADDER) if (s < scale - 1e-6) return s;
  return 0;
}

// The render scale a quality setting asks for. "auto" renders at the device
// pixel ratio and may be lowered by the performance guard, the other levels
// are fixed so the player can trade sharpness for the frame rate.
function renderScaleForQuality(quality, pixelRatio, logicalW, logicalH) {
  const dpr = pixelRatioOf(pixelRatio);
  switch (quality) {
    case 'high': return computeRenderScale(logicalW, logicalH, dpr);
    case 'balanced': return computeRenderScale(logicalW, logicalH, Math.min(dpr, 2));
    case 'smooth': return 1;
    default: return computeRenderScale(logicalW, logicalH, dpr);
  }
}

module.exports = {
  MAX_RENDER_SCALE, MIN_RENDER_SCALE, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE,
  RENDER_SCALE_LADDER, pixelRatioOf, computeRenderScale, nextLowerScale,
  renderScaleForQuality,
};
