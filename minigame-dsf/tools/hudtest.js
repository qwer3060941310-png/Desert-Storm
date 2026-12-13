// HUD / touch-input regression: original frames, widget data codes, layout,
// hit testing, listener-equivalent actions, multi-touch zoom and safe area.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Game } = require('../js/game.js');
const { Hud, ACTION, GROUP_TOGGLE, COMMAND_LABELS, SQUAD_LABELS } = require('../js/hud.js');
const { BMFont } = require('../js/ui.js');
const { HUD_FRAMES: F, HUD_STYLES: S, HUD_LAYOUT: L } = require('../js/ui-config.js');
const { UNIT_TYPES, Domain, ID } = require('../js/data.js');
const messages = require('../js/i18n.js');

const ctxStub = new Proxy({}, {
  get(t, k) {
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const canvas = { width: 1280, height: 720, getContext: () => ctxStub };
const raf = () => {};
const memoryStorage = () => {
  const d = {};
  return {
    getItem: (k) => (k in d ? d[k] : null),
    setItem: (k, v) => { d[k] = String(v); },
    removeItem: (k) => { delete d[k]; },
  };
};
const game = new Game(canvas, raf, null, memoryStorage());
const hud = game.hud;
assert.strictEqual(game.renderer.hud, hud, 'renderer must draw the original HUD tree');

// --- exact texture_gui.png frames (GuiAssets.java / HUD widget sources) ---
assert.deepStrictEqual(F.timeBar, { x: 0, y: 0, w: 207, h: 51 });
assert.deepStrictEqual(F.minimapExpanded, { x: 0, y: 825, w: 255, h: 138 });
assert.deepStrictEqual(F.buildingPanel, { x: 736, y: 0, w: 282, h: 387 });
assert.deepStrictEqual(F.hintPointer, { x: 549, y: 403, w: 63, h: 70 });
assert.deepStrictEqual(S.inGameMenu, { fx: [0, 50, 100, 150], fy: [110, 110, 110, 110], w: 49, h: 49 });
assert.deepStrictEqual(S.production.fx, [0, 81, 162, 243]);
assert.deepStrictEqual(S.dialogButton.fy, [629, 678, 727, 776]);
assert.strictEqual(L.groupBarW, 541);
assert.strictEqual(ACTION.CLOSE_PANEL, -10000);
assert.strictEqual(ACTION.SPLIT, 11000);
assert.strictEqual(ACTION.AUTO, 10001);
assert.strictEqual(ACTION.RALLY, 10002);
assert.strictEqual(GROUP_TOGGLE, -1);

// --- layout / safe area (capsule avoidance) ---
assert.strictEqual(hud.scale, 1);
assert.strictEqual(hud.W, 1280);
assert.strictEqual(hud.H, 720);
assert.deepStrictEqual(hud.minimapOrigin(), { x: 1280 - 255, y: 0 }, 'minimap hugs the top-right corner');
assert.deepStrictEqual(hud.groupBarOrigin(), { x: 245 + ((1280 - 245) - 541) / 2, y: 720 - 81 });
game.setSafeArea({ top: 20, left: 30, right: 1250, bottom: 700 }, 1280, 720);
assert.deepStrictEqual(game.safeInsets, { top: 20, right: 30, bottom: 20, left: 30 });
assert.deepStrictEqual(hud.minimapOrigin(), { x: 1280 - 255, y: 0 }, 'minimap ignores safe-area insets');
assert.strictEqual(hud.groupBarOrigin().y, 720 - 81 - 20);
// GameScreen.layout(): status bar + in-game menu button keep (0,0) regardless
// of safe-area/capsule insets (they belong to the top-left corner).
assert.strictEqual(hud.panelOrigin(F.singlePanel.h).x, 0, 'selection panel is flush left');
game.setState('playing');
hud.draw(game.world);
assert.deepStrictEqual(
  { x: hud.widgets.find(w => w.comp === 'timeBar' && w.data === 'menu').x,
    y: hud.widgets.find(w => w.comp === 'timeBar' && w.data === 'menu').y },
  { x: -2, y: -3 }, 'status bar/menu button stay at the top-left corner');
game.setSafeArea(null, 1280, 720);
assert.deepStrictEqual(game.safeInsets, { top: 0, right: 0, bottom: 0, left: 0 });

// --- widget tree: data codes from the Java listeners ---
game.setState('playing');
hud.draw(game.world);
assert.strictEqual(game.renderer.selected.size, 0, 'mission starts without a selection');
assert.strictEqual(hud.panel, null, 'left panel is hidden until a unit/building is tapped');
assert.ok(!hud.widgets.some(w => w.comp === 'panel'), 'no panel widgets before a tap');
// Simulate the pointerUp() pick branch: tap one of the player's mobile units.
const mover = game.world.units.find(u => u.owner === 0 && UNIT_TYPES[u.typeId].speed > 0
  && UNIT_TYPES[u.typeId].domain !== Domain.Air);
game.renderer.selected = new Set([mover.id]);
hud.draw(game.world);
const comps = new Set(hud.widgets.map(w => w.comp));
for (const c of ['timeBar', 'minimap', 'groupBar', 'panel']) assert.ok(comps.has(c), `missing ${c} widgets`);
const byCompData = (comp, data) => hud.widgets.find(w => w.comp === comp && w.data === data);
assert.ok(byCompData('timeBar', 'menu'), 'InGameMenuButtonListener button');

// --- BMFont glyph metrics: y-down line top (Label.drawWrappedText/drawGlyph) ---
const fnt = fs.readFileSync(path.join(__dirname, '..', 'subpkg', 'font_default_zh.fnt'), 'utf8');
const font = new BMFont(fnt, { width: 2048, height: 751 });
assert.strictEqual(font.capHeight, font.glyph('M').height, 'capHeight comes from M');
const glyphCalls = [];
const recCtx = {
  save() {}, restore() {}, globalAlpha: 1,
  drawImage(img, sx, sy, sw, sh, dx, dy) { glyphCalls.push({ sx, dy }); },
};
font.draw(recCtx, 'Ag', 10, 100, { color: '#ffffff' });
assert.strictEqual(glyphCalls.length, 2);
assert.strictEqual(glyphCalls[0].dy, 100 + font.ascent + font.glyph('A').yoffset);
assert.strictEqual(glyphCalls[1].dy, 100 + font.ascent + font.glyph('g').yoffset);
glyphCalls.length = 0;
font.draw(recCtx, 'A\nA', 10, 100, { color: '#ffffff' });
assert.strictEqual(glyphCalls.length, 2);
assert.strictEqual(glyphCalls[1].dy - glyphCalls[0].dy, font.lineHeight, 'wrapped lines advance downward');

// MissionBriefingDialog extends OkDialog: button at (174,329), not at the top.
hud.briefingOpen = true;
hud.draw(game.world);
const okButton = byCompData('briefing', 'briefingAccept');
assert.ok(okButton, 'mission briefing has its accept button');
const briefingX = (hud.W - F.missionBriefing.w) / 2;
const briefingY = (hud.H - F.missionBriefing.h) / 2;
assert.strictEqual(okButton.x, briefingX + (F.missionBriefing.w - S.dialogButton.w) / 2);
assert.strictEqual(okButton.y, briefingY + F.missionBriefing.h - 59, 'OkDialog button at y=329');
hud.briefingOpen = false;
assert.ok(byCompData('minimap', 100), 'collapse');
assert.ok(byCompData('minimap', 101), 'zoom in');
assert.ok(byCompData('minimap', 102), 'zoom out');
assert.ok(byCompData('groupBar', GROUP_TOGGLE), 'group bar toggle');
for (let i = 0; i < 8; i++) assert.ok(byCompData('groupBar', i), `group slot ${i}`);
assert.ok(byCompData('panel', ACTION.CLOSE_PANEL), 'SelectionPanelBase close tab');
assert.ok(!byCompData('panel', ACTION.SPLIT), 'ungrouped unit hides Split');
assert.ok(!byCompData('panel', ACTION.AUTO), 'SingleUnitPanel has no extra side panels');
assert.ok(!byCompData('panel', ACTION.RALLY), 'SingleUnitPanel has no rally button');
assert.strictEqual(hud.panel, 'single', 'one selected mobile unit -> SingleUnitPanel');
// SingleUnitPanel.setUnit(): Repair/Auto share one slot; only Repair exists for
// a ground unit, and Auto appears only for aircraft, in the exact same frame.
const singleO = hud.panelOrigin(F.singlePanel.h);
for (const i of [0, 1, 2, 4]) assert.ok(byCompData('panel', i), `ground command button ${i}`);
assert.ok(!byCompData('panel', 3), 'ground SingleUnitPanel hides Auto');
assert.strictEqual(byCompData('panel', 2).x, singleO.x + 4);
assert.strictEqual(byCompData('panel', 2).y, singleO.y + 144);
const flyer = { ...mover, id: 90001, typeId: 8, hostedIn: null, orderMode: 'guard' };
game.world.units.push(flyer);
game.renderer.selected = new Set([flyer.id]);
hud.draw(game.world);
for (const i of [0, 1, 3, 4]) assert.ok(byCompData('panel', i), `air command button ${i}`);
assert.ok(!byCompData('panel', 2), 'aircraft SingleUnitPanel hides Repair');
assert.strictEqual(byCompData('panel', 3).x, singleO.x + 4);
assert.strictEqual(byCompData('panel', 3).y, singleO.y + 144);
game.world.units.pop();
game.renderer.selected = new Set([mover.id]);
hud.draw(game.world);

// BuildingPanel / SquadPanel / CarrierUnitPanel switching.
const base = game.world.units.find(u => u.owner === 0 && UNIT_TYPES[u.typeId].speed === 0);
assert.ok(base, 'player needs a base station');
game.renderer.selected = new Set([base.id]);
hud.draw(game.world);
assert.strictEqual(hud.panel, 'building');
for (let i = 1; i <= 6; i++) assert.ok(byCompData('panel', i), `production button ${i}`);
for (let i = -1; i >= -8; i--) assert.ok(byCompData('panel', i), `sub-unit slot ${i}`);
assert.ok(byCompData('panel', ACTION.RALLY), 'immobile BuildingPanel shows Rally');
assert.ok(!byCompData('panel', ACTION.AUTO), 'BuildingPanel hides Auto side panel');
// SelectionPanelBase mobilePanel/actionButton (data 10000): the base needs the
// Move menu too, to deploy its finished sub-units.
const sideMove = byCompData('panel', ACTION.MOVE);
assert.ok(sideMove, 'immobile BuildingPanel shows the Move side menu');
assert.deepStrictEqual({ x: sideMove.x, y: sideMove.y },
  { x: 193, y: hud.panelOrigin(F.buildingPanel.h).y + 87 + 84 },
  'Move button sits in the original mobilePanel slot');
assert.deepStrictEqual(hud.action(sideMove, game.world), { type: 'deploy' },
  'Move side menu deploys the base sub-units');
// The light panelSmall frames use a dark font (Label.a(-805306368)).
const sideTexts = [], sideRealCtx = game.ui.ctx;
game.ui.ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'fillText') return (v, x, y) => sideTexts.push({ text: String(v), x, y, color: t.fillStyle });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
hud.draw(game.world);
game.ui.ctx = sideRealCtx;
for (const key of ['Rally', 'Move']) {
  const label = sideTexts.find(t => t.text === messages[key]);
  assert.ok(label, `localized ${key} label on the side menu`);
  assert.strictEqual(label.color, '#000000', `${key} label is black`);
}
// SelectionPanel command menus and the unit title plate must be Chinese too,
// not the English literals previously hardcoded in hud.js.
const hasChinese = (s) => /[^\x00-\x7F]/.test(s);
assert.ok(COMMAND_LABELS.every(hasChinese), 'unit command menu labels are localized');
assert.ok(SQUAD_LABELS.every(hasChinese), 'squad command menu labels are localized');
assert.ok(sideTexts.some(t => t.text === messages['BaseStation']),
  'unit title plate uses the Chinese unit name');
assert.ok(!byCompData('panel', ACTION.SPLIT), 'ungrouped unit hides Split');
base.groupId = 2;
hud.draw(game.world);
assert.ok(byCompData('panel', ACTION.SPLIT), 'grouped unit shows Split');
base.groupId = null;
assert.deepStrictEqual(hud.action(byCompData('panel', 1), game.world),
  { type: 'build', typeId: UNIT_TYPES[base.typeId].producedBy[0], baseId: base.id });

// --- SelectionPanelBase buildingHighlight/carrierHighlight (256,887,56,20):
// the dark slot above Rally/Auto turns green once the rally point is confirmed
// on the map (hasMoveTarget) or hosted-auto is switched on (hostedAuto). ---
const hlBlits = [], hlRealCtx = game.ui.ctx, hlRealGui = game.ui.gui;
game.ui.gui = {};
game.ui.ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (img, sx, sy, sw, sh, dx, dy) => hlBlits.push({ sx, sy, sw, sh, dx, dy });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const redraw = () => { hlBlits.length = 0; hud.draw(game.world); };
const greenBar = () => hlBlits.find(b => b.sx === F.rowHighlight.x && b.sy === F.rowHighlight.y
  && b.sw === F.rowHighlight.w && b.sh === F.rowHighlight.h);
const hlExpected = { x: 194, y: Math.round(hud.panelOrigin(F.buildingPanel.h).y + 87 + 6) };
game.renderer.selected = new Set([base.id]);
redraw();
assert.ok(!greenBar(), 'rally indicator stays dark without a rally point');
assert.strictEqual(game.handleHudAction({ type: 'rally' }), true);
redraw();
assert.ok(!greenBar(), 'clicking Rally alone does not light the indicator');
assert.strictEqual(game.world.applyCommand({ playerId: 0, type: 'SetRallyPointCommand',
  unitId: base.id, rallyX: base.x + 1, rallyY: base.y + 1 }), true);
redraw();
const rallyBar = greenBar();
assert.ok(rallyBar, 'confirming the rally point turns the indicator green');
assert.deepStrictEqual({ x: rallyBar.dx, y: rallyBar.dy }, hlExpected,
  'green bar sits above the Rally menu');
assert.strictEqual(game.world.applyCommand({ playerId: 0, type: 'ClearRallyPointCommand',
  unitId: base.id }), true);
redraw();
assert.ok(!greenBar(), 'clearing the rally point removes the green bar');

const airfield = game.world.units.find(u => UNIT_TYPES[u.typeId].canCarryAircraft
  && UNIT_TYPES[u.typeId].speed === 0);
assert.ok(airfield, 'world has an airfield');
const hlSavedOwner = airfield.owner;
airfield.owner = 0;
game.renderer.selected = new Set([airfield.id]);
redraw();
assert.ok(byCompData('panel', ACTION.AUTO), 'airfield shows the Auto menu');
// SelectionPanelBase.actionButton (10000) exists on every non-single panel, so
// the airfield Auto side keeps the Move/deploy menu too (as does the base/shipyard).
const airfieldMove = byCompData('panel', ACTION.MOVE);
assert.ok(airfieldMove, 'airfield Auto side keeps the Move/deploy side menu');
assert.deepStrictEqual(hud.action(airfieldMove, game.world), { type: 'deploy' },
  'airfield Move menu deploys its finished air units');
assert.ok(!greenBar(), 'auto indicator stays dark before Auto is clicked');
assert.strictEqual(game.handleHudAction({ type: 'auto' }), true);
redraw();
const autoBar = greenBar();
assert.ok(autoBar, 'enabling hosted-auto turns the indicator green');
assert.deepStrictEqual({ x: autoBar.dx, y: autoBar.dy }, hlExpected,
  'green bar sits above the Auto menu');
assert.strictEqual(game.handleHudAction({ type: 'auto' }), true);
redraw();
assert.ok(!greenBar(), 'disabling hosted-auto removes the green bar');
airfield.owner = hlSavedOwner;
game.renderer.orderMode = null;
game.ui.ctx = hlRealCtx;
game.ui.gui = hlRealGui;
game.renderer.selected = new Set([base.id]);

const carrier = game.world.units.find(u => UNIT_TYPES[u.typeId].capacity > 0 && UNIT_TYPES[u.typeId].speed > 0);
if (carrier) {
  game.renderer.selected = new Set([carrier.id]);
  hud.draw(game.world);
  assert.strictEqual(hud.panel, 'carrier');
  for (let i = -1; i >= -6; i--) assert.ok(byCompData('panel', i), `carrier slot ${i}`);
}
const movers = game.world.units.filter(u => u.owner === 0 && UNIT_TYPES[u.typeId].speed > 0).slice(0, 3);
// The default map has one player mover; add a temporary unit to exercise SquadPanel.
const extra = movers.length === 1 ? { ...movers[0], id: 90000, x: movers[0].x + 1, y: movers[0].y } : null;
if (extra) { game.world.units.push(extra); movers.push(extra); }
game.renderer.selected = new Set(movers.map(u => u.id));
hud.draw(game.world);
assert.strictEqual(hud.panel, 'squad');
assert.deepStrictEqual(hud.action(byCompData('panel', 1), game.world), { type: 'squadOrder', code: 1 });
assert.ok(byCompData('panel', ACTION.MOVE), 'mobile SquadPanel shows Move side button');
assert.deepStrictEqual(hud.action(byCompData('panel', ACTION.MOVE), game.world), { type: 'deploy' });
// SquadPanel.setUnits(): the four action buttons mirror the original enable
// rules, with at least Move/Group live for selected commandable movers.
assert.strictEqual(byCompData('panel', 0).enabled, true, 'Move enabled with commandable units');
assert.strictEqual(byCompData('panel', 1).enabled, true, 'Group enabled with formable units');
assert.strictEqual(byCompData('panel', 2).enabled, false, 'Repair disabled for full-health movers');
assert.strictEqual(byCompData('panel', 3).enabled, false, 'Stop disabled for idle movers');
// A grouped squad reveals the Split (ungroup) side menu.
movers[0].groupId = 0;
redraw();
assert.ok(byCompData('panel', ACTION.SPLIT), 'grouped squad shows Split menu');
delete movers[0].groupId;
// A squad of carriers switches the side menu to Auto (SelectionPanelBase).
const squadCarriers = game.world.units.filter(u => u.owner === 0
  && UNIT_TYPES[u.typeId].canCarryAircraft).slice(0, 2);
if (squadCarriers.length >= 2) {
  game.renderer.selected = new Set(squadCarriers.map(u => u.id));
  redraw();
  assert.strictEqual(hud.panel, 'squad', 'multiple carriers form a squad');
  assert.ok(byCompData('panel', ACTION.AUTO), 'carrier squad shows Auto side menu');
}
game.renderer.selected = new Set(movers.map(u => u.id));
redraw();
if (extra) game.world.units = game.world.units.filter(u => u.id !== extra.id);

// --- hit testing: HUD zones block the world, buttons emit actions ---
const menuBtn = byCompData('timeBar', 'menu');
assert.deepStrictEqual(hud.action(hud.hit(menuBtn.x + 5, menuBtn.y + 5), game.world), { type: 'menu' });
assert.strictEqual(hud.isPointOnHud(10, 25), true, 'status bar blocks world taps');
assert.strictEqual(hud.isPointOnHud(640, 360), false, 'centre of the map is interactive');
const collapsed = byCompData('minimap', 100);
assert.deepStrictEqual(hud.action(hud.hit(collapsed.x + 5, collapsed.y + 5), game.world),
  { type: 'minimapCollapse' });
assert.strictEqual(hud.hit(-50, -50), null);

// MinimapPanel click maps the isometric diamond back to tile coordinates.
const o = hud.minimapOrigin();
const mm = hud.hitMinimap(o.x + 21 + 110, o.y + 9 + 55, game.world);
assert.ok(mm, 'diamond centre must be on the map');
assert.ok(mm.x > 0 && mm.y > 0 && mm.x < game.world.width && mm.y < game.world.height);
assert.strictEqual(hud.hitMinimap(0, 0, game.world), null);
game.handleHudAction({ type: 'minimap', x: mm.x, y: mm.y });
assert.strictEqual(game.renderer.cameraX, mm.x, 'minimap click recentres camera');

// --- MinimapRenderer blit quad: texture_gui.png's expanded frame has a fully
// transparent 220x110 diamond cut-out, so the opaque 128x128 fog FBO must
// cover it completely (MinimapRenderer.setViewport / updateFogRegion). ---
const mmG = hud.minimapGeometry(game.world, o);
assert.strictEqual(mmG.cw, L.minimapDiamondW / 2 / game.world.width,
  'fog cell half-width is derived from the diamond, not (width + height)');
assert.strictEqual(mmG.ch, L.minimapDiamondH / 2 / game.world.height);
assert.deepStrictEqual(hud.minimapPoint(mmG, 0, 1), [mmG.mapX, mmG.mapY], 'diamond top');
assert.deepStrictEqual(hud.minimapPoint(mmG, 1, 0), [mmG.mapX, mmG.mapY + 110], 'diamond bottom');
assert.deepStrictEqual(hud.minimapPoint(mmG, 0, 0), [mmG.mapX - 110, mmG.mapY + 55], 'diamond left');
assert.deepStrictEqual(hud.minimapPoint(mmG, 1, 1), [mmG.mapX + 110, mmG.mapY + 55], 'diamond right');
const mmQuad = [
  [mmG.mapX, mmG.mapY], [mmG.mapX + 110, mmG.mapY + 55],
  [mmG.mapX, mmG.mapY + 110], [mmG.mapX - 110, mmG.mapY + 55],
];
const mmPaths = [];
let mmPath = [];
const mmCtx = {
  save() {}, restore() {}, fillStyle: '', strokeStyle: '', lineWidth: 1,
  beginPath() { mmPath = []; },
  moveTo(x, y) { mmPath.push([x, y]); },
  lineTo(x, y) { mmPath.push([x, y]); },
  closePath() {},
  fill() { mmPaths.push({ kind: 'fill', style: this.fillStyle, points: mmPath.slice() }); },
  clip() { mmPaths.push({ kind: 'clip', points: mmPath.slice() }); },
  stroke() { mmPaths.push({ kind: 'stroke', points: mmPath.slice() }); },
  fillRect() {},
};
const mmSavedCtx = hud.ui.ctx;
hud.ui.ctx = mmCtx;
hud.drawMinimapContent(game.world, o);
hud.ui.ctx = mmSavedCtx;
assert.deepStrictEqual(mmPaths[0], { kind: 'clip', points: mmQuad }, 'clipped to the cut-out');
assert.deepStrictEqual(mmPaths[1].points, mmQuad, 'opaque underlay fills the whole cut-out');
assert.strictEqual(mmPaths[1].style,
  '#' + ((-14671840 >>> 0) & 0xffffff).toString(16).padStart(6, '0'),
  'underlay uses MinimapRenderer unexplored-fog colour');
const mmCells = mmPaths.filter(p => p.kind === 'fill').slice(1);
assert.strictEqual(mmCells.length, game.world.width * game.world.height, 'one fog cell per tile');
const inPolygon = (pts, x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
for (let iu = 1; iu < 8; iu++) for (let iv = 1; iv < 8; iv++) {
  const [x, y] = hud.minimapPoint(mmG, iu / 8, iv / 8);
  assert.ok(mmCells.some(c => inPolygon(c.points, x, y)),
    `fog cell covers diamond point ${iu},${iv} (no see-through)`);
}
for (const [u, v] of [[0.25, 0.75], [0.75, 0.25], [0.5, 0.5], [0.1, 0.9]]) {
  const [x, y] = hud.minimapPoint(mmG, u, v);
  const hit = hud.hitMinimap(x, y, game.world);
  assert.ok(hit, `blit quad inverse at ${u},${v}`);
  assert.ok(Math.abs(hit.x - u * game.world.width) < 1e-6, 'click x inverts u');
  assert.ok(Math.abs(hit.y - (1 - v) * game.world.height) < 1e-6, 'click y inverts v');
}
assert.strictEqual(hud.hitMinimap(o.x + 5, o.y + 5, game.world), null, 'outside the diamond is not a map click');

// --- listener-equivalent actions ---
assert.strictEqual(game.handleHudAction({ type: 'menu' }), true);
assert.strictEqual(hud.menuOpen, true);
assert.strictEqual(game.handleHudAction({ type: 'restartConfirm' }), true);
assert.strictEqual(hud.confirm, 'restart');
assert.strictEqual(game.handleHudAction({ type: 'cancel' }), true);
assert.strictEqual(hud.confirm, null);
assert.strictEqual(game.handleHudAction({ type: 'score' }), true);
assert.strictEqual(hud.scoreOpen, true);
assert.strictEqual(game.handleHudAction({ type: 'closeScore' }), true);
assert.strictEqual(hud.scoreOpen, false, 'OK dismisses the score dialog');
assert.strictEqual(game.state, 'menu', 'GameOverDismissListener exits to the game hall');
assert.strictEqual(game.handleHudAction({ type: 'minimapCollapse' }), true);
assert.strictEqual(hud.minimapExpanded, false);
assert.strictEqual(hud.minimapVisible, false);
assert.strictEqual(game.handleHudAction({ type: 'minimapExpand' }), true);
assert.strictEqual(hud.minimapExpanded, true);
assert.strictEqual(game.zoomTo(0.5), 0.5);
assert.strictEqual(game.renderer.scale, 64);
assert.strictEqual(game.zoomTo(1), 1);
assert.strictEqual(game.renderer.scale, 128);
assert.strictEqual(game.zoom(-1), 0.5);
assert.strictEqual(game.zoom(1), 1);
assert.strictEqual(game.handleHudAction({ type: 'closePanel' }), true);
assert.strictEqual(game.renderer.selected.size, 0);
assert.strictEqual(game.handleHudAction({ type: 'rally' }), true);
assert.strictEqual(game.renderer.orderMode, 'rally');
game.renderer.orderMode = null;

// Groups: assign, select, toggle, recentre.
game.selectAllMilitary();
const before = [...game.renderer.selected];
const n = hud.assignGroup(3);
assert.ok(n > 0 && n === before.length, 'mobile selected units form group 3');
game.renderer.selected.clear();
assert.strictEqual(hud.selectGroup(3), true);
assert.deepStrictEqual([...game.renderer.selected], hud.groups[3]);
assert.strictEqual(game.handleHudAction({ type: 'groupToggle' }), true);
assert.strictEqual(hud.groupExpanded, true);
assert.strictEqual(game.renderer.selected.size, 0);

// --- GroupBar.refresh()/selectGroup(): "+" glyphs, number glyphs, counts, brackets ---
assert.strictEqual(S.groupSlot.fx[0], 452, 'empty slot style is the grey column');
assert.deepStrictEqual([S.groupSlotGround.fx[0], S.groupSlotWater.fx[0], S.groupSlotAir.fx[0]],
  [275, 334, 393], 'buttonStyles follow Domain.ordinal()');
const blits = [], texts = [], realCtx = game.ui.ctx, realGui = game.ui.gui;
// Hud.region() falls back to fillRect when the GUI atlas is absent in Node.
game.ui.gui = {};
game.ui.ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (img, sx, sy, sw, sh, dx, dy, dw, dh) => {
      if (dw !== undefined) blits.push({ sx, sy, sw, sh, dx, dy, dw, dh });
    };
    if (k === 'fillText') return (v, x, y) => texts.push({ text: String(v), x, y, color: t.fillStyle });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const groupOrigin = hud.groupBarOrigin();
const player0 = game.world.player(0);
const slotX = i => groupOrigin.x + 63 + i * 60;
const icons = () => blits.filter(b => b.sy === 400 && b.sw === 32 && b.sh === 32);
const brackets = () => blits.filter(b => b.sx === 711 && b.sw === 58);
player0.groups = [];
hud.selectedGroup = -1;
hud.groupExpanded = false;
game.renderer.selected.clear();
hud.draw(game.world);
assert.deepStrictEqual(icons().map(b => b.sx), Array(8).fill(0), 'all empty slots show the "+" glyph');
assert.deepStrictEqual(icons().map(b => b.dx), Array.from({ length: 8 }, (_, i) => slotX(i) + 13));
assert.ok(icons().every(b => b.dy === groupOrigin.y + 11 + 12), 'slot glyph at (13,12)');
assert.strictEqual(brackets().length, 0, 'no brackets without a selected group');
assert.strictEqual(texts.filter(t => t.color === '#feff00').length, 0, 'empty groups have no count label');

blits.length = 0; texts.length = 0;
assert.strictEqual(game.handleHudAction({ type: 'groupSelect', index: 2 }), true);
assert.strictEqual(hud.selectedGroup, 2);
hud.draw(game.world);
assert.strictEqual(brackets().length, 1, 'tapping a slot shows its animated brackets');
assert.strictEqual(brackets()[0].dx, slotX(2));
assert.strictEqual(brackets()[0].dy, groupOrigin.y + 3, 'selected slot rises from y=11 to y=3');
assert.ok([604, 663, 722, 781].includes(brackets()[0].sy), 'bracket frame is (711,604+59*k)');
assert.strictEqual(icons().find(b => b.dx === slotX(2) + 13).sx, 0, 'empty selected slot keeps "+"');

blits.length = 0; texts.length = 0;
game.renderer.selected = new Set([mover.id]);
assert.strictEqual(game.handleHudAction({ type: 'groupSelect', index: 4 }), true);
hud.draw(game.world);
assert.strictEqual(icons().find(b => b.dx === slotX(4) + 13).sx, 33 * 5,
  'filled group 4 shows digit glyph 5');
const domain = UNIT_TYPES[mover.typeId].domain;
const styleX = [275, 334, 393][domain === 3 ? 1 : domain];
assert.ok(blits.some(b => b.dx === slotX(4) && b.sx === styleX && b.sh === 70),
  'filled slot uses its domain button style');
const countY = groupOrigin.y + 3 + 31;
const count = texts.find(t => t.text === String(hud.groups[4].length)
  && t.y === countY && t.color === '#feff00');
assert.ok(count, 'unit count label at (0,31) in Label.setColor(-65792) yellow');
game.ui.ctx = realCtx;
game.ui.gui = realGui;
player0.groups = [];
hud.selectedGroup = -1;
hud.groupExpanded = false;
game.renderer.selected.clear();

// Production through the HUD panel must spend resources via BuildUnitCommand.
game.renderer.selected = new Set([base.id]);
hud.draw(game.world);
const p = game.world.player(0);
const cost = UNIT_TYPES[UNIT_TYPES[base.typeId].producedBy[0]].cost;
const unitsBefore = game.world.units.length;
game.handleHudAction(hud.action(byCompData('panel', 1), game.world));
assert.ok(p.resources <= 5000 - cost || game.world.units.length >= unitsBefore,
  'production button issues the original build command');

// BuildingPanel.setUnit(): occupied slots show the sub-unit's 78x48 type icon
// (disabled during production, enabled once the unit is ready).
const iconBlits = [], savedCtx = game.ui.ctx, savedGui = game.ui.gui;
game.ui.gui = {};
game.ui.ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (img, sx, sy, sw, sh, dx, dy) => iconBlits.push({ sx, sy, sw, sh, dx, dy });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
game.renderer.selected = new Set([base.id]);
assert.ok(base.subUnits.length > 0, 'base has a queued unit');
const queued = game.world.unitById(base.subUnits[0]);
const panelO = hud.panelOrigin(F.buildingPanel.h);
const slotIcon = (y) => iconBlits.some(b => b.sy === y && b.sw === 78 && b.sh === 48
  && b.sx === queued.typeId * 79 && b.dy === Math.round(panelO.y + 33));
hud.draw(game.world);
assert.ok(slotIcon(F.unitTypeIconDisabled.y), 'queued unit shows its disabled type icon');
assert.ok(!slotIcon(F.unitTypeIcon.y), 'in-production unit does not use the enabled icon row');
assert.ok(iconBlits.some(b => b.sx === F.emptySlot.x && b.sy === F.emptySlot.y
  && b.sw === 80 && b.sh === 48), 'remaining capacity keeps empty-slot indicators');
queued.count = 0;
iconBlits.length = 0;
hud.draw(game.world);
assert.ok(slotIcon(F.unitTypeIcon.y), 'finished unit switches to the enabled type icon');
game.ui.ctx = savedCtx;
game.ui.gui = savedGui;

// Offline chat feedback (ChatHud.send + ChatSender rejection).
hud.setChatState({ visible: true, minimized: false, input: 'hello' });
assert.strictEqual(game.sendChat(), false);
assert.strictEqual(hud.chat.feedback, 'Not sent (offline)');
assert.strictEqual(hud.chat.input, 'hello');
hud.setChatState({ input: '', feedback: '' });
assert.strictEqual(game.sendChat(), false, 'empty chat is not sent');

// --- touch: single pointer taps, pan, pinch zoom and safe-area hit mapping ---
game.setViewport(866, 390, 866, 390);
assert.ok(hud.scale < 1, 'phone canvas scales the HUD down');
game.setSafeArea({ top: 0, left: 0, right: 866, bottom: 390 }, 866, 390);
game.setState('playing');
game.touchStart([{ identifier: 1, clientX: 400, clientY: 200 }]);
game.touchMove([{ identifier: 1, clientX: 460, clientY: 200 }]);
assert.strictEqual(game.dragMoved, true, 'single pointer drag pans the map');
game.touchEnd([], [{ identifier: 1, clientX: 460, clientY: 200 }]);
assert.strictEqual(game.dragStart, null);
game.zoomTo(1);
game.touchStart([
  { identifier: 1, clientX: 300, clientY: 200 },
  { identifier: 2, clientX: 500, clientY: 200 },
]);
assert.strictEqual(game._pinch.dist, 200);
game.touchMove([
  { identifier: 1, clientX: 340, clientY: 200 },
  { identifier: 2, clientX: 460, clientY: 200 },
]);
assert.strictEqual(hud.zoom, 0.5, 'pinch-in selects the 0.5 zoom level');
game.touchMove([
  { identifier: 1, clientX: 200, clientY: 200 },
  { identifier: 2, clientX: 600, clientY: 200 },
]);
assert.strictEqual(hud.zoom, 1, 'pinch-out restores the 1.0 zoom level');
game.touchEnd([{ identifier: 1, clientX: 200, clientY: 200 }],
  [{ identifier: 2, clientX: 600, clientY: 200 }]);
assert.strictEqual(game._pinch, null);
game.touchEnd([], [{ identifier: 1, clientX: 200, clientY: 200 }]);
game.renderer.render(game.world);

// --- InGameMenu.java layout: localized title, left-column buttons, volume rows ---
assert.strictEqual(hud.volumeLabel(0.7, 'SoundFXOff', 'SoundFXPercentX'),
  messages['SoundFXPercentX'].replace('{0}', '70'));
assert.strictEqual(hud.volumeLabel(0, 'MusicOff', 'MusicPercentX'), messages['MusicOff']);
hud.menuOpen = true;
hud.draw(game.world);
const menuX = (hud.W - F.inGameMenu.w) / 2;
const menuY = (hud.H - F.inGameMenu.h) / 2;
const menuButtons = ['resume', 'restartConfirm', 'quitConfirm'];
assert.deepStrictEqual(
  hud.widgets.filter(w => w.comp === 'menu' && menuButtons.includes(w.data)).map(w => ({
    data: w.data, x: Math.round(w.x - menuX), y: Math.round(w.y - menuY),
  })),
  [{ data: 'resume', x: 43, y: 46 },
    { data: 'restartConfirm', x: 43, y: 100 },
    { data: 'quitConfirm', x: 43, y: 154 }],
  'InGameMenu buttons fill the left-column slots, not the centre');
assert.strictEqual(hud.zones.find(z => z.comp === 'menu').w, F.inGameMenu.w);

// --- volume ListBox: +/- arrows control UserConfig and GameAudio ---
game.setSetting('sfxVolume', 0.7);
game.setSetting('musicVolume', 0.7);
hud.draw(game.world);
const arrow = (data) => hud.widgets.find(w => w.comp === 'menu' && w.data === data);
for (const d of ['sfxDown', 'sfxUp', 'musicDown', 'musicUp']) assert.ok(arrow(d), `missing ${d} arrow`);
assert.deepStrictEqual(hud.action(arrow('sfxUp'), game.world), { type: 'sfxUp' });
assert.strictEqual(game.handleHudAction({ type: 'sfxUp' }), true);
assert.strictEqual(game.settings.sfxVolume, 0.8);
assert.strictEqual(game.settings.musicVolume, 0.7, 'music volume must not follow sfx');
assert.strictEqual(game.audio.settings.sfxVolume, 0.8, 'volume reaches GameAudio');
assert.strictEqual(hud.volumeLabel(game.settings.sfxVolume, 'SoundFXOff', 'SoundFXPercentX'),
  messages['SoundFXPercentX'].replace('{0}', '80'));
assert.strictEqual(game.handleHudAction({ type: 'musicDown' }), true);
assert.strictEqual(game.settings.musicVolume, 0.6);
for (let i = 0; i < 10; i++) game.handleHudAction({ type: 'sfxUp' });
assert.strictEqual(game.settings.sfxVolume, 1, 'clamped at 100%');
hud.draw(game.world);
assert.strictEqual(arrow('sfxUp').enabled, false, 'plus disabled at 100%');
assert.strictEqual(arrow('sfxDown').enabled, true);
for (let i = 0; i < 12; i++) game.handleHudAction({ type: 'sfxDown' });
assert.strictEqual(game.settings.sfxVolume, 0, 'clamped at Off');
hud.draw(game.world);
assert.strictEqual(arrow('sfxDown').enabled, false, 'minus disabled at Off');
assert.strictEqual(hud.volumeLabel(0, 'SoundFXOff', 'SoundFXPercentX'), messages['SoundFXOff']);
hud.menuOpen = false;

// --- MessageDialog.java: confirm text/title and setLines() button row ---
assert.strictEqual(hud.confirmContent('restart').title, messages['RestartGame']);
assert.strictEqual(hud.confirmContent('restart').text, messages['DoYouReallyWantToRestartETC']);
assert.strictEqual(hud.confirmContent('quit').text, messages['DoYouReallyWantToQuitETC']);
assert.deepStrictEqual(hud.confirmContent('restart').buttons.map(b => b.data), ['restart', 'cancel']);
hud.confirm = 'restart';
hud.draw(game.world);
const confirmX = (hud.W - F.messageDialog.w) / 2;
const confirmY = (hud.H - F.messageDialog.h) / 2;
assert.deepStrictEqual(
  hud.widgets.filter(w => w.comp === 'confirm').map(w => ({
    data: w.data, x: Math.round(w.x - confirmX), y: Math.round(w.y - confirmY),
  })),
  [{ data: 'restart', x: 54, y: 257 }, { data: 'cancel', x: 252, y: 257 }],
  'MessageDialog.setLines() button row');
assert.strictEqual(hud.zones.find(z => z.comp === 'confirm').h, F.messageDialog.h);
hud.confirm = null;

// --- ScoreDialog.java / ResultBanner.java: mutually exclusive game-over screens ---
const st0 = game.world.player(0).stats;
Object.assign(st0, { destroyedUnits: 7, lostUnits: 2, damageInflicted: 3200,
  damageReceived: 1500, basesCaptured: 1, basesLost: 1 });
game.sessionVictory = true;
game.sessionMessage = messages['CampaignSuccessETC'].replace('{0}', '725');
game.world.gameOver = { winnerIds: [0] };
hud.scoreOpen = true;
const sBlits = [], sTexts = [], sCtx = game.ui.ctx, sGui = game.ui.gui;
game.ui.gui = {};
game.ui.ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (img, sx, sy, sw, sh, dx, dy, dw, dh) => {
      if (dw !== undefined) sBlits.push({ sx, sy, sw, sh, dx, dy, dw, dh });
    };
    if (k === 'fillText') return (v, x, y) => sTexts.push({ text: String(v), x, y, color: t.fillStyle });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
hud.draw(game.world);
const scX = (hud.W - F.scoreDialog.w) / 2, scY = (hud.H - F.scoreDialog.h) / 2;
assert.ok(sBlits.some(b => b.sx === 967 && b.sy === 622
  && b.dx === Math.round(scX) && b.dy === Math.round(scY)),
  'ScoreDialog panel (967,622,540,388) centred');
assert.ok(!hud.widgets.some(w => w.comp === 'result'), 'ResultBanner hidden behind ScoreDialog');
assert.ok(!hud.zones.some(z => z.comp === 'result'), 'no full-width result zone over the dialog');
assert.deepStrictEqual(
  { x: hud.widgets.find(w => w.comp === 'score').x, y: hud.widgets.find(w => w.comp === 'score').y },
  { x: scX + 174, y: scY + 329 }, 'OkDialog OK button at (174,329)');
const hasText = (text, y, color) => sTexts.some(t => t.text === text && t.y === y && (!color || t.color === color));
assert.ok(hasText(messages['Victory'], scY + 16, '#ffffff'), 'ScoreDialog title is Victory');
assert.ok(hasText(messages['Victory'], scY + 18, '#000000'), 'title shadow at (47,18)');
assert.ok(!hasText('Score', scY + 16), 'no hardcoded "Score" title');
assert.ok(hasText(messages['Player'], scY + 58, '#808080'), 'Player column header');
assert.ok(hasText(messages['Enemy'], scY + 58, '#808080'), 'Enemy column header');
for (const [key, y] of [['UnitsDestroyedLost', 91], ['DamageInflicedSustained', 123], ['BasesCapturedLost', 155]]) {
  assert.ok(hasText(messages[key], scY + y, '#a0a0a0'), `${key} row at (59,${y})`);
}
assert.ok(hasText('7', scY + 91, '#ffe400') && hasText('2', scY + 91, '#ff0000'), 'units row values');
assert.ok(hasText('3.2', scY + 123, '#ffe400') && hasText('1.5', scY + 123, '#ff0000'),
  'damage row uses TextFormatter.formatTenths');
assert.ok(hasText('1', scY + 155, '#ffe400') && hasText('1', scY + 155, '#ff0000'), 'bases row values');
assert.deepStrictEqual(sBlits.filter(b => b.sy === 912 && b.sw === 22).map(b => b.sx),
  [325, 325, 279], 'rating stars at 256 + 23*rating');
assert.ok(hasText(game.sessionMessage, scY + 210, '#a0a0a0'),
  'victory message in OkDialog ScrollPane(56,210,431,103)');

sBlits.length = 0; sTexts.length = 0;
hud.scoreOpen = false;
hud.draw(game.world);
const bannerY = (hud.H - F.resultSeparator.h) / 2;
assert.ok(sBlits.some(b => b.sx === 565 && b.sy === 967 && b.dx === 0 && b.dy === bannerY
  && b.dw === hud.W && b.dh === 68), 'ResultBanner separator stretched to screen width');
assert.ok(sBlits.some(b => b.sx === 0 && b.sy === 967 && b.sw === 287
  && b.dx === (hud.W - 287) / 2 && b.dy === bannerY + 1), 'VICTORY banner centred');
assert.strictEqual(hud.widgets.filter(w => w.comp === 'result').length, 0,
  'VICTORY banner has no clickable menu button');
assert.ok(!hud.zones.some(z => z.comp === 'result'), 'banner never blocks the map');
sBlits.length = 0;
game.sessionVictory = false;
hud.draw(game.world);
assert.ok(sBlits.some(b => b.sx === 288 && b.sy === 967 && b.sw === 275), 'DEFEAT banner on loss');
game.ui.ctx = sCtx;
game.ui.gui = sGui;
game.world.gameOver = null;
game.sessionMessage = null;
game.sessionVictory = null;
Object.assign(st0, { destroyedUnits: 0, lostUnits: 0, damageInflicted: 0,
  damageReceived: 0, basesCaptured: 0, basesLost: 0 });

// --- BuildingPanel.setUnit(): 24-step production progress + docked health bar ---
game.world.player(0).resources = 5000;
base.subUnits = []; // keep the produced unit in slot 0 for coordinate assertions
const buildType = UNIT_TYPES[base.typeId].producedBy[0];
assert.strictEqual(game.handleHudAction({ type: 'build', typeId: buildType, baseId: base.id }), true);
const sub = game.world.unitById(base.subUnits[0]);
assert.ok(sub, 'BuildUnitCommand docks a unit in the base');
const subType = UNIT_TYPES[sub.typeId];
game.renderer.selected = new Set([base.id]);
const pBlits = [], pCtx = game.ui.ctx, pGui = game.ui.gui;
game.ui.gui = {};
game.ui.ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'drawImage') return (img, sx, sy, sw, sh, dx, dy, dw, dh) => {
      if (dw !== undefined) pBlits.push({ sx, sy, sw, sh, dx, dy, dw, dh });
    };
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const panelTop = hud.panelOrigin(F.buildingPanel.h).y;
const slot0 = { x: 4, y: Math.round(panelTop + 32) };
const atSlot0 = (sy, sw) => pBlits.find(b => b.sy === sy && b.sw === sw
  && b.dx === slot0.x && b.dy === slot0.y);
const slotWidget = () => hud.widgets.find(w => w.comp === 'panel' && w.data === -1);
hud.draw(game.world);
assert.strictEqual(sub.count, subType.cost, 'production starts with count == healthInt');
assert.ok(atSlot0(528, 80), 'isCountFull uses fullCountButtonStyle (672,528)');
assert.ok(pBlits.some(b => b.sy === 1150 && b.dx === slot0.x + 1 && b.dy === slot0.y + 1),
  'in-production slot uses the disabled unit icon');
assert.strictEqual(slotWidget().enabled, true, 'count-full slot stays clickable (cancel build)');

sub.count = Math.floor(subType.cost / 2);
pBlits.length = 0;
hud.draw(game.world);
const expectStep = Math.floor(24 * (subType.cost - sub.count) / subType.cost);
assert.ok(atSlot0(F.slotCountBar.y, 80) && atSlot0(F.slotCountBar.y, 80).sx === expectStep * 81,
  `production progress frame at 81*${expectStep}, y=1199`);
assert.strictEqual(slotWidget().enabled, false, 'partially built slot is disabled');
assert.ok(!pBlits.some(b => b.sy === F.slotHealthBar.y), 'no health bar during production');

sub.count = 0;
sub.health = 500;
pBlits.length = 0;
hud.draw(game.world);
const hpStep = Math.floor(12 * sub.health / 1000) + 12;
assert.ok(atSlot0(F.slotHealthBar.y, 80) && atSlot0(F.slotHealthBar.y, 80).sx === hpStep * 81,
  `docked health bar frame at 81*${hpStep}, y=1248`);
assert.ok(atSlot0(433, 80), 'count-zero slot returns to unitSlotButtonStyle');
assert.ok(pBlits.some(b => b.sy === 1101 && b.dx === slot0.x + 1 && b.dy === slot0.y + 1),
  'finished unit uses the enabled icon');

sub.health = 1000;
pBlits.length = 0;
hud.draw(game.world);
assert.ok(!pBlits.some(b => b.sy === F.slotHealthBar.y), 'deployed unit hides the health bar');
game.ui.ctx = pCtx;
game.ui.gui = pGui;
game.world.units = game.world.units.filter(u2 => u2 !== sub);
base.subUnits = base.subUnits.filter(id => id !== sub.id);
game.renderer.selected.clear();

// --- BuildPanelListener: slots hold finished units until a map click deploys them ---
game.setState('playing');
game.world.player(0).resources = 5000;
const slotBuildType = UNIT_TYPES[base.typeId].producedBy[0];
assert.strictEqual(game.handleHudAction({ type: 'build', typeId: slotBuildType, baseId: base.id }), true);
const canceledUnit = game.world.unitById(base.subUnits[0]);
game.renderer.selected = new Set([base.id]);
hud.draw(game.world);
const fullSlot = hud.widgets.find(w => w.comp === 'panel' && w.data === -1);
assert.strictEqual(game.handleHudAction(hud.action(fullSlot, game.world)), true);
assert.ok(!game.world.units.includes(canceledUnit), 'clicking a full-count slot cancels that build');
assert.ok(!base.subUnits.includes(canceledUnit.id), 'canceled build frees its panel slot');

assert.strictEqual(game.handleHudAction({ type: 'build', typeId: slotBuildType, baseId: base.id }), true);
const finished = game.world.unitById(base.subUnits[0]);
for (let i = 0; i < 600 && finished.count > 0; i++) game.world.step();
assert.strictEqual(finished.count, 0, 'unit finishes production');
assert.strictEqual(finished.hostedIn, base.id, 'finished unit stays inside the base');
assert.ok(base.subUnits.includes(finished.id), 'finished unit is shown in a panel slot');

game.renderer.selected = new Set([base.id]);
hud.draw(game.world);
const readySlot = hud.widgets.find(w => w.comp === 'panel' && w.data === -1);
const applied = [], originalApply = game.world.applyCommand.bind(game.world);
game.world.applyCommand = (frame) => { applied.push(frame); return originalApply(frame); };
assert.strictEqual(game.handleHudAction(hud.action(readySlot, game.world)), true);
assert.strictEqual(game.renderer.orderMode, 'deploy', 'selecting a finished slot waits for a map click');
assert.ok(game.renderer.selected.has(finished.id), 'finished slot selects the docked unit');
assert.strictEqual(finished.hostedIn, base.id, 'selecting the slot alone does not deploy');

game.pointerDown(640, 300);
game.pointerUp(640, 300);
assert.strictEqual(applied.length, 1, 'map click issues exactly one order');
assert.strictEqual(applied[0].type, 'MoveToCommand', 'map click sends a move order');
assert.strictEqual(applied[0].unitId, finished.id, 'the selected slot unit is the one ordered');
assert.strictEqual(game.renderer.selected.size, 1,
  'the deployed unit stays selected so its destination marker shows immediately');
for (let i = 0; i < 60; i++) game.world.step();
assert.strictEqual(finished.hostedIn, null, 'ordered unit leaves the base');
assert.ok(!base.subUnits.includes(finished.id), 'deployed unit frees its panel slot');
game.world.applyCommand = originalApply;
game.renderer.selected.clear();

// --- Rally point: finished units automatically march to the marker ---
game.world.player(0).resources = 5000;
assert.strictEqual(game.world.applyCommand({ playerId: 0, type: 'SetRallyPointCommand',
  unitId: base.id, rallyX: 8.5, rallyY: 4.5 }), true);
assert.strictEqual(game.handleHudAction({ type: 'build', typeId: slotBuildType, baseId: base.id }), true);
assert.strictEqual(game.handleHudAction({ type: 'build', typeId: slotBuildType, baseId: base.id }), true);
const rallyUnits = base.subUnits.slice().map(id => game.world.unitById(id));
for (let i = 0; i < 600; i++) game.world.step();
assert.ok(rallyUnits.every(u => u.hostedIn === null), 'rally point auto-deploys every finished unit');
assert.ok(rallyUnits.every(u => u.guarding), 'auto-deployed units head for the marker');
assert.strictEqual(base.subUnits.length, 0, 'rally deployment empties the panel slots');
assert.ok(rallyUnits.every(u => Math.hypot(u.guardX - 8.5, u.guardY - 4.5) <= 1.6),
  'rally orders use the spread offsets around the flag');

// --- box selection: dragging a rectangle selects own units instead of panning ---
game.setState('playing');
game.renderer.selected.clear();
game.setViewport(1280, 720, 1280, 720);
game.setSafeArea(null, 1280, 720);
game.setSetting('touchScroll', true); // start in pan mode, as a player would
hud.draw(game.world);
const boxToggle = byCompData('boxMode', 'toggle');
assert.ok(boxToggle, 'box/pan mode toggle exists in the HUD');
assert.deepStrictEqual(hud.action(boxToggle, game.world), { type: 'boxModeToggle' });
// Enter box mode through the real bottom HUD button, not by mutating settings.
const boxToggleX = boxToggle.x + boxToggle.w / 2;
const boxToggleY = boxToggle.y + boxToggle.h / 2;
game.pointerDown(boxToggleX, boxToggleY);
game.pointerUp(boxToggleX, boxToggleY);
assert.strictEqual(game.settings.touchScroll, false, 'bottom 框选 button enters box-select mode');
hud.draw(game.world);
// Place two of the player's mobile units inside a known screen rectangle.
const boxUnits = game.world.units.filter(u => u.owner === 0
  && UNIT_TYPES[u.typeId].speed > 0 && UNIT_TYPES[u.typeId].domain !== Domain.Air
  && u.hostedIn === null && !game.world.isDestroyed(u)).slice(0, 2);
assert.ok(boxUnits.length >= 1, 'world has own mobile units to box-select');
const centre = boxUnits.map(u => game.renderer.worldToScreen(u.x, u.y));
const bx0 = Math.min(...centre.map(p => p[0])) - 10;
const bx1 = Math.max(...centre.map(p => p[0])) + 10;
const by0 = Math.min(...centre.map(p => p[1])) - 10;
const by1 = Math.max(...centre.map(p => p[1])) + 10;
const camBefore = game.renderer.cameraX;
game.pointerDown(bx0, by0);
assert.ok(game.boxStart, 'touch-scroll off starts a selection rectangle');
game.pointerMove(bx1, by1);
assert.strictEqual(game.boxSelecting, true, 'dragging grows the rectangle');
assert.strictEqual(game.renderer.cameraX, camBefore, 'box drag never pans the camera');
for (const u of boxUnits) assert.ok(game.renderer.hovered.has(u.id), 'units inside the box are hovered');
game.pointerUp(bx1, by1);
for (const u of boxUnits) assert.ok(game.renderer.selected.has(u.id), 'release selects the boxed units');
assert.strictEqual(game.boxStart, null, 'box state clears after release');
assert.strictEqual(game.settings.touchScroll, true, 'box completion returns to pan mode automatically');
// The very next drag pans without another HUD toggle.
const camPan = game.renderer.cameraX;
game.pointerDown(400, 200);
assert.strictEqual(game.boxStart, null, 'pan mode does not start a rectangle');
game.pointerMove(460, 240);
assert.notStrictEqual(game.renderer.cameraX, camPan, 'drag pans the map again in scroll mode');
game.pointerUp(460, 240);
game.renderer.selected.clear();

// The selection rectangle draws only the thin edge strips from
// texture_units.png; the middle stays transparent and texture_gui.png's
// opaque grey pixels at the same coordinates are never used.
const boxDraws = [];
const boxCtx = { drawImage(...args) { boxDraws.push(args); } };
const oldCtx = game.renderer.ctx;
const oldAssets = game.renderer.assets;
const unitAtlas = { name: 'texture_units.png' };
game.renderer.ctx = boxCtx;
game.renderer.assets = { images: { 'texture_units.png': unitAtlas } };
game.boxSelecting = true;
game.boxStart = [100, 100];
game.boxEnd = [180, 160];
game.renderer.drawSelectionBox();
game.renderer.ctx = oldCtx;
game.renderer.assets = oldAssets;
game.boxSelecting = false;
game.boxStart = null;
game.boxEnd = null;
assert.strictEqual(boxDraws.length, 4, 'selection box draws only four edge strips');
assert.ok(boxDraws.every(args => args[0] === unitAtlas), 'selection box uses texture_units.png');
assert.ok(boxDraws.every(args => args[1] !== 304), 'selection box never stretches the fill frame');

// --- Head "battery" badge (GameScreen.java:2903: canCarry() == capacity > 0) ---
// Every capacity-bearing unit shows its loaded/queued count above the flag:
// mobile transports (Chinook/Transport/Hovercraft/Carrier) as well as the
// producing buildings. Previously the JS port gated on a non-existent
// t.canCarry plus speed===0, so the Chinook never displayed its cargo.
{
  const w = game.world;
  const badge = (u) => game.renderer.cargoBadge(w, u, UNIT_TYPES[u.typeId]);
  const spawnAt = (typeId) => w.spawn(typeId, 1.5, 1.5, 0);

  const humvee = spawnAt(ID.HUMVEE);
  assert.strictEqual(badge(humvee), null, 'zero-capacity units have no cargo badge');

  const chin = spawnAt(ID.CHINNOOK);
  assert.deepStrictEqual(badge(chin), { count: 0, active: 0 }, 'empty Chinook has a zero badge');
  const loaded = [];
  for (let i = 0; i < 4; i++) {
    const sub = spawnAt(ID.HUMVEE);
    sub.hostedIn = chin.id;
    sub.count = 0;
    sub.health = 1000;
    loaded.push(sub.id);
    chin.subUnits.push(sub.id);
  }
  assert.deepStrictEqual(badge(chin), { count: 4, active: 0 },
    'Chinook head badge counts its four loaded units');
  // A still-building sub-unit (count > 0) lights the yellow active overlay.
  w.unitById(loaded[0]).count = 200;
  assert.deepStrictEqual(badge(chin), { count: 4, active: 1 },
    'building sub-units light the active overlay');

  // Mobile sea/air transports show the badge too; immobile producers are kept.
  for (const typeId of [ID.TRANSPORT, ID.HOVERCRAFT, ID.CARRIER, ID.BASE_STATION]) {
    const host = spawnAt(typeId);
    host.subUnits = [loaded[1]];
    assert.strictEqual(badge(host).count, 1,
      `${UNIT_TYPES[typeId].key} must show its loaded unit count above the flag`);
  }
}

console.log('HUD_OK frames layout widgets actions groups groupBarIcons chat touch pinch safearea inGameMenu confirm volume scoreDialog resultBanner buildProgress slotDeploy rallyAutoDeploy boxSelect cargoBadge');
