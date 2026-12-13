// In-game HUD: port of com.desertstormfront.ui.hud.* + GameScreen HUD layout.
// All frames come from the original texture_gui.png atlas; coordinates are the
// original top-left logical pixels (BatchRenderer's -2/h MVP maps y=0 to top).
const { UNIT_TYPES, DAMAGE, Domain, Layer, HEALTH_SCALE, damageAgainst } = require('./data.js');
const { isCommandable, canRepair, canSetAuto, canStop } = require('./commander.js');
const { COLORS, HUD_FRAMES: F, HUD_STYLES: S, HUD_LAYOUT: L, FACTION_IDS } = require('./ui-config.js');
const { unitsRating, damageRating, basesRating } = require('./progress.js');
const messages = require('./i18n.js');

const ACTION = {
  CLOSE_PANEL: -10000,
  MOVE: 10000,
  AUTO: 10001,
  RALLY: 10002,
  SPLIT: 11000,
};
const GROUP_TOGGLE = -1;
// GroupBar.buttonStyles[3]: index = domain == Amphibian ? 1 : domain.ordinal().
const GROUP_SLOT_STYLES = ['groupSlotGround', 'groupSlotWater', 'groupSlotAir'];
// BuildingPanel/CarrierUnitPanel: 81-pixel steps in the 24-frame progress strips.
const SLOT_BAR_STEP = 81;
// Unit-panel menus come from the same Chinese MessagesBundle as the rest of
// the HUD; the English literals were only ever fallbacks and left the panels
// untranslated on device.
const tr = (key, fallback) => messages[key] || fallback;
const COMMAND_LABELS = ['Move', 'Patrol', 'Repair', 'Auto', 'Stop'].map(k => tr(k, k));
const SQUAD_LABELS = ['Move', 'Group', 'Repair', 'Stop'].map(k => tr(k, k));
// Title plate under every selection panel. Most names come from the bundle;
// a few keys are absent or mistranslated there, so keep local Chinese names.
const UNIT_NAME_KEYS = {
  HUMVEE: 'Humvee', BATTLE_TANK: 'BattleTank', ARTILLERY: 'Artillery',
  MISSILE_TANK: 'MissileTank', MECHANIC: 'Mechanic', TRUCK: 'Truck',
  FIGHTER_PLANE: 'FighterPlane', HELICOPTER: 'Helicopter', GUNBOAT: 'Gunboat',
  SUBMARINE: 'Submarine', CRUISER: 'Cruiser', CARRIER: 'Carrier',
  HOVERCRAFT: 'Hovercraft', BASE_STATION: 'BaseStation', SHIPYARD: 'Shipyard',
  AIRFIELD: 'Airfield', OILFIELD: 'OilField',
};
const UNIT_NAME_OVERRIDES = {
  GENERAL: '将军', '4X4': '四驱车', CHINNOOK: '运输直升机',
  TRANSPORT: '运输船', INFANTRY: '步兵',
};
function unitName(t) {
  if (!t) return '';
  if (UNIT_NAME_OVERRIDES[t.key]) return UNIT_NAME_OVERRIDES[t.key];
  const key = UNIT_NAME_KEYS[t.key];
  return (key && messages[key]) || t.name;
}
// SelectionPanelBase.domains/layers: ground/base, air/upper, water/base, water/under.
const DAMAGE_CATEGORIES = [
  [Domain.Ground, Layer.Base], [Domain.Air, Layer.Upper],
  [Domain.Water, Layer.Base], [Domain.Water, Layer.Under],
];

function argb(n) {
  return '#' + ((n >>> 0) & 0xffffff).toString(16).padStart(6, '0');
}
// MinimapRenderer fog colours (ARGB ints).
const FOG = {
  land: argb(-15318447), coast: argb(-15173994), water: argb(-15300174),
  unknown: argb(-14671840), neutral: argb(-8398083), own: argb(-3584),
  ally: argb(-16711936), enemy: argb(-65536),
};
function formatAmount(n) {
  return Math.round(n || 0).toLocaleString('en-US');
}
function formatTime(t) {
  const v = Math.max(0, Math.floor(t || 0));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

class Hud {
  constructor(ui, game) {
    this.ui = ui;
    this.game = game;
    this.W = 1280;
    this.H = 720;
    this.scale = 1;
    this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this.widgets = [];
    this.zones = [];
    this.pressed = null;
    this.minimapExpanded = true;
    this.minimapVisible = true;
    this.zoom = 1;                 // Java cameraZoom: only 0.5 / 1.0
    this.groupExpanded = false;
    this.selectedGroup = -1;
    this.groups = Array.from({ length: 8 }, () => []);
    this.panel = null;             // building | carrier | single | squad
    this.menuOpen = false;
    this.confirm = null;           // restart | quit
    this.scoreOpen = false;
    this.briefingOpen = false;
    this.showAI = false;
    this.chat = {
      visible: false, minimized: true, lines: [], input: '', unread: 0,
      channel: 'Offline', players: 0, typing: '', feedback: '', feedbackUntil: 0,
      x: L.chatX, y: 61,
    };
    this.voice = {
      visible: false, expanded: true, channel: '', team: '', capacity: 4,
      status: 'offline', self: null, members: [], notice: '',
    };
  }

  // GameScreen.layout(): keep the desktop HUD density, scale down on phones.
  layout(w, h, insets) {
    this.scale = Math.min(1, h / 720, w / 1280) || 1;
    this.W = Math.round(w / this.scale);
    this.H = Math.round(h / this.scale);
    const i = insets || {};
    this.insets = {
      top: (i.top || 0) / this.scale, right: (i.right || 0) / this.scale,
      bottom: (i.bottom || 0) / this.scale, left: (i.left || 0) / this.scale,
    };
    this.chat.x = L.chatX + this.insets.left;
    this.chat.y = 51 + L.chatYBelowStatus + this.insets.top;
  }

  // ---- drawing primitives (top-left logical coordinates) ----
  region(src, x, y, w, h, ox, oy) {
    const ctx = this.ui.ctx;
    const dw = w === undefined ? src.w : w;
    const dh = h === undefined ? src.h : h;
    if (!dw || !dh) return;
    const img = this.ui.gui;
    if (img && src) {
      ctx.drawImage(img, src.x + (ox || 0), src.y + (oy || 0), src.w, src.h,
        Math.round(x), Math.round(y), Math.round(dw), Math.round(dh));
    } else {
      ctx.fillStyle = '#16202c';
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(dw), Math.round(dh));
    }
  }

  // NinePatch(left,leftSplit,rightSplit,right,top,topSplit,bottomSplit,bottom).
  ninePatch(p, x, y, w, h) {
    const xs = [p[0], p[1], p[2], p[3]], ys = [p[4], p[5], p[6], p[7]];
    const left = Math.min(xs[1] - xs[0], w / 2), right = Math.min(xs[3] - xs[2], w / 2);
    const top = Math.min(ys[1] - ys[0], h / 2), bottom = Math.min(ys[3] - ys[2], h / 2);
    const dxs = [x, x + left, x + w - right, x + w];
    const dys = [y, y + top, y + h - bottom, y + h];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        this.region({ x: xs[col], y: ys[row], w: Math.max(0, xs[col + 1] - xs[col]), h: Math.max(0, ys[row + 1] - ys[row]) },
          dxs[col], dys[row], Math.max(0, dxs[col + 1] - dxs[col]), Math.max(0, dys[row + 1] - dys[row]));
      }
    }
  }

  rect(x, y, w, h, color) {
    const ctx = this.ui.ctx;
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  label(value, x, y, opts) {
    const o = opts || {};
    const ctx = this.ui.ctx;
    const lh = o.lineHeight || 22;
    if (this.ui.font && this.ui.font.glyphs.size && this.ui.images['texture_font_zh.png']) {
      // HUD coordinates are already y-down (BatchRenderer's -2/h MVP):
      // y is the line top, exactly what BMFont.draw expects. A one-pixel dark
      // keyline is the default: HUD text sits over the map, not a flat panel.
      // Pass fx: null for labels that already draw their own shadow copy.
      const fx = o.fx === undefined ? 'hud' : o.fx;
      this.ui.font.draw(ctx, value, x, y, fx ? { ...o, fx } : o);
      return;
    }
    ctx.save();
    ctx.fillStyle = o.color || COLORS.white;
    ctx.font = `${o.size || 16}px sans-serif`;
    ctx.textBaseline = 'top';
    const lines = o.maxWidth > 0 ? [String(value == null ? '' : value)] : String(value == null ? '' : value).split('\n');
    lines.forEach((line, i) => {
      let px = x;
      if (o.align === 'center') px += ((o.maxWidth || 0) - ctx.measureText(line).width) / 2;
      else if (o.align === 'right') px += (o.maxWidth || 0) - ctx.measureText(line).width;
      ctx.fillText(line, px, y + i * lh);
    });
    ctx.restore();
  }

  button(comp, data, styleName, x, y, label, opts) {
    const o = opts || {};
    const st = typeof styleName === 'object' ? styleName : S[styleName];
    if (!st) return null;
    const enabled = o.enabled !== false;
    const state = !enabled ? 3 : (this.pressed && this.pressed.comp === comp && this.pressed.data === data ? 2 : 0);
    const fx = st.fx[state] === undefined ? st.fx[st.fx.length - 1] : st.fx[state];
    const fy = st.fy[state] === undefined ? st.fy[st.fy.length - 1] : st.fy[state];
    if (fx >= 0 && fy >= 0) this.region({ x: fx, y: fy, w: st.w, h: st.h }, x, y, st.w, st.h);
    if (o.icon) this.region(o.icon, x + (o.iconX === undefined ? 11 : o.iconX), y + (o.iconY === undefined ? 4 : o.iconY));
    if (label) {
      const opts = { maxWidth: st.w, align: o.align || 'center', color: o.color || COLORS.white, size: 13 };
      const ly = o.labelY === undefined ? 29 : o.labelY;
      // InGameMenu.createButton(): black label at (0,16) under white at (1,17).
      if (o.shadow) this.label(label, x, y + ly - 1, { ...opts, color: '#000000' });
      this.label(label, x + (o.shadow ? 1 : 0), y + ly, opts);
    }
    const widget = { comp, data, x, y, w: st.w, h: st.h, enabled };
    this.widgets.push(widget);
    return widget;
  }

  zone(comp, x, y, w, h) { this.zones.push({ comp, x, y, w, h }); }

  // GameScene switching: the selection panel follows the selected units.
  sync(world) {
    const renderer = this.game.renderer;
    const sel = [...renderer.selected].map(id => world.unitById(id))
      .filter(u => u && !world.isDestroyed(u) && u.owner === 0);
    this.selectedUnits = sel;
    // GameScene.Move: a map order keeps selectedUnits so the destination
    // marker stays visible, but every panel is collapsed. Selecting another
    // unit changes the set and returns to Default, reopening its panel.
    const sig = sel.map(u => u.id).join(',');
    if (sig !== this._selectionSig) {
      this._selectionSig = sig;
      this.game.orderScene = false;
    }
    if (sel.length >= 2) this.panel = 'squad';
    else if (sel.length === 1) {
      const t = UNIT_TYPES[sel[0].typeId];
      this.panel = t.speed === 0 ? 'building' : (t.capacity > 0 ? 'carrier' : 'single');
    } else this.panel = null;
    if (this.game.orderScene) this.panel = null;
    this._panelUnit = sel.length === 1 ? sel[0] : null;
  }

  draw(world) {
    const ctx = this.ui.ctx;
    ctx.save();
    // The device scale comes first, the HUD scale on top of it: the widgets
    // keep their logical positions and land on the device pixel grid.
    const s = this.ui.renderScale || 1;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.scale(this.scale, this.scale);
    this.widgets = [];
    this.zones = [];
    this.sync(world);
    // Root container child order (GameScreen.createGlResources): last = topmost.
    this.drawTimeBar(world);
    this.drawGroupBar(world);
    this.drawBoxModeToggle(world);
    this.drawMinimap(world);
    this.drawSelectionPanel(world);
    this.drawDialogs(world);
    this.drawResultBanner(world);
    this.drawTutorialHintBox();
    this.drawChat(world);
    this.drawVoice(world);
    if (this.showAI) this.label(`FPS AI ${this.game.ai.length}`, 220, 6, { color: COLORS.white, size: 14 });
    ctx.restore();
  }

  // ---- TimeStatusBar ----
  drawTimeBar(world) {
    const mode = world.mode || {};
    const tall = mode.type === 'captureFlag' || !!(mode.hasTimeLimit && mode.hasTimeLimit());
    const src = tall ? F.timeBarTall : F.timeBar;
    // GameScreen.layout(): timeStatusBar.setX(0); setY(0). The status bar and
    // its in-game menu button own the top-left corner; safe-area/capsule insets
    // only apply to the right-side/bottom widgets that can be occluded.
    const x = 0, y = 0;
    this.region(src, x, y);
    this.zone('timeBar', x, y, src.w, src.h);
    const p = world.player(0);
    this.label(formatAmount(p ? p.resources : 0), x, y + 6, {
      maxWidth: 185, align: 'right', color: '#a0a0a0', lineHeight: 30,
    });
    if (tall) this.label(formatTime(mode.timeLimit ? mode.timeLimit - world.time : world.time),
      x + 46, y + 62, { maxWidth: 88, color: '#a0a0a0', lineHeight: 25 });
    // InGameMenuButtonListener -> GameScene.PauseMenu.
    this.button('timeBar', 'menu', 'inGameMenu', x - 2, y - 3);
  }

  // BoxSelect mode toggle: the original switches drag between panning the
  // camera and drawing a selection rectangle via UserConfig.touchScroll.
  // Place it just left of the group bar so it never covers the map centre.
  drawBoxModeToggle(world) {
    const o = this.groupBarOrigin();
    const boxMode = this.game && this.game.settings && this.game.settings.touchScroll === false;
    const x = o.x - 64, y = o.y + (this.groupExpanded ? 0 : 8);
    // The label names the NEXT action, like the manual: pan mode shows
    // "框选" to enter box selection, box mode shows "平移" to go back.
    this.button('boxMode', 'toggle', 'groupToggle', x, y, boxMode ? '平移' : '框选',
      { labelY: 16, size: 16, color: boxMode ? COLORS.white : COLORS.caption });
    this.zone('boxMode', x, y, 64, 64);
  }

  // ---- MinimapPanel + MinimapRenderer ----
  // MinimapPanel owns the top-right desktop corner; unlike the bottom group bar
  // it is not nudged by the safe-area/capsule insets, so the frame always hugs
  // the screen edge (its own inner diamond stays clear of the border).
  minimapOrigin() {
    return { x: this.W - L.minimapW, y: 0 };
  }

  drawMinimap(world) {
    const o = this.minimapOrigin();
    if (this.minimapExpanded && this.minimapVisible) {
      this.region(F.minimapExpanded, o.x, o.y);
      this.drawMinimapContent(world, o);
      this.button('minimap', 100, 'minimapCollapse', o.x + 187, o.y + 10);
      this.button('minimap', 101, 'minimapZoomIn', o.x + 46, o.y + 26, '', { enabled: this.zoom < 1 });
      this.button('minimap', 102, 'minimapZoomOut', o.x + 183, o.y + 86, '', { enabled: this.zoom > 0.5 });
      // Java contains(): expanded crops x+20..x+w, y..y+h-20.
      this.zone('minimap', o.x + 20, o.y, L.minimapW - 20, L.minimapH - 20);
    } else {
      this.region(F.minimapCollapsed, o.x + 146, o.y);
      this.button('minimap', 200, 'minimapExpand', o.x + 187, o.y + 10);
      this.zone('minimap', o.x + 184, o.y, L.minimapW - 184, Math.max(1, L.minimapH - 102));
    }
  }

  // MinimapRenderer.setViewport(): mapX = viewportW - 234 + 110, mapY = 9,
  // and MinimapPanel.setX(viewportW - 255) => panel-local +21 + 110.
  // The 128x128 fog FBO is blitted onto a 220x110 diamond whose interior is
  // transparent in texture_gui.png; the FBO itself is fully opaque.
  minimapGeometry(world, o) {
    const hw = L.minimapDiamondW / 2, hh = L.minimapDiamondH / 2;
    const w = Math.max(2, world.width), h = Math.max(2, world.height);
    return {
      mapX: o.x + 21 + 110, mapY: o.y + 9,
      hw, hh, w, h, cw: hw / w, ch: hh / h,
    };
  }

  // Affine map of FBO texcoords onto the diamond quad: left=(0,0),
  // bottom=(1,0), right=(1,1), top=(0,1). A fog cell is du=1/w, dv=1/h.
  minimapPoint(g, u, v) {
    return [g.mapX + g.hw * (u + v - 1), g.mapY + g.hh * (u - v + 1)];
  }

  minimapTilePoint(g, tx, ty) {
    return this.minimapPoint(g, tx / g.w, 1 - ty / g.h);
  }

  drawMinimapContent(world, o) {
    const ctx = this.ui.ctx;
    const g = this.minimapGeometry(world, o);
    const quad = [
      this.minimapPoint(g, 0, 1), this.minimapPoint(g, 1, 1),
      this.minimapPoint(g, 1, 0), this.minimapPoint(g, 0, 0),
    ];
    ctx.save();
    ctx.beginPath();
    quad.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.closePath();
    ctx.clip();
    // Opaque underlay: the frame is a cut-out, so the FBO quad must cover it.
    ctx.fillStyle = FOG.unknown;
    ctx.fill();
    const p = world.player(0);
    const fow = p && p.fogOfWar;
    for (let ty = 0; ty < world.height; ty++) {
      for (let tx = 0; tx < world.width; tx++) {
        const corners = [
          this.minimapTilePoint(g, tx, ty), this.minimapTilePoint(g, tx + 1, ty),
          this.minimapTilePoint(g, tx + 1, ty + 1), this.minimapTilePoint(g, tx, ty + 1),
        ];
        const explored = !fow || fow.isCornerExplored(tx, ty);
        const mask = world.grid.cornerMask(tx, ty);
        let color = FOG.unknown;
        if (explored) color = mask === 0 ? FOG.land : (mask === 15 ? FOG.water : FOG.coast);
        ctx.fillStyle = color;
        ctx.beginPath();
        corners.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
        ctx.closePath();
        ctx.fill();
      }
    }
    for (const u of world.units) {
      if (world.isDestroyed(u) || u.hostedIn !== null || !world.isUnitVisible(p, u)) continue;
      const [cx, cy] = this.minimapPoint(g, (u.x + 0.5) / g.w, 1 - (u.y + 0.5) / g.h);
      const own = u.owner === 0;
      const ally = u.owner >= 0 && p && world.player(u.owner) && world.player(u.owner).team === p.team;
      const size = UNIT_TYPES[u.typeId].speed === 0 ? 3 : 2;
      this.rect(cx - size / 2, cy - size / 2, size, size,
        u.owner == null ? FOG.neutral : (own ? FOG.own : (ally ? FOG.ally : FOG.enemy)));
    }
    // EscortMode target marker, blinking at 2Hz (MinimapRenderer render()).
    if (world.mode && world.mode.type === 'escort' && Math.floor(world.time * 2) % 2 === 0 && world.mode.target) {
      const t = world.mode.target;
      const [cx, cy] = this.minimapTilePoint(g, t.x, t.y);
      this.rect(cx - 2, cy - 2, 4, 4, '#ffffff');
    }
    // Viewport rectangle (UserConfig.isRenderDetails()).
    const r = this.game.renderer;
    const halfX = (this.W / r.scale) / 4, halfY = (this.H / r.scale) / 8;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    const corners = [
      [r.cameraX - halfX, r.cameraY - halfY], [r.cameraX + halfX, r.cameraY - halfY],
      [r.cameraX + halfX, r.cameraY + halfY], [r.cameraX - halfX, r.cameraY + halfY],
    ];
    ctx.beginPath();
    corners.forEach(([x, y], i) => {
      const [sx, sy] = this.minimapPoint(g, x / g.w, 1 - y / g.h);
      if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // GameScreen.update(): toTileX/toTileY(f,f2,220,110) invert the blit quad.
  hitMinimap(sx, sy, world) {
    if (!this.minimapExpanded || !this.minimapVisible) return null;
    const g = this.minimapGeometry(world, this.minimapOrigin());
    const x = sx / this.scale - g.mapX, y = sy / this.scale - g.mapY;
    if (Math.abs(x) / g.hw + Math.abs(y - g.hh) / g.hh > 1) return null;
    const u = (x / g.hw + y / g.hh) / 2;
    const v = 1 + x / (2 * g.hw) - y / (2 * g.hh);
    const tx = u * world.width, ty = (1 - v) * world.height;
    if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return null;
    return { x: tx, y: ty };
  }

  // ---- GroupBar ----
  groupBarOrigin() {
    return {
      x: L.groupBarLeftInset + ((this.W - L.groupBarLeftInset) - L.groupBarW) / 2,
      y: this.H - L.groupBarH - this.insets.bottom,
    };
  }

  drawGroupBar(world) {
    const o = this.groupBarOrigin();
    this.zone('groupBar', o.x, o.y, L.groupBarW, L.groupBarH);
    // GroupBar.refresh(): the four corner-bracket frames are (711, 604 + 59*k).
    const anim = 604 + 59 * (Math.floor(Date.now() / 100) % 4);
    this.button('groupBar', GROUP_TOGGLE, 'groupToggle', o.x, o.y + (this.groupExpanded ? 0 : 8));
    if (this.groupExpanded) this.region(F.groupToggleIcon, o.x + 3, o.y + 3, 58, 58, 0, anim);
    // UnitGroupSet lives on the Player (Java), so read the authoritative groups.
    const playerGroups = (world.player(0) && world.player(0).groups) || [];
    for (let i = 0; i < 8; i++) {
      const ids = (playerGroups[i] || []).slice();
      const units = ids.map(id => world.unitById(id)).filter(u => u && !world.isDestroyed(u));
      this.groups[i] = units.map(u => u.id);
      const selected = this.selectedGroup === i;
      const x = o.x + 63 + i * 60, y = o.y + (selected ? 3 : 11);
      let st = 'groupSlot';
      if (units.length) {
        // GroupBar.refresh(): buttonStyles[domain == Amphibian ? 1 : domain.ordinal()].
        const d = UNIT_TYPES[units[0].typeId].domain;
        st = GROUP_SLOT_STYLES[d === Domain.Amphibian ? 1 : d];
      }
      this.button('groupBar', i, st, x, y);
      // Every slot keeps its own TextureRegion(0,400,32,32): x=0 is the "+" of
      // an empty group, x=33*(id+1) is the group's number glyph.
      this.region(F.groupSlotIcon, x + 13, y + 12, 32, 32, units.length ? 33 * (i + 1) : 0, 0);
      if (units.length) {
        this.label(String(units.length), x, y + 31, {
          maxWidth: 50, align: 'right', color: argb(-65792), size: 13,
        });
      }
      // GroupBar.selectGroup(): brackets mark the selected slot even when empty.
      if (selected) this.region(F.groupToggleIcon, x, y, 58, 58, 0, anim);
    }
  }

  // GameScreen.selectUnitGroup / assignUnitsToGroup / addUnitsToGroup.
  selectGroup(i) {
    this.selectedGroup = i;
    const ids = this.groups[i] || [];
    const r = this.game.renderer;
    r.selected.clear();
    for (const id of ids) r.selected.add(id);
    return ids.length > 0;
  }

  assignGroup(i) {
    const ids = [...this.game.renderer.selected].filter(id => {
      const u = this.game.world.unitById(id);
      return u && UNIT_TYPES[u.typeId].speed > 0;
    });
    if (ids.length) {
      this.game.world.applyCommand({ type: 'AssignSquadCommand', playerId: this.game.humanId(), groupId: i, unitIds: ids });
    }
    this.groups[i] = ids;
    this.selectedGroup = i;
    return ids.length;
  }

  addToGroup(i) {
    const dom = this.groups[i].length
      ? UNIT_TYPES[this.game.world.unitById(this.groups[i][0]).typeId].domain : null;
    const merged = this.groups[i].slice();
    for (const id of this.game.renderer.selected) {
      const u = this.game.world.unitById(id);
      if (!u || UNIT_TYPES[u.typeId].speed === 0) continue;
      if (dom !== null && UNIT_TYPES[u.typeId].domain !== dom) continue;
      if (merged.indexOf(id) < 0) merged.push(id);
    }
    if (merged.length) {
      this.game.world.applyCommand({ type: 'AssignSquadCommand', playerId: this.game.humanId(), groupId: i, unitIds: merged });
    }
    this.groups[i] = merged;
    return merged.length;
  }

  // ---- selection panels ----
  panelOrigin(h) {
    // GameScreen.layout(): every selection panel is anchored to x=0.
    return {
      x: 0,
      y: L.panelBaseY + ((this.H - L.panelBaseY) - (h - L.panelBottomInset)) / 2,
    };
  }

  drawSelectionPanel(world) {
    if (!this.panel) return;
    const kind = this.panel;
    const bg = kind === 'building' ? F.buildingPanel
      : (kind === 'single' ? F.singlePanel : F.carrierPanel);
    const o = this.panelOrigin(bg.h);
    this.region(bg, o.x, o.y);
    if (kind === 'single') this.region(F.singlePanelFooter, o.x + 15, o.y + bg.h - 17, 194, 17);
    this.zone('panel', o.x, o.y, bg.w, bg.h);
    // SelectionPanelBase: title plate + close tab + info panel + action buttons.
    this.region(F.panelTitle, o.x + 30, o.y + bg.h);
    this.button('panel', ACTION.CLOSE_PANEL, 'panelClose', o.x + 176, o.y);
    // SelectionPanelBase.updatePanel(): infoContainer visible only for grouped units.
    const u = this._panelUnit;
    const t = u ? UNIT_TYPES[u.typeId] : null;
    // SquadPanel.setUnits(): the group / auto flags are decided by every
    // selected unit. A squad has no _panelUnit, so derive them from the list.
    const squadUnits = this.panel === 'squad' ? (this.selectedUnits || []) : null;
    const grouped = squadUnits
      ? squadUnits.some(su => su.groupId !== null && su.groupId !== undefined)
      : !!(u && u.groupId !== null && u.groupId !== undefined);
    // SelectionPanelBase: labels on the light panelSmall/infoPanel buttons use
    // a dark font (Label.a(-805306368) = 0xD0000000), not the white HUD text.
    const sideLabel = { color: COLORS.black };
    if (grouped) {
      this.region(F.infoPanel, o.x + 181, o.y + 107);
      this.button('panel', ACTION.SPLIT, 'panelSmall', o.x + 193, o.y + 120,
        messages['Split'] || 'Split',
        { icon: F.splitIcon, iconX: 17, iconY: 4, labelY: 23, size: 12, ...sideLabel });
    }
    // Extra side panels exist for Building/Carrier/Squad. The base's Rally
    // panel keeps the mobilePanel/actionButton (Move) slot too: it deploys the
    // finished sub-units (SelectionPanelBase data 10000 -> 'deploy').
    if (kind !== 'single') {
      const ey = kind === 'building' ? 87 : 214;
      let side, lit;
      if (squadUnits) {
        // SquadPanel.setUnits(): a squad with any carrier shows Auto (lit only
        // when every carrier is hosted-auto), otherwise the mobile Move side.
        const carriers = squadUnits.filter(su => UNIT_TYPES[su.typeId].canCarryAircraft);
        side = carriers.length ? 'auto' : 'move';
        lit = side === 'auto' && carriers.every(c => !!c.hostedAuto);
      } else {
        side = t && t.canCarryAircraft ? 'auto' : (t && t.speed === 0 ? 'rally' : 'move');
        // SelectionPanelBase.updatePanel(): the dark slot above the side menu is
        // covered by the green (256,887,56,20) highlight once the rally point is
        // confirmed (hasMoveTarget) or hosted-auto is enabled (carrier/airfield).
        lit = side === 'rally' ? !!(u && u.hasMoveTarget) : !!(side === 'auto' && u && u.hostedAuto);
      }
      if (side !== 'move') this.region({ x: 915, y: 402, w: 91, h: 142 }, o.x + 181, o.y + ey);
      if (lit) this.region(F.rowHighlight, o.x + 194, o.y + ey + 6);
      // Draw the mobilePanel frame before the upper button: its 3px overlap
      // would otherwise cut off the Rally label (SelectionPanelBase y+158).
      if (side === 'rally' || side === 'move') this.region(F.infoPanel, o.x + 181, o.y + ey + 71);
      if (side === 'auto') {
        this.button('panel', ACTION.AUTO, 'panelSmall', o.x + 193, o.y + ey + 29,
          messages['Auto'] || 'Auto',
          { icon: { x: 313, y: 887, w: 30, h: 21 }, iconX: 14, iconY: 5, labelY: 26, size: 12, ...sideLabel });
      } else if (side === 'rally') {
        this.button('panel', ACTION.RALLY, 'panelSmall', o.x + 193, o.y + ey + 29,
          messages['Rally'] || 'Rally',
          { icon: { x: 367, y: 887, w: 22, h: 21 }, iconX: 18, iconY: 4, labelY: 26, size: 12, ...sideLabel });
      }
      // SelectionPanelBase creates actionButton (data 10000 = Move/deploy) once
      // for every non-single panel and only gates its enabled state; it is NOT
      // tied to mobilePanel visibility. So the base/shipyard Rally side, the
      // airfield/carrier Auto side and the mobile Squad side all show Move.
      // The original omits it on the airfield here -> synced from original data.
      this.button('panel', ACTION.MOVE, 'panelSmall', o.x + 193, o.y + ey + 84,
        messages['Move'] || 'Move',
        { icon: { x: 345, y: 887, w: 21, h: 21 }, iconX: 19, iconY: 5, labelY: 26, size: 12, ...sideLabel });
    }
    if (kind === 'building') this.drawBuildingPanel(world, o);
    else if (kind === 'carrier') this.drawCarrierPanel(world, o);
    else if (kind === 'single') this.drawSinglePanel(world, o);
    else this.drawSquadPanel(world, o);
    if (u) this.label(unitName(UNIT_TYPES[u.typeId]), o.x + 43, o.y + bg.h + 7, {
      maxWidth: 122, align: 'center', color: '#b0b0b0', size: 13, fx: 'title',
    });
  }

  commandIcon(i) { return { x: 579 + i * 57, y: 577, w: 56, h: 26 }; }

  // UnitPanelBase.setUnit(): header icon + averaged domain damage bars. The
  // original hides both damage rows for immobile buildings.
  drawUnitPanelBase(o, u) {
    if (!u) return;
    const t = UNIT_TYPES[u.typeId];
    this.region(F.unitTypeIconDisabled, o.x + 6, o.y + 33, 78, 48, u.typeId * 79, 0);
    if (!t || t.speed === 0) return;
    for (let i = 0; i < DAMAGE_CATEGORIES.length; i++) {
      const [domain, layer] = DAMAGE_CATEGORIES[i];
      const targets = UNIT_TYPES.filter(ut => ut.domain === domain && ut.layer === layer && ut.id < DAMAGE.length);
      if (!targets.length) continue;
      const against = Math.min(5, Math.floor(5 * targets.reduce(
        (sum, ut) => sum + (damageAgainst(ut.id, u.typeId) || 0), 0) / targets.length / 200));
      const from = Math.min(5, Math.floor(5 * targets.reduce(
        (sum, ut) => sum + (damageAgainst(u.typeId, ut.id) || 0), 0) / targets.length / 200));
      const x = o.x + 96 + i * 19;
      if (against > 0) this.region({ ...F.damageAgainst, x: 241 + against * 13 }, x, o.y + 50);
      if (from > 0) this.region({ ...F.damageFrom, x: 241 + from * 13 }, x, o.y + 65);
    }
  }

  // SingleUnitPanel/CarrierUnitPanel.setUnit(): repair and auto share one slot;
  // only the variant valid for the selected unit's domain is created. The
  // active command uses frameY[3] = 531, and Move blinks frameX[0] 0/162.
  commandButtons(world, o, count) {
    const u = this._panelUnit;
    const pl = world.player(0);
    // UnitType.isFlying() == flyHeight != 0; the Chinook is Domain.Air but
    // flyHeight 0, so it uses the Repair (not Auto) command slot like the original.
    const flying = !!(u && UNIT_TYPES[u.typeId].flyHeight !== 0);
    const commandable = !!(u && pl && isCommandable(world, pl, u));
    const mode = u ? u.orderMode : null;
    const blink = Math.floor((this.game.renderer.gameTimeMillis || 0) / 400) % 2 === 0;
    for (let i = 0; i < count; i++) {
      if (i === 2 && flying) continue;
      if (i === 3 && !flying) continue;
      let enabled = commandable;
      let active = false;
      if (i === 1) active = mode === 'patrol' || mode === 'rally';
      else if (i === 2) {
        enabled = commandable && !!pl && canRepair(world, pl, u);
        active = mode === 'repair';
      } else if (i === 3) {
        enabled = commandable && !!pl && canSetAuto(world, pl, u);
        active = mode === 'auto';
      } else if (i === 4) enabled = !!(u && pl && canStop(world, pl, u));
      if (active) enabled = false;
      const n = i < 3 ? i : i - 1;
      let style = 'unitSlot';
      if (i === 0) style = { ...S.unitSlot, fx: [blink ? 162 : 0, 81, 162, 243] };
      else if (active) style = { ...S.unitSlot, fy: [433, 433, 433, 531] };
      this.button('panel', i, style, o.x + 4 + (n % 2) * 87,
        o.y + 88 + Math.floor(n / 2) * 56, COMMAND_LABELS[i],
        { icon: this.commandIcon(i), labelY: 29, size: 12, enabled });
    }
  }

  drawBuildingPanel(world, o) {
    const u = this._panelUnit;
    const t = u ? UNIT_TYPES[u.typeId] : null;
    const pl = world.player(0);
    const list = t ? t.producedBy : [];
    for (let i = 0; i < 6; i++) {
      const tid = list[i];
      const x = o.x + 4 + (i % 3) * 87, y = o.y + 261 + Math.floor(i / 3) * 55;
      const ut = tid === undefined ? null : UNIT_TYPES[tid];
      this.button('panel', i + 1, 'production', x, y, ut ? String(ut.cost) : '',
        { enabled: !!ut && !!pl && pl.resources >= ut.cost, labelY: 26, align: 'right', size: 12 });
      if (ut) this.region(F.unitTypeIcon, x + 1, y + 1, 78, 48, tid * 79, 0);
    }
    for (let i = 0; i < 8; i++) {
      const x = o.x + 4 + (i % 2) * 87, y = o.y + 32 + Math.floor(i / 2) * 56;
      const sid = u ? u.subUnits[i] : null;
      const sub = sid === null || sid === undefined ? null : world.unitById(sid);
      if (!sub) {
        this.button('panel', -i - 1, 'unitSlot', x, y);
        this.region(i < (t ? t.capacity : 0) ? F.emptySlot : F.lockedSlot, x, y);
        continue;
      }
      // BuildingPanel.setUnit(): isCountFull -> fullCountButtonStyle,
      // !isCountZero -> 24-step count-progress DISABLED frame, isCountZero ->
      // normal slot style plus a health/altitude bar while still docked.
      const st = UNIT_TYPES[sub.typeId];
      const counting = sub.count > 0;
      const countFull = sub.count === st.cost;
      let style = 'unitSlot', enabled = true;
      if (countFull) style = 'fullCount';
      else if (counting) {
        const n = clamp(Math.floor(24 * (st.cost - sub.count) / st.cost), 0, 24);
        style = { ...S.unitSlot, fx: [0, 81, 162, n * SLOT_BAR_STEP],
          fy: [433, 433, 433, F.slotCountBar.y] };
        enabled = false;
      }
      this.button('panel', -i - 1, style, x, y, null, { enabled });
      if (!counting && !this.isSubUnitDeployed(sub, st)) {
        this.region(F.slotHealthBar, x, y, 80, 48, this.slotHealthBarStep(sub, st) * SLOT_BAR_STEP, 0);
      }
      // icons[n] uses enabledUnitTypeIcons only when count == 0.
      this.region(counting ? F.unitTypeIconDisabled : F.unitTypeIcon,
        x + 1, y + 1, 78, 48, sub.typeId * 79, 0);
    }
  }

  // Unit.isDeployed(): a docked unit is deployed at full health and altitude.
  isSubUnitDeployed(sub, st) {
    if (sub.hostedIn === null || sub.hostedIn === undefined) return true;
    return sub.health >= HEALTH_SCALE && (st.flyHeight === 0 || sub.progress >= st.flyHeight);
  }

  // BuildingPanel/CarrierUnitPanel: 12*health/1000 + (flying ? 12*progress/altitude : 12).
  slotHealthBarStep(sub, st) {
    const health = Math.floor(12 * sub.health / HEALTH_SCALE);
    const altitude = st.flyHeight === 0 ? 12 : Math.floor(12 * sub.progress / st.flyHeight);
    return clamp(health + altitude, 0, 24);
  }

  drawCarrierPanel(world, o) {
    const u = this._panelUnit;
    this.drawUnitPanelBase(o, u);
    this.commandButtons(world, o, 5);
    const capacity = u ? UNIT_TYPES[u.typeId].capacity : 0;
    for (let i = 0; i < 6; i++) {
      const x = o.x + 4 + (i % 2) * 87, y = o.y + 204 + Math.floor(i / 2) * 56;
      const sid = u ? u.subUnits[i] : null;
      const sub = sid === null || sid === undefined ? null : world.unitById(sid);
      // CarrierUnitPanel.setUnit(): slotIcons carry the sub-unit type icon.
      this.button('panel', -i - 1, sub && sub.count > 0 ? 'fullCount' : 'unitSlot', x, y);
      if (sub) {
        this.region(sub.count === 0 ? F.unitTypeIcon : F.unitTypeIconDisabled,
          x + 1, y + 1, 78, 48, sub.typeId * 79, 0);
      } else {
        this.region(i < capacity ? F.emptySlot : F.lockedSlot, x, y);
      }
    }
  }

  drawSinglePanel(world, o) {
    this.drawUnitPanelBase(o, this._panelUnit);
    this.commandButtons(world, o, 5);
  }

  drawSquadPanel(world, o) {
    this.region(F.squadPanel, o.x + 5, o.y + 33);
    const icons = [579, 864, 693, 807];
    const units = this.selectedUnits || [];
    const pl = world.player(0);
    // SquadPanel.setUnits(): each action is enabled only when some selected
    // unit can actually receive it (hasCommandableUnit/canAssignSquad/
    // hasRepairableUnit/canStopAny).
    const hasCommandable = !!pl && units.some(u => isCommandable(world, pl, u));
    const canAssign = units.some(u => !world.isDestroyed(u) && u.count === 0);
    const hasRepairable = !!pl && units.some(u => canRepair(world, pl, u));
    const canStopAny = !!pl && units.some(u => canStop(world, pl, u));
    const enabled = [hasCommandable, canAssign, hasRepairable, canStopAny];
    // SquadPanel.setUnits(): the Move button's frameX[0] blinks every 400ms.
    const blink = Math.floor((this.game.renderer.gameTimeMillis || 0) / 400) % 2 === 0;
    for (let i = 0; i < 4; i++) {
      const x = o.x + 4 + (i % 2) * 87, y = o.y + 88 + Math.floor(i / 2) * 56;
      const style = i === 0 ? { ...S.unitSlot, fx: [blink ? 162 : 0, 81, 162, 243] } : 'unitSlot';
      this.button('panel', i, style, x, y, SQUAD_LABELS[i],
        { icon: { x: icons[i], y: 577, w: 56, h: 26 }, labelY: 29, size: 12, enabled: enabled[i] });
    }
    const counts = new Map();
    for (const u of this.selectedUnits || []) counts.set(u.typeId, (counts.get(u.typeId) || 0) + 1);
    const types = [...counts.keys()].slice(0, 6);
    for (let i = 0; i < 6; i++) {
      const x = o.x + 4 + (i % 2) * 87, y = o.y + 204 + Math.floor(i / 2) * 55;
      this.region(F.selectionStatsSlot, x, y);
      const tid = types[i];
      if (tid !== undefined) {
        this.region(F.unitTypeIcon, x + 1, y + 1, 78, 48, tid * 79, 0);
        this.label(String(counts.get(tid)), x, y + 26, { maxWidth: 76, align: 'right', size: 12 });
      } else this.region(F.emptySlot, x, y);
    }
  }

  // ---- dialogs / banners ----
  center(size) {
    return { x: (this.W - size.w) / 2, y: (this.H - size.h) / 2 };
  }

  // OkDialog.java: the button is at (174,329) inside the 540x388 panel;
  // several buttons stack upward from that anchor (top-left coordinates).
  dialog(comp, src, buttons) {
    const o = this.center(src);
    this.region(src, o.x, o.y);
    this.zone(comp, o.x, o.y, src.w, src.h);
    const st = S.dialogButton;
    const rowY = src.h - 59;
    buttons.forEach((b, i) => {
      this.button(comp, b.data === undefined ? i : b.data, 'dialogButton',
        o.x + (src.w - st.w) / 2, o.y + rowY - i * (st.h + 8), b.label, { labelY: 16 });
    });
    return o;
  }

  // OkDialog: titleShadowLabel(47,18) + titleLabel(45,16), fontXirod17.
  dialogTitle(title, o) {
    this.label(title, o.x + 47, o.y + 18, { color: '#000000' });
    this.label(title, o.x + 45, o.y + 16, { color: COLORS.white });
  }

  volumeLabel(value, offKey, percentKey) {
    const step = Math.max(0, Math.min(10, Math.round((value === undefined ? 0 : value) * 10)));
    if (step === 0) return messages[offKey] || 'Off';
    return String(messages[percentKey] || '').split('{0}').join(String(step * 10));
  }

  // ListBox(43,y,250): minus / label / plus inside the panel's bottom row.
  // ListBoxListener steps the selected index; at 0%/100% the arrow is disabled.
  drawVolumeListBox(o, y, volume, offKey, percentKey, key) {
    const x = o.x + 43, yy = o.y + y;
    const step = Math.max(0, Math.min(10, Math.round((volume === undefined ? 0 : volume) * 10)));
    this.button('menu', key + 'Down', 'listBoxItem', x, yy, null, { enabled: step > 0 });
    this.button('menu', key + 'Up', 'listBoxSelection', x + 298, yy, null, { enabled: step < 10 });
    this.label(this.volumeLabel(volume, offKey, percentKey), x + 48, yy + (48 - 22) / 2,
      { maxWidth: 250, align: 'center', color: '#a0a0a0' });
  }

  // InGameMenu.java: 513x348 panel with a "Menu" title, three left-column
  // buttons, the objective scroll pane and two volume ListBox rows.
  drawInGameMenu(world) {
    const src = F.inGameMenu;
    const o = this.center(src);
    this.region(src, o.x, o.y);
    this.zone('menu', o.x, o.y, src.w, src.h);
    this.dialogTitle(messages['Menu'] || 'Menu', o);
    const entries = [
      { data: 'resume', key: 'Resume', fallback: 'Resume' },
      { data: 'restartConfirm', key: 'Restart', fallback: 'Restart' },
      { data: 'quitConfirm', key: 'QuitGame', fallback: 'Quit Game' },
    ];
    entries.forEach((b, i) => {
      this.button('menu', b.data, 'dialogButton', o.x + 43, o.y + 46 + i * 54,
        messages[b.key] || b.fallback, { labelY: 17, shadow: true });
    });
    // ScrollPane(251,48,219x152) shows GameMode.getObjective(player).
    const objective = world.mode && world.mode.getObjective
      ? world.mode.getObjective(world.player(0)) : '';
    this.label(objective, o.x + 251, o.y + 48, { maxWidth: 199, color: '#a0a0a0' });
    const settings = (this.game && this.game.settings) || {};
    this.drawVolumeListBox(o, 215, settings.sfxVolume, 'SoundFXOff', 'SoundFXPercentX', 'sfx');
    this.drawVolumeListBox(o, 270, settings.musicVolume, 'MusicOff', 'MusicPercentX', 'music');
  }

  // GameScreen.java:2017/2019 restartDialog + quitDialog.
  confirmContent(which) {
    const restart = which === 'restart';
    return {
      title: messages[restart ? 'RestartGame' : 'QuitGame'] || (restart ? 'Restart Game' : 'Quit Game'),
      text: messages[restart ? 'DoYouReallyWantToRestartETC' : 'DoYouReallyWantToQuitETC'] || '',
      buttons: [
        { label: messages[restart ? 'Restart' : 'Quit'] || (restart ? 'Restart' : 'Quit'), data: which },
        { label: messages['Cancel'] || 'Cancel', data: 'cancel' },
      ],
    };
  }

  // MessageDialog.java: the 503x332 panel has a transparent content region,
  // so the NinePatchImage must be drawn over the atlas' placeholder squares
  // before the scroll-pane text and the button underlays go in.
  drawConfirmDialog(content) {
    const src = F.messageDialog;
    const o = this.center(src);
    this.region(src, o.x, o.y);
    this.zone('confirm', o.x, o.y, src.w, src.h);
    this.ninePatch([1456, 1461, 1466, 1472, 52, 57, 62, 68], o.x + 46, o.y + 49, 412, 199);
    this.dialogTitle(content.title, o);
    // ScrollPane(46,51,413,196); textLabel maxWidth = 413 - scrollBarWidth(28).
    this.label(content.text, o.x + 46, o.y + 51, { maxWidth: 385, color: '#a0a0a0' });
    // setLines(): buttons centred on 496, each with a (241,314,197,51) underlay.
    const n = content.buttons.length;
    const startX = (496 - (n * S.dialogButton.w + (n - 1) * 4)) / 2;
    content.buttons.forEach((b, i) => {
      const bx = startX + i * (S.dialogButton.w + 6);
      this.region({ x: 241, y: 314, w: 197, h: 51 }, o.x + bx - 3, o.y + 255);
      this.button('confirm', b.data, 'dialogButton', o.x + bx, o.y + 257, b.label,
        { labelY: 17, shadow: true });
    });
    return o;
  }

  // ScoreDialog.java extends OkDialog(967,622,540,388): Player/Enemy columns,
  // three labelled statistic rows with rating stars, and the victory/defeat
  // message in OkDialog's ScrollPane(56,210,431,103).
  scoreRows(s) {
    // TextFormatter.formatTenths(): damage stats are stored in health units.
    const tenths = n => `${Math.floor((n || 0) / 1000)}.${Math.floor((n || 0) / 100) % 10}`;
    return [
      { key: 'UnitsDestroyedLost', y: 91, ry: 88, own: String(s.destroyedUnits || 0),
        foe: String(s.lostUnits || 0), rating: unitsRating(s) },
      { key: 'DamageInflicedSustained', y: 123, ry: 120, own: tenths(s.damageInflicted),
        foe: tenths(s.damageReceived), rating: damageRating(s) },
      { key: 'BasesCapturedLost', y: 155, ry: 152, own: String(s.basesCaptured || 0),
        foe: String(s.basesLost || 0), rating: basesRating(s) },
    ];
  }

  drawScoreDialog(world, okLabel) {
    const o = this.dialog('score', F.scoreDialog, [{ label: okLabel, data: 'closeScore' }]);
    // GameScreen: setTitle("Victory!") / setTitle("Defeat!"), not "Score".
    const won = this.game.sessionVictory !== false;
    this.dialogTitle(won ? (messages['Victory'] || 'Victory!') : (messages['Defeat'] || 'Defeat!'), o);
    const s = (world.player(0) || {}).stats || {};
    const head = argb(-8355712), ink = argb(-6250336);
    const own = argb(-7168), foe = argb(-65536);
    const centered = { maxWidth: 75, align: 'center' };
    this.label(messages['Player'] || 'Player', o.x + 275, o.y + 58, { ...centered, color: head });
    this.label(messages['Enemy'] || 'Enemy', o.x + 360, o.y + 58, { ...centered, color: head });
    for (const r of this.scoreRows(s)) {
      this.label(messages[r.key] || r.key, o.x + 59, o.y + r.y, { color: ink });
      // Shadow labels at (+1,+1) are added before their coloured counterparts.
      this.label(r.own, o.x + 276, o.y + r.y + 1, { ...centered, color: '#000000' });
      this.label(r.own, o.x + 275, o.y + r.y, { ...centered, color: own });
      this.label(r.foe, o.x + 361, o.y + r.y + 1, { ...centered, color: '#000000' });
      this.label(r.foe, o.x + 360, o.y + r.y, { ...centered, color: foe });
      this.region(F.scoreRating, o.x + 461, o.y + r.ry, 22, 20, 23 * r.rating, 0);
    }
    // OkDialog.setMessage(GameMode.getVictoryMessage/getDefeatMessage).
    const message = this.game.sessionMessage || this.game.renderer.sessionMessage || '';
    this.label(message, o.x + 56, o.y + 210, { maxWidth: 403, color: ink });
  }

  drawDialogs(world) {
    const okLabel = messages['OK'] || 'OK';
    if (this.menuOpen) {
      this.drawInGameMenu(world);
    } else if (this.confirm) {
      this.drawConfirmDialog(this.confirmContent(this.confirm));
    } else if (this.scoreOpen) {
      this.drawScoreDialog(world, okLabel);
    }
    if (this.briefingOpen) {
      const o = this.dialog('briefing', F.missionBriefing, [{ label: okLabel, data: 'briefingAccept' }]);
      // GameScreen: missionBriefingDialog.setTitle("Mission Objective").
      this.dialogTitle('MISSION OBJECTIVE', o);
      // MissionBriefingDialog.setPlayers(): 2x2 allied / 2x2 enemy portraits.
      const players = world.players || [];
      const me = world.player(0) || players[0];
      let allies = 0, enemies = 0;
      for (const p of players) {
        if (!p) continue;
        const ally = me && (p.id === me.id || (me.team != null && p.team === me.team));
        const slot = ally ? allies++ : enemies++;
        if (slot >= 4) continue;
        const x = o.x + (ally ? 50 : 345) + (slot % 2) * 79;
        const y = o.y + 48 + Math.floor(slot / 2) * 78;
        const faction = FACTION_IDS[String(p.nation || '').toUpperCase()] || 0;
        this.region(F.flag, x, y, 68, 69, faction * 69, 0);
      }
      // OkDialog.setMessage(GameMode.getObjective(player)) -> scrollPane(56,210,431,103).
      const objective = world.mode && world.mode.getObjective
        ? world.mode.getObjective(me) : (this.game.briefingText || '');
      this.label(objective, o.x + 56, o.y + 210, { maxWidth: 403, color: '#a0a0a0' });
    }
  }

  drawResultBanner(world) {
    // GameScreen.setScene(): MissionTerminated shows ResultBanner and
    // ScoreDialog shows the score dialog; they are mutually exclusive.
    if (!world.gameOver || this.scoreOpen || this.confirm || this.menuOpen || this.briefingOpen) return;
    const h = F.resultSeparator.h, y = (this.H - h) / 2;
    // ResultBanner.resize(): separatorImage stretched to the screen width.
    this.region(F.resultSeparator, 0, y, this.W, h);
    const banner = this.game.sessionVictory === false ? F.resultBannerDefeat : F.resultBannerVictory;
    this.region(banner, (this.W - banner.w) / 2, y + (h - banner.h) / 2 + 1);
    // No button here: GameScreen switches to GameScene.ScoreDialog on a timer.
  }

  // TutorialHintBox: hintBoxNinePatch + hintBoxButtonStyle + layoutByAnchor.
  drawTutorialHintBox() {
    const box = this.game.renderer.tutorial;
    if (!box || !box.isVisible()) return;
    const w = Math.min(L.hintBoxW, this.W - 20);
    const text = String(box.getText() || '');
    const lines = this.ui.font ? this.ui.font.wrap(text, 480) : [text];
    const textH = lines.length * 22;
    const waiting = box.isWaitingForConfirmation();
    // TutorialHintBox.applyCurrentStep(): patch height = 10 + textH + 28 + 10.
    const h = waiting ? textH + 48 : textH + 17;
    const a = box.layout(w, h, this.W, this.H);
    const x = Math.max(0, a.x), y = Math.max(0, a.y);
    const ink = argb(-14671840);
    this.ninePatch([208, 218, 223, 234, 1, 11, 16, 27], x, y, w, h);
    lines.forEach((line, i) => this.label(line, x + 10, y + 10 + i * 22, { maxWidth: 480, color: ink, size: 13 }));
    if (waiting) {
      this.button('tutorial', 'next', 'hintBoxButton', x + 365, y + (10 + textH - 30), 'Next',
        { labelY: 39, color: ink, size: 14 });
    }
    this.zone('tutorial', x, y, w, h);
  }

  // ---- ChatHud (multiplayer only) ----
  setChatState(state) {
    Object.assign(this.chat, state || {});
  }

  pushChat(line) {
    const c = this.chat;
    c.lines.push(line);
    if (c.lines.length > 50) c.lines.shift();
    if (c.minimized) c.unread++;
  }

  setVoiceState(state) {
    Object.assign(this.voice, state || {});
  }

  // Team voice panel: one channel per faction, at most four active speakers.
  // The roster shows every teammate's independent switch state; only the local
  // player's two switches are tappable (the authority rejects foreign flags).
  drawVoice(world) {
    const v = this.voice;
    if (!v.visible) return;
    const w = 260;
    const shown = Math.min(v.capacity || 4, 4);
    const h = v.expanded ? 86 + shown * 16 : 28;
    const x = clamp(this.chat.x + (this.chat.visible ? 330 : 0), 0, Math.max(0, this.W - w));
    const y = clamp(this.chat.y, 0, Math.max(0, this.H - h));
    this.rect(x, y, w, h, 'rgba(8,16,28,0.9)');
    this.zone('voice', x, y, w, h);
    this.button('voice', 'voiceToggle', 'panelSmall', x + w - 61, y + 2,
      v.expanded ? '-' : '+', { labelY: 8, size: 12 });
    const self = v.self || { listenOnly: false, speaking: true, canSpeak: false };
    const team = v.team || (v.channel ? v.channel.split(':')[1] : '');
    this.label(`语音 ${team || '未连接'} ${v.members.length}/${v.capacity || 4}`,
      x + 6, y + 4, { maxWidth: w - 70, size: 13 });
    if (!v.expanded) return;
    this.button('voice', 'voiceListen', 'panelSmall', x + 6, y + 30,
      `仅听 ${self.listenOnly ? '开' : '关'}`, { labelY: 8, size: 11 });
    this.button('voice', 'voiceSpeak', 'panelSmall', x + 70, y + 30,
      `发言 ${self.speaking ? '开' : '关'}`, { labelY: 8, size: 11 });
    const state = v.status === 'active'
      ? (self.canSpeak ? '发言中' : (self.listenOnly ? '仅听' : '静音'))
      : (v.status === 'waiting' ? '等待空位' : '未连接');
    this.label(state, x + 134, y + 38, { maxWidth: w - 140, size: 12, color: '#c8c8c8' });
    const members = (v.members || []).slice(0, shown);
    members.forEach((p, i) => {
      const mark = !p.active ? '排' : (p.canSpeak ? '说' : (p.listenOnly ? '听' : '静'));
      const name = String(p.name || `P${p.slot}`).slice(0, 11);
      this.label(`${p.slot} ${name} ${mark}`, x + 8, y + 78 + i * 16,
        { maxWidth: w - 16, size: 12, color: p.active ? '#d8e8ff' : '#808890' });
    });
    if (v.notice) this.label(String(v.notice).slice(0, 24), x + 6, y + 62,
      { maxWidth: w - 12, size: 11, color: '#ff9c8c' });
  }

  drawChat(world) {
    const c = this.chat;
    if (!c.visible) return;
    const w = 320, h = c.minimized ? 28 : 150;
    const x = clamp(c.x, 0, this.W - w), y = clamp(c.y, 0, this.H - h);
    this.rect(x, y, w, h, 'rgba(10,18,30,0.88)');
    this.zone('chat', x, y, w, h);
    this.button('chat', 'chatToggle', 'panelSmall', x + w - 61, y + 2, c.minimized ? '+' : '-',
      { labelY: 8, size: 12 });
    const status = `${c.channel} (${c.players})${c.unread ? ' *' + c.unread : ''}${c.typing ? ' typing...' : ''}`;
    this.label(status, x + 6, y + 4, { maxWidth: w - 70, size: 13 });
    if (!c.minimized) {
      const recent = c.lines.slice(-3);
      recent.forEach((line, i) => this.label(String(line), x + 6, y + 30 + i * 20, { maxWidth: w - 12, size: 13 }));
      this.rect(x + 6, y + h - 34, w - 90, 26, '#0b1220');
      this.label(c.input || 'Tap to chat...', x + 10, y + h - 30, { maxWidth: w - 96, size: 13 });
      this.button('chat', 'chatSend', 'panelSmall', x + w - 80, y + h - 36, 'Send', { labelY: 8, size: 12 });
      if (c.feedback) this.label(c.feedback, x + 6, y + h - 56, { maxWidth: w - 12, size: 12, color: '#ff8080' });
    }
  }

  // ---- hit testing / action dispatch ----
  hit(sx, sy) {
    const x = sx / this.scale, y = sy / this.scale;
    for (let i = this.widgets.length - 1; i >= 0; i--) {
      const w = this.widgets[i];
      if (!w.enabled) continue;
      if (x >= w.x && x < w.x + w.w && y >= w.y && y < w.y + w.h) return w;
    }
    return null;
  }

  // ChatHud input field (openChatInput uses wx.showKeyboard).
  hitChatInput(sx, sy) {
    const c = this.chat;
    if (!c.visible || c.minimized) return false;
    const w = 320, h = 150;
    const x = clamp(c.x, 0, this.W - w), y = clamp(c.y, 0, this.H - h);
    const lx = sx / this.scale, ly = sy / this.scale;
    return lx >= x + 6 && lx < x + w - 90 && ly >= y + h - 34 && ly < y + h - 8;
  }

  isPointOnHud(sx, sy) {
    const x = sx / this.scale, y = sy / this.scale;
    for (const z of this.zones) {
      if (x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h) return true;
    }
    return false;
  }

  // Translate a widget click to a semantic action for Game.handleHudAction().
  action(widget, world) {
    if (!widget) return null;
    const { comp, data } = widget;
    if (comp === 'timeBar') return { type: 'menu' };
    if (comp === 'minimap') {
      if (data === 100) return { type: 'minimapCollapse' };
      if (data === 200) return { type: 'minimapExpand' };
      if (data === 101) return { type: 'zoom', level: 1 };
      if (data === 102) return { type: 'zoom', level: 0.5 };
    }
    if (comp === 'groupBar') {
      if (data === GROUP_TOGGLE) return { type: 'groupToggle' };
      return { type: 'groupSelect', index: data };
    }
    if (comp === 'boxMode') return { type: 'boxModeToggle' };
    if (comp === 'tutorial') return { type: 'tutorialNext' };
    if (comp === 'chat') return { type: data };
    if (comp === 'voice') return { type: data };
    if (comp === 'menu' || comp === 'confirm' || comp === 'score' || comp === 'briefing') {
      return { type: String(data) };
    }
    if (comp === 'panel') {
      if (data === ACTION.CLOSE_PANEL) return { type: 'closePanel' };
      if (data === ACTION.SPLIT) return { type: 'ungroup' };
      if (data === ACTION.MOVE) return { type: 'deploy' };
      if (data === ACTION.AUTO) return { type: 'auto' };
      if (data === ACTION.RALLY) return { type: 'rally' };
      if (this.panel === 'building') {
        const u = this._panelUnit;
        if (data > 0) {
          const tid = u ? UNIT_TYPES[u.typeId].producedBy[data - 1] : undefined;
          return tid === undefined ? null : { type: 'build', typeId: tid, baseId: u.id };
        }
        const sub = u ? u.subUnits[-data - 1] : null;
        return { type: 'slot', baseId: u ? u.id : null, unitId: sub === undefined ? null : sub };
      }
      if (this.panel === 'squad') return { type: 'squadOrder', code: data };
      if (data < 0) {
        const u = this._panelUnit;
        const sub = u ? u.subUnits[-data - 1] : null;
        return { type: 'slot', baseId: u ? u.id : null, unitId: sub === undefined ? null : sub };
      }
      return { type: 'unitOrder', code: data };
    }
    return null;
  }
}

module.exports = { Hud, ACTION, GROUP_TOGGLE, COMMAND_LABELS, SQUAD_LABELS };
