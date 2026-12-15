// Original menu screens ported to Canvas 2D. All layout values come from
// MainMenuScreen.java, MultiplayerLobbyScreen.java, CampaignScreen.java and
// BaseMenuScreen.java; coordinates remain bottom-left until drawing.
const { UIButton, LoadingBackdrop } = require('./ui.js');
const { friendlyAuthError } = require('./auth.js');
const { barLayout } = require('./loading.js');
const { COLORS, FRAMES, LOBBY, DIALOG_INSETS, LAYOUT, HUD_STYLES } = require('./ui-config.js');
const msg = require('./i18n.js');
const {
  MISSIONS, CAMPAIGN_STORY, CAMPAIGN_COMPLETE_TEXT, DIFFICULTIES,
  SKIRMISH_MAPS, CAMPAIGN_MAPS, ALL_MAPS,
} = require('./content.js');
const { MAPS } = require('./maps.js');
const { parseWorld } = require('./parser.js');
const {
  RANDOM_MAP_SIZES, RANDOM_SCENARIOS, RANDOM_NATIONS, createRandomMap,
} = require('./world.js');

function tr(key, fallback) {
  return msg[key] || fallback || key;
}

// The render quality levels of the options screen (see js/display.js).
const QUALITY_LABELS = { auto: '自动', high: '高清', balanced: '均衡', smooth: '流畅' };

function format(key, arg, fallback) {
  return tr(key, fallback).replace(/\{0\}/g, String(arg));
}

// The setup labels are Java MessageFormat strings ("选择国家:{0}"), some of
// which end in a properties-file line continuation. Turn them into the exact
// "label: value" line the retail ListBox draws.
function setupLine(key, value, fallback) {
  const t = String(msg[key] || fallback || key).replace(/\\+$/, '');
  return t.indexOf('{0}') >= 0 ? t.replace(/\{0\}/g, String(value)) : `${t}: ${value}`;
}

// Setup rows keep label and value on one line. Long scenario names must be
// cut to the available width instead of wrapping into a second line.
function measureSetupText(ui, value, options) {
  if (ui.font && typeof ui.font.measure === 'function') {
    return ui.font.measure(String(value == null ? '' : value), ui.font.scaleFor(options));
  }
  return String(value == null ? '' : value).length * 14;
}

function fitSetupLine(ui, value, maxWidth, options) {
  const text = String(value == null ? '' : value);
  if (!ui.font || !ui.font.glyphs.size) {
    return text.slice(0, Math.max(0, Math.floor(maxWidth / 14)));
  }
  const count = ui.font.fitCount(text, 0, maxWidth, ui.font.scaleFor(options));
  return text.slice(0, count);
}

// MultiplayerGameMode.createRoom(): the setup panel confirms the options, then
// the REST create runs asynchronously. Status + toast keep the result visible
// on a narrow phone; the game screen is entered only after a real room exists.
function hostRoom(game, spec, screen) {
  if (!game || !game.ensureMultiplayer) return Promise.resolve(false);
  const session = game.ensureMultiplayer();
  if (!session) return Promise.resolve(false);
  if (screen) screen.hosting = true;
  const status = (text, isError) => {
    if (screen && screen.setStatus) screen.setStatus(text, isError);
    if (game.ui && game.ui.showToast) game.ui.showToast(text, Date.now());
  };
  status(tr('CreatingRoom', '正在创建房间...'));
  return Promise.resolve(session.host(spec)).then((ok) => {
    if (screen) screen.hosting = false;
    if (!ok) return false;
    status(tr('RoomCreated', '房间已创建，正在进入...'));
    if (game.setState && (game.state === 'hostSetup' || game.state === 'lobby')) game.setState('playing');
    return true;
  }).catch((e) => {
    if (screen) screen.hosting = false;
    status(String(e && e.message || e || tr('CreateRoomFailed', '创建房间失败')), true);
    return false;
  });
}

// UI text coordinates are bottom-left baselines, while panels are positioned
// by their bottom edge. A wrapped text block drawn at `top - blockHeight`
// therefore lands one block too low. This returns the first-line baseline for
// a block whose first line starts just below `top`; later lines extend further
// downward because decreasing bottom-left y moves text down the canvas.
function topAlignedTextY(ui, top) {
  const cap = ui.font ? ui.font.capHeight : 17;
  return top - cap - 8;
}

// Centre one bitmap-font line inside a bottom-left row. UI.text() subtracts
// capHeight from the baseline and BMFont then adds ascent and the glyph's
// yOffset, so a fixed +17 baseline drifts whenever the row height or text scale
// changes. Derive it from the actual font metrics instead.
function rowBaseline(ui, y, h, scale) {
  const s = scale || 1;
  if (!ui || !ui.font) return y + h / 2 - 7;
  const g = ui.font.glyph('中') || ui.font.glyph('M');
  const glyphH = g ? g.height : 20;
  const yOffset = g && g.yoffset ? g.yoffset : 0;
  return y + h / 2 - ui.font.capHeight * s + ui.font.ascent * s
    + (yOffset + glyphH / 2) * s;
}

// The official .world headers carry English scenario names. Both the
// skirmish list and the room-host map stepper show the Chinese briefing name.
const MAP_NAMES_ZH = {
  campaign001: '阿巴丹（伊朗）',
  campaign002: '阿巴丹（伊朗）',
  campaign003: '被炸毁的桥梁',
  campaign004: '核浓缩设施',
  campaign005: '祖拜尔（伊拉克）',
  campaign006: '阿巴斯港（伊朗）',
  campaign007: '小镇伏击',
  campaign008: '油田',
  campaign009: '设拉子（伊朗）',
  campaign010: '设拉子（伊朗）',
  campaign011: '巴士拉（伊拉克）',
  campaign012: '波斯湾',
  campaign013: '巴格达（伊拉克）',
  campaign014: '炼油厂',
  campaign015: '吉达（沙特阿拉伯）',
  campaign016: '麦加（沙特阿拉伯）',
  campaign017: '麦地那（沙特阿拉伯）',
  campaign018: '库姆核浓缩设施（伊朗）',
  campaign019: '吉达（沙特阿拉伯）',
  campaign020: '法拉（阿富汗）',
  campaign021: '伊朗油田',
  campaign022: '伊朗近海油田',
  campaign023: '开罗（埃及）',
  campaign024: '利雅得（沙特阿拉伯）',
  campaign025: '喀布尔（阿富汗）',
  campaign026: '喀布尔（阿富汗）',
  campaign027: '克尔曼沙阿（伊朗）',
  campaign028: '巴格达（伊拉克）',
  campaign029: '德黑兰（伊朗）',
  campaign030: '德黑兰（伊朗）',
  campaign031: '德黑兰（伊朗）',
  skirmish001: `地图01：${tr('Supremacy', '权力之争')}（2队）`,
  skirmish002: `地图02：${'夺旗战'}（2队）`,
  skirmish003: `地图03：${tr('Supremacy', '权力之争')}（4队）`,
  skirmish004: `地图04：${'夺旗战'}（4队）`,
  testing001: '测试场景',
  tutorial001: '教学关',
};

function localizedMapName(name) {
  const raw = parseWorld(MAPS[name]).name || name;
  const known = MAP_NAMES_ZH[name];
  if (known) {
    const mission = /^campaign(\d{3})$/.exec(name);
    return mission ? `${known} · 第${Number(mission[1])}关` : known;
  }
  // Future/custom maps keep the old fallback until a Chinese name is added.
  let text = raw.replace('Map-', '');
  text = text.replace('Supremacy', tr('Supremacy', '权力之争'));
  text = text.replace('Flag Battle', '夺旗战');
  return text;
}
const SKIRMISH_MAP_OPTIONS = [
  ...SKIRMISH_MAPS.map(name => ({ kind: 'file', name, label: localizedMapName(name) })),
  ...RANDOM_SCENARIOS.flatMap((scenario) => RANDOM_MAP_SIZES.map((size) => {
    const kind = scenario === 'flag' ? '夺旗战'
      : scenario === 'defense' ? tr('Survival', '防守') : tr('Supremacy', '权力之争');
    return { kind: 'random', scenario, size, label: `随机 ${kind} ${size}x${size}` };
  })),
  ...CAMPAIGN_MAPS.map(name => ({ kind: 'file', name, label: localizedMapName(name) })),
];

function menuMetrics(w, h) {
  const i4 = w < 800 ? 0 : Math.floor((w - 800) / 16);
  const leftX = 18 + i4;
  const leftY = h - LAYOUT.leftMenuH - 18 - i4;
  const contentX = leftX + LAYOUT.leftMenuW + 18 + i4;
  const contentW = w - contentX - (18 + i4);
  return { i4, leftX, leftY, contentX, contentW, contentY: 0, contentH: h };
}

// BaseMenuScreen: every screen's back frame and button share one bottom-right
// anchor, so the control never moves when navigating between menus. UIButton.y
// is measured from the bottom edge.
function backFrame(w) {
  const frame = FRAMES.backPanel;
  const margin = 18;
  const width = Number.isFinite(w) ? w : 1280;
  return { x: width - frame.w - margin, y: margin, w: frame.w, h: frame.h };
}

function makeBackButton(w, label, anchor) {
  const panel = backFrame(w);
  if (anchor === 'left') panel.x = 18;
  const button = new UIButton(
    panel.x + (panel.w - FRAMES.backButton.w) / 2,
    panel.y + (panel.h - FRAMES.backButton.h) / 2,
    FRAMES.backButton, label, { kind: 'back' });
  return { panel, button };
}

function drawBack(ui, screen) {
  if (!screen.backPanel || !screen.back) return;
  ui.drawRegion(ui.gui, FRAMES.backPanel, screen.backPanel.x, screen.backPanel.y,
    screen.backPanel.w, screen.backPanel.h);
  ui.drawButton(screen.back);
}

function scrollRect(m, h, topOffset) {
  const i7 = m.contentW < 800 ? 20 : 20 + Math.floor((m.contentW - 800) / 4);
  const panel = {
    x: m.contentX + i7,
    y: i7 / 2 + 10 + topOffset,
    w: m.contentW - i7 - i7,
    h: h - topOffset - 20 - i7,
  };
  const inner = {
    x: panel.x + DIALOG_INSETS[0],
    y: panel.y + DIALOG_INSETS[1],
    w: panel.w - DIALOG_INSETS[0] - DIALOG_INSETS[2],
    h: panel.h - DIALOG_INSETS[1] - DIALOG_INSETS[3],
  };
  return { i7, panel, inner };
}

// Buttons inside a scroll viewport must stop reacting to taps once they have
// been scrolled out of the container, even if their logical y still overlaps
// another widget (e.g. the score panels above the mission list).
function viewportButtons(buttons, inner, scrollKinds) {
  if (!inner) return buttons;
  const bottom = inner.y;
  const top = inner.y + inner.h;
  return buttons.filter((b) => !scrollKinds[b.data.kind]
    || (b.y + b.h > bottom && b.y < top));
}

class ScreenBase {
  constructor(ui, background, game) {
    this.ui = ui;
    this.background = background;
    this.game = game || null;
    this.buttons = [];
    this.dragStartY = null;
    this.dragMoved = false;
    this.suppressClick = false;
  }

  layout() {}

  drawBackground(deltaMs) {
    if (this.background) this.background.draw(this.ui, deltaMs);
  }

  allButtons() { return this.buttons; }

  pointerDown(x, y) {
    for (const b of this.allButtons()) {
      if (b.down(x, y, this.ui)) return true;
    }
    return false;
  }

  pointerMove(x, y) {
    let over = false;
    for (const b of this.allButtons()) if (b.move(x, y, this.ui)) over = true;
    return over;
  }

  pointerUp(x, y) {
    let clicked = null;
    for (const b of this.allButtons()) {
      if (b.up(x, y, this.ui) && !clicked) clicked = b;
    }
    if (this.suppressClick) {
      this.suppressClick = false;
      return null;
    }
    // MenuActionListener/MenuDialogListener: every menu button click makes a
    // sound, including actions that only change local UI state (e.g. hosting
    // a room returns no state change at all).
    if (clicked && this.game && this.game.audio) this.game.audio.playClick();
    return clicked ? this.onButton(clicked) : null;
  }

  onButton() { return null; }

  resetButtons() { for (const b of this.allButtons()) b.reset(); }

  toast(text) { if (this.ui && this.ui.showToast) this.ui.showToast(text, Date.now()); }
}

// Boot stage: Game.drawScreen paints the loading artwork over this screen.
// It deliberately draws no menu, so the progress bar is never on screen
// together with a login panel or a menu layer.
class LoadingStageScreen extends ScreenBase {
  draw(deltaMs) { this.drawBackground(deltaMs); }
}

class SplashScreen extends ScreenBase {
  constructor(ui, background, game) { super(ui, background, game); }

  layout(w, h) {
    const style = FRAMES.menuButton;
    const bw = style.w, bh = style.h;
    const x = (w - bw) / 2;
    const y = Math.max(70, Math.round(h * 0.16));
    this.logo = { x: (w - 280) / 2, y: Math.round(h * 0.52) - 140, w: 280, h: 280 };
    this.buttons = [new UIButton(x, y, style, tr('Start', '开始'), { kind: 'start' })];
  }

  draw(deltaMs) {
    const ui = this.ui;
    const bg = ui.images['launcher_bg.png'];
    if (bg && bg.width) {
      const scale = Math.max(ui.w / bg.width, ui.h / bg.height);
      const dw = bg.width * scale, dh = bg.height * scale;
      ui.ctx.drawImage(bg, (ui.w - dw) / 2, (ui.h - dh) / 2, dw, dh);
    }
    const logo = ui.images['logo_application.png'];
    if (logo && logo.width) {
      const src = { x: 0, y: 0, w: logo.width, h: logo.height };
      ui.drawRegion(logo, src, this.logo.x, this.logo.y, this.logo.w, this.logo.h);
    } else {
      // The logo lives in the "ui" subpackage, so a device that cannot read
      // subpackage images lands here. Name the failing assets instead of
      // showing a bare title that looks like a finished screen.
      ui.text('DESERT STORMFRONT', ui.w / 2 - 170, ui.h * 0.62, {
        color: COLORS.white, fx: 'title', scale: 1.2,
      });
      const errors = this.game && this.game.loadErrors ? this.game.loadErrors() : [];
      if (errors.length) {
        ui.text('贴图加载失败：' + errors.slice(0, 3).join('；'),
          ui.w / 2 - 170, ui.h * 0.62 - 28, { color: COLORS.caption });
      }
    }
    for (const b of this.buttons) ui.drawButton(b);
  }

  onButton(button) {
    if (button.data.kind === 'start') return 'menu';
    return null;
  }
}

// The redesigned lobby: one baked battlefield backdrop, a top command bar,
// four icon cards (the game menu list) and the bottom plate row. All artwork
// comes from the 游戏大厅 design assets; the layout is mapped from the
// 1080x608 reference space onto whatever logical viewport the device has.
class MainMenuScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.focus = 0;
    this.focusables = [];
    this.gradient = null;
    this.gradientH = 0;
  }

  // Uniform scale keeps every sprite at its design aspect ratio. Horizontal
  // anchors (left/center/right) let the bar breathe on wider desktops, while
  // the whole design is vertically centred on a tall/portrait viewport.
  metrics(w, h) {
    const s = Math.min(w / LOBBY.designW, h / LOBBY.designH);
    const offsetY = Math.max(0, (h - LOBBY.designH * s) / 2);
    return {
      s, w, h,
      xLeft: (v) => v * s,
      xRight: (v) => w - (LOBBY.designW - v) * s,
      xCenter: (v) => w / 2 + (v - LOBBY.designW / 2) * s,
      y: (v) => offsetY + v * s,
    };
  }

  anchored(rect, anchor) {
    const m = this.m;
    const x = anchor === 'right' ? m.xRight(rect.x)
      : anchor === 'center' ? m.xCenter(rect.x) : m.xLeft(rect.x);
    return { x, y: m.y(rect.y), w: rect.w * m.s, h: rect.h * m.s };
  }

  // UIButton uses bottom-left logical y; the design space is top-left.
  makeButton(rect, data, label) {
    const b = new UIButton(rect.x, this.ui.h - (rect.y + rect.h), { w: rect.w, h: rect.h }, label, data);
    b.w = rect.w;
    b.h = rect.h;
    return b;
  }

  layout(w, h) {
    const m = this.metrics(w, h);
    this.m = m;
    this.gradient = null;
    this.gradientH = 0;
    const C = LOBBY.chrome;
    this.topBar = { h: m.y(C.topBar.h) };
    this.logo = this.anchored(C.logo, 'left');
    this.stats = this.anchored(C.stats, 'center');
    this.player = this.anchored(C.player, 'right');
    this.avatar = this.anchored(C.avatar, 'right');
    this.footer = this.anchored(C.footer, 'center');
    this.sideLeft = this.anchored(C.sideLeft, 'left');
    this.sideLeft.y = m.y(C.sideLeft.y);
    this.sideRight = this.anchored(C.sideRight, 'right');
    this.footer.y = m.y(C.footer.y);

    // Four cards spread over a single row. On an ultra-wide desktop the row
    // stays centred with the reference gaps instead of stretching apart; on a
    // narrow viewport the cards shrink together, keeping their aspect ratio.
    const widths = LOBBY.cards.map(c => c.w * m.s);
    const sum = widths.reduce((a, b) => a + b, 0);
    const minGap = 2 * m.s;
    const available = w - 2 * (80 * m.s);
    let gap = Math.min(Math.max((available - sum) / 3, minGap), 12 * m.s);
    let factor = 1;
    if (sum + 3 * gap > available) {
      factor = (available - 3 * minGap) / sum;
      gap = minGap;
    }
    const rowW = sum * factor + 3 * gap;
    const rowX = (w - rowW) / 2;
    const cardBottom = m.y(LOBBY.cards[0].y + LOBBY.cards[0].h);
    this.cardRects = [];
    let x = rowX;
    LOBBY.cards.forEach((c, i) => {
      const cw = widths[i] * factor;
      const ch = cw * (c.h / c.w);
      this.cardRects.push({ x, y: cardBottom - ch, w: cw, h: ch });
      x += cw + gap;
    });

    this.buttons = [];
    this.focusables = [];
    LOBBY.items.forEach((item, i) => {
      const rect = this.cardRects[i];
      const b = this.makeButton(rect, { kind: 'menu', index: item.index, route: item.route }, item.label);
      this.buttons.push(b);
      this.focusables.push({ rect, button: b, label: item.label, glow: true });
    });
    // The two empty bottom plates and the commander card are quiet secondary
    // entries: their labels only appear on hover/keyboard focus, so the
    // reference composition stays intact at rest.
    const extras = [
      { rect: this.sideLeft, data: { kind: 'menu', index: 0 }, label: '游戏教程' },
      { rect: this.sideRight, data: { kind: 'manual' }, label: '游戏手册' },
      { rect: this.player, data: { kind: 'exit' }, label: '退出' },
    ];
    for (const e of extras) {
      const b = this.makeButton(e.rect, e.data, e.label);
      this.buttons.push(b);
      this.focusables.push({ rect: e.rect, button: b, label: e.label, glow: true });
    }
    // The logo keeps the manual reachable on a touch device; the credits page
    // is exposed by the accessible navigation in the H5 host.
    this.buttons.push(this.makeButton(this.logo, { kind: 'manual' }, '战地统帅'));
    this.buttons.push(this.makeButton(this.stats, { kind: 'credits' }, '战区信息'));
    this.focus = Math.min(this.focus, this.focusables.length - 1);
  }

  drawArt(name, src, rect, expand) {
    const ui = this.ui;
    const img = ui.images[name];
    if (!img || !img.width) return false;
    const pad = expand ? this.m.s * 8 : 0;
    if (src) {
      ui.ctx.drawImage(img, src.x, src.y, src.w, src.h,
        rect.x - pad, rect.y - pad, rect.w + 2 * pad, rect.h + 2 * pad);
    } else {
      ui.ctx.drawImage(img, rect.x - pad, rect.y - pad, rect.w + 2 * pad, rect.h + 2 * pad);
    }
    return true;
  }

  // rowBaseline() centres a bitmap-font line in a bottom-left row; the design
  // space is top-left, so its bottom edge is ui.h - (top + height).
  textRow(value, x, top, w, h, scale, color, align) {
    const ui = this.ui;
    const bottom = ui.h - (top + h);
    const s = Math.max(0.4, Math.min(1.4, scale));
    ui.text(value, x, rowBaseline(ui, bottom, h, s), {
      maxWidth: w, align: align || 'left', color: color || COLORS.white, scale: s,
    });
  }

  drawTopBar() {
    const ui = this.ui, ctx = ui.ctx;
    const H = this.topBar.h;
    if (!this.gradient || this.gradientH !== H) {
      this.gradient = ctx.createLinearGradient(0, 0, 0, H);
      this.gradient.addColorStop(0, 'rgba(8,12,18,0.88)');
      this.gradient.addColorStop(0.8, 'rgba(8,12,18,0.60)');
      this.gradient.addColorStop(1, 'rgba(8,12,18,0.16)');
      this.gradientH = H;
    }
    ctx.fillStyle = this.gradient;
    ctx.fillRect(0, 0, ui.w, H);
    ctx.fillStyle = 'rgba(214,175,97,0.5)';
    ctx.fillRect(0, H - Math.max(1, this.m.s), ui.w, Math.max(1, this.m.s));

    // The slender parallelogram behind the version text of the logo asset.
    const s = this.m.s;
    const bx = this.m.xLeft(240), by = this.m.y(12), bw = 70 * s, bh = 28 * s;
    ctx.fillStyle = 'rgba(20,24,30,0.55)';
    ctx.beginPath();
    ctx.moveTo(bx + 8 * s, by);
    ctx.lineTo(bx + bw, by);
    ctx.lineTo(bx + bw - 8 * s, by + bh);
    ctx.lineTo(bx, by + bh);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(200,190,170,0.35)';
    ctx.lineWidth = Math.max(1, s);
    ctx.stroke();
  }

  commanderInfo() {
    const g = this.game;
    const auth = g && g.auth && g.auth.session;
    const name = (auth && (auth.playerName || auth.username)) || '指挥官_001';
    const campaign = g && g.campaign;
    const score = campaign && campaign.getHighScore ? campaign.getHighScore() : 0;
    const career = campaign && campaign.getCareerStats ? campaign.getCareerStats() : {};
    const level = 1 + Math.floor((score + (career.basesCaptured || 0) * 120) / 400);
    return { name: String(name).slice(0, 12), level, score };
  }

  drawStats() {
    const s = this.m.s;
    this.drawArt(LOBBY.art, LOBBY.atlas.stats, this.stats);
    const info = this.commanderInfo();
    const scale = 0.62 * s;
    const y = this.stats.y + this.stats.h * 0.56;
    const h = this.stats.h * 0.36;
    this.textRow('Lv.' + info.level, this.stats.x + this.stats.w * 0.42, y,
      this.stats.w * 0.19, h, scale, '#e8c987');
    this.textRow(info.score.toLocaleString('en-US'), this.stats.x + this.stats.w * 0.74, y,
      this.stats.w * 0.24, h, scale, '#e8c987');
  }

  drawPlayer() {
    const s = this.m.s, ctx = this.ui.ctx;
    this.drawArt(LOBBY.art, LOBBY.atlas.panel, this.player);
    this.drawArt(LOBBY.art, LOBBY.atlas.avatar, this.avatar);
    const info = this.commanderInfo();
    this.textRow(info.name, this.player.x + 9 * s, this.player.y + 6 * s,
      this.player.w - 58 * s, this.player.h * 0.42, 0.62 * s, '#f2ede2');
    ctx.fillStyle = '#57d977';
    ctx.beginPath();
    ctx.arc(this.player.x + 12 * s, this.player.y + this.player.h * 0.75, 3.2 * s, 0, Math.PI * 2);
    ctx.fill();
    this.textRow('在线', this.player.x + 20 * s, this.player.y + this.player.h * 0.6,
      this.player.w * 0.36, this.player.h * 0.32, 0.5 * s, '#8be28b');
  }

  drawCard(i, rect) {
    const item = LOBBY.items[i];
    if (!this.drawArt(LOBBY.art, LOBBY.atlas[item.slot], rect)) {
      // Subpackage artwork missing: keep the menu usable and labelled.
      const ctx = this.ui.ctx;
      ctx.fillStyle = 'rgba(18,22,28,0.9)';
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      this.textRow(item.label, rect.x + rect.w * 0.3, rect.y + rect.h * 0.25,
        rect.w * 0.65, rect.h * 0.5, 0.9 * this.m.s, COLORS.white, 'center');
    }
  }

  drawFocus() {
    const f = this.focusables[this.focus];
    if (!f) return;
    const rect = f.rect;
    if (!this.drawArt(LOBBY.glow, null, rect, true)) return;
    // Hover/focus reveals the label of the otherwise empty secondary plates.
    if (this.focus < LOBBY.items.length) return;
    const b = f.button;
    if (b.state === 0 && !this.keyboardFocus) return;
    this.textRow(f.label, rect.x, rect.y + rect.h * 0.3, rect.w, rect.h * 0.4,
      0.8 * this.m.s, '#e8c987', 'center');
  }

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    this.drawTopBar();
    this.drawArt(LOBBY.art, LOBBY.atlas.logo, this.logo);
    this.drawStats();
    this.drawPlayer();
    this.drawArt(LOBBY.art, LOBBY.atlas.panel, this.sideLeft);
    this.drawArt(LOBBY.art, LOBBY.atlas.panel, this.sideRight);
    this.drawArt(LOBBY.art, LOBBY.atlas.footer, this.footer);
    this.cardRects.forEach((rect, i) => this.drawCard(i, rect));
    this.drawFocus();
  }

  pointerMove(x, y) {
    const over = super.pointerMove(x, y);
    const hit = this.focusables.findIndex(f => f.button.contains(x, y, this.ui));
    if (hit >= 0) { this.focus = hit; this.keyboardFocus = false; }
    return over;
  }

  // Keyboard / screen-reader navigation: arrows move the blue focus frame,
  // Enter activates the same state transition a tap would.
  keyDown(key) {
    const n = this.focusables.length;
    if (!n) return null;
    if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'Tab') {
      this.focus = (this.focus + 1) % n;
      this.keyboardFocus = true;
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      this.focus = (this.focus - 1 + n) % n;
      this.keyboardFocus = true;
    } else if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      this.keyboardFocus = true;
      return this.onButton(this.focusables[this.focus].button);
    } else if (key === 'Escape') {
      return 'splash';
    }
    return null;
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'menu' && d.index === 0) return 'tutorial';
    if (d.kind === 'menu' && d.index === 1) return 'campaign';
    if (d.kind === 'menu' && d.index === 2) return 'skirmish';
    if (d.kind === 'menu' && d.index === 3) return 'lobby';
    if (d.kind === 'menu' && d.index === 4) return 'options';
    if (d.kind === 'exit') return 'splash';
    if (d.kind === 'manual') return 'manual';
    if (d.kind === 'credits') return 'credits';
    return null;
  }
}

// HUD_STYLES.checkbox packs 8 frames: unchecked NORMAL/HOVER/PRESSED/DISABLED
// followed by the same four checked frames. UIButton states are 0..3, so pick
// the half that matches the current value.
function checkboxStyle(checked) {
  const c = HUD_STYLES.checkbox;
  return {
    fx: c.fx.slice(checked ? 4 : 0, checked ? 8 : 4),
    fy: [c.fy[0], c.fy[0], c.fy[0], c.fy[0]], w: c.w, h: c.h,
  };
}

// Stage between the boot progress bar and the two auth panels: the three
// entries take over the exact slot where the bar was, with no extra dialog.
// Choosing login/register opens that panel; only a successful submit advances.
class AccountMenuScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.buttons = [];
    this.bar = null;
  }

  layout(w, h) {
    const ui = this.ui;
    // barLayout uses canvas pixels (the space loading.draw receives), while
    // UI buttons live in logical pixels; scale once so both stay identical.
    const k = ui.w / (ui.canvasW || ui.w);
    const L = barLayout(ui.canvasW || w, ui.canvasH || h);
    const boxW = L.barW * k;
    const boxH = L.boxH * k;
    const boxX = L.boxX * k;
    const boxY = h - (L.boxTop + L.boxH) * k; // bottom-left
    this.bar = { x: boxX, y: boxY, w: boxW, h: boxH };
    this.inner = this.bar;
    this.panel = null;
    const gap = Math.max(6, boxW * 0.02);
    // drawButton samples button.w x button.h from the atlas: never exceed the
    // native 192x48 frame or the neighbouring art bleeds into the button.
    const bw = Math.min(FRAMES.menuButton.w, (boxW - 2 * gap) / 3);
    const bh = Math.min(FRAMES.menuButton.h, Math.max(20, boxH));
    const groupW = 3 * bw + 2 * gap;
    const startX = boxX + (boxW - groupW) / 2;
    const y = boxY + (boxH - bh) / 2;
    const scale = Math.min(1, bh / FRAMES.menuButton.h);
    const items = [
      [tr('Login', '登录'), 'login'],
      [tr('Register', '注册'), 'register'],
      [tr('PlayOffline', '离线进入'), 'offline'],
    ];
    this.buttons = items.map(([label, kind], i) => {
      const b = new UIButton(startX + i * (bw + gap), y, FRAMES.menuButton, label, { kind });
      b.w = bw;
      b.h = bh;
      b.textScale = scale;
      b.textOffsetY = rowBaseline(ui, b.y, b.h, scale) - b.y;
      b.textShadowOffsetY = b.textOffsetY - scale;
      return b;
    });
  }

  draw(deltaMs) {
    this.drawBackground(deltaMs);
    for (const b of this.buttons) this.ui.drawButton(b);
  }

  onButton(button) {
    const kind = button.data && button.data.kind;
    if (kind === 'login' || kind === 'register') return kind;
    if (kind === 'offline') {
      if (this.game && this.game.setSetting) this.game.setSetting('multiplayer_skip_login', true);
      return 'menu';
    }
    return null;
  }
}

// LoginScreen.java / LoginGate.java equivalent: an in-game auth panel that
// works on PC and phone alike (the official Windows launcher cannot exist in a
// mini game). AccountMenuScreen opens it in one fixed mode; offline entry lives
// there. Only a successful submit advances to the menu; registration logs in
// once more (register returns 201 without a token, exactly like the API).
class LoginScreen extends ScreenBase {
  // mode is fixed per screen instance: the account menu chooses which panel
  // to open, so a panel never switches its own mode mid-flow.
  constructor(ui, background, game, mode) {
    super(ui, background, game);
    this.fields = { username: '', password: '', confirm: '' };
    this.mode = mode === 'register' ? 'register' : 'login';
    this.status = '';
    this.busy = false;
    this.remember = true;
    // Cached so the per-frame hint never does a synchronous storage read.
    this.prefilled = false;
    this.fieldButtons = {};
  }

  layout(w, h) {
    const pw = Math.min(620, w - 40);
    const ph = Math.min(470, h - 40);
    const px = (w - pw) / 2, py = (h - ph) / 2;
    this.panel = { x: px, y: py, w: pw, h: ph };
    // dialogPanel is a ninePatch: DIALOG_INSETS pixels are wooden frame. Using
    // a round 40px margin put the title on the frame and pushed the last action
    // button past the right edge. Lay everything out inside the dark client.
    const margin = ph < 420 ? 8 : 12;
    const insetL = DIALOG_INSETS[0] + margin;
    const insetR = DIALOG_INSETS[2] + margin;
    const insetB = DIALOG_INSETS[1] + margin;
    const insetT = DIALOG_INSETS[3] + margin;
    this.inner = {
      x: px + insetL, y: py + insetB,
      w: pw - insetL - insetR, h: ph - insetB - insetT,
    };
    this.contentX = this.inner.x;
    this.contentW = this.inner.w;
    this.labelW = Math.min(120, this.contentW * 0.28);
    this.fieldX = this.contentX + this.labelW + 10;
    this.fieldW = this.contentW - this.labelW - 10;
    const style = FRAMES.menuButton;
    const make = (label, kind, buttonStyle) => new UIButton(this.contentX, py, buttonStyle || style, label, { kind });
    // Text fields are wide ninePatch rows, not stretched atlas buttons:
    // UI.drawButton samples a button.w x button.h region, so widening a
    // 192px button frame would bleed the neighbouring atlas art into the field.
    this.fieldButtons = {
      username: make('', 'field-username'),
      password: make('', 'field-password'),
      confirm: make('', 'field-confirm'),
    };
    this.submit = make(tr('Login', '登录'), 'submit');
    this.rememberButton = make('', 'remember', checkboxStyle(this.remember));
    const back = makeBackButton(w, tr('Back', '返回'));
    this.backPanel = back.panel;
    this.back = back.button;
    this.buttons = [this.back, this.fieldButtons.username, this.fieldButtons.password,
      this.fieldButtons.confirm, this.submit, this.rememberButton];
    this.syncFields();
  }

  hintText() {
    if (this.busy) return tr('SigningIn', '正在连接服务器...');
    if (this.status) return this.status;
    // Fullwidth punctuation has no glyph in font_default_zh.fnt; keep ASCII.
    if (this.mode === 'register') return tr('RegisterHint', '注册账号后即可登录, 游玩联机对战');
    // A returning player has both rows filled: say what to do, never claim the
    // account is already signed in (the lobby still needs a fresh login).
    return this.prefilled
      ? tr('LoginSavedHint', '已填入上次登录账号, 点击登录即可')
      : tr('LoginHint', '输入账号密码登录, 登录后进入游戏大厅');
  }

  // Game.setState('login'): restore "记住登录" credentials on re-entry so the
  // player only has to tap 登录. Values typed during this launch are kept.
  enter() {
    const session = this.game && this.game.auth ? this.game.auth.session : null;
    const saved = session && session.savedCredentials ? session.savedCredentials() : null;
    if (!saved || this.mode !== 'login') return;
    if (!this.fields.username) this.fields.username = saved.username;
    if (!this.fields.password) this.fields.password = saved.password;
    this.remember = true;
    this.prefilled = true;
    this.status = '';
    this.syncFields();
  }

  // Header text and the form share one measured header zone: a long connection
  // error wraps to two lines and must reserve its own space instead of being
  // painted over the first input row.
  headerLayout() {
    const ui = this.ui;
    const inner = this.inner || this.panel;
    const lineH = ui && ui.font ? ui.font.lineHeight : LAYOUT.fontLineHeight;
    const hintLines = ui && ui.font && ui.wrap
      ? Math.max(1, ui.wrap(this.hintText(), inner.w).length) : 1;
    return {
      titleY: topAlignedTextY(ui, inner.y + inner.h - 6),
      hintY: topAlignedTextY(ui, inner.y + inner.h - 6) - lineH - 12,
      hintLines, lineH,
      titleZone: 40 + hintLines * lineH + 12,
    };
  }

  // Stack the form bottom-up as one centred group so switching between login
  // (2 rows) and register (3 rows) never leaves a half-empty panel. Layout is
  // recomputed on mode changes as well as viewport changes.
  layoutForm() {
    if (!this.inner) return;
    const inner = this.inner;
    const rows = this.mode === 'register' ? 3 : 2;
    const items = rows + 2; // buttons, checkbox, then the field rows
    const { titleZone } = this.headerLayout();
    const avail = Math.max(120, inner.h - titleZone);
    const baseH = 44, baseGap = 14;
    const needed = items * baseH + (items - 1) * baseGap;
    const scale = Math.min(1, avail / needed);
    const bh = baseH * scale;
    const gap = Math.max(4, baseGap * scale);
    const formH = items * bh + (items - 1) * gap;
    const start = inner.y + Math.max(0, (avail - formH) / 2);
    this.formScale = scale;
    this.formTop = start + formH;
    const ui = this.ui;
    const centreLabel = (b) => {
      b.textScale = scale;
      b.textOffsetY = rowBaseline(ui, b.y, b.h, scale) - b.y;
      b.textShadowOffsetY = b.textOffsetY - scale;
    };

    // One submit button, centred in the client area: mode selection and
    // offline entry belong to the account menu, not to this panel.
    const bw = Math.min(192, this.contentW);
    this.submit.x = this.contentX + (this.contentW - bw) / 2;
    this.submit.y = start;
    this.submit.w = bw;
    this.submit.h = bh;
    centreLabel(this.submit);
    const cb = this.rememberButton;
    cb.x = this.fieldX;
    const cbSize = Math.min(HUD_STYLES.checkbox.h, bh);
    cb.y = start + bh + gap + (bh - cbSize) / 2;
    cb.w = cbSize;
    cb.h = cbSize;
    cb.textScale = 1;
    const keys = ['username', 'password', 'confirm'];
    for (let k = 0; k < keys.length; k++) {
      const b = this.fieldButtons[keys[k]];
      b.x = this.fieldX;
      b.w = this.fieldW;
      b.h = bh;
      // Index 0 is the top row, so it gets the highest bottom-left y.
      b.y = start + (items - 1 - k) * (bh + gap);
      centreLabel(b);
    }
  }

  allButtons() {
    return this.buttons.filter(b => !(b.data.kind === 'field-confirm' && this.mode !== 'register'));
  }

  syncFields() {
    const f = this.fields;
    // '*' is the only mask glyph present in font_default_zh.fnt (id=42);
    // '•' (U+2022) is missing and rendered as an empty box.
    const mask = (v, fallback) => v ? '*'.repeat(v.length) : fallback;
    this.fieldButtons.username.label = f.username || tr('Username', '用户名');
    this.fieldButtons.password.label = mask(f.password, tr('Password', '密码'));
    this.fieldButtons.confirm.label = mask(f.confirm, tr('ConfirmPassword', '确认密码'));
    this.submit.label = this.mode === 'register' ? tr('Register', '注册') : tr('Login', '登录');
    this.rememberButton.style = checkboxStyle(this.remember);
    this.layoutForm();
  }

  setStatus(text) { this.status = friendlyAuthError(text); }

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    const p = this.panel;
    if (!p) return;
    ui.ninePatch(FRAMES.dialogPanel, p.x, p.y, p.w, p.h);
    const inner = this.inner;
    const head = this.headerLayout();
    if (head.hintLines !== this._hintLines) {
      this._hintLines = head.hintLines;
      this.layoutForm();
    }
    ui.text(this.mode === 'register' ? tr('Register', '注册账号') : tr('AccountLogin', '账号登录'),
      inner.x, head.titleY, { color: COLORS.white, fx: 'title', maxWidth: inner.w });
    ui.text(this.hintText(), inner.x, head.hintY,
      { color: COLORS.caption, maxWidth: inner.w });
    const captions = { username: tr('Username', '用户名'), password: tr('Password', '密码'),
      confirm: tr('ConfirmPassword', '确认密码') };
    const scale = this.formScale || 1;
    for (const b of this.allButtons()) {
      const c = captions[b.data.kind.slice(6)];
      if (c) {
        const baseline = rowBaseline(ui, b.y, b.h, scale);
        ui.text(c, this.contentX, baseline,
          { color: COLORS.white, maxWidth: this.labelW, align: 'right', scale });
        // Field background is a ninePatch row that scales to any width.
        ui.ninePatch(FRAMES.rowPanel, b.x, b.y, b.w, b.h);
        ui.text(b.label, b.x + 12 * scale, baseline,
          { color: COLORS.white, maxWidth: b.w - 24 * scale, scale });
      } else ui.drawButton(b);
    }
    const cb = this.rememberButton;
    ui.text(tr('RememberLogin', '记住登录'), cb.x + cb.w + 12,
      rowBaseline(ui, cb.y, cb.h, 1), { color: COLORS.white });
    drawBack(ui, this);
  }

  editField(key) {
    if (!this.game || !this.game.openTextInput) return;
    const captions = { username: tr('Username', '用户名'), password: tr('Password', '密码'),
      confirm: tr('ConfirmPassword', '确认密码') };
    const secret = key === 'password' || key === 'confirm';
    this.game.openTextInput({
      prompt: captions[key], value: this.fields[key],
      // The WeChat keyboard has no password type: never echo a stored secret
      // into it, while ordinary fields keep their text for editing.
      defaultValue: secret ? '' : this.fields[key],
      maxLength: key === 'username' ? 32 : 64,
      onConfirm: (v) => { this.fields[key] = v; this.syncFields(); },
    });
  }

  fail(text) { this.busy = false; this.status = friendlyAuthError(text) || tr('LoginFailed', '操作失败'); }

  submitAsync() {
    const auth = this.game && this.game.auth;
    if (!auth || this.busy) return;
    const f = this.fields;
    if (!f.username || !f.password) { this.status = tr('EnterCredentials', '请输入用户名和密码'); return; }
    this.busy = true;
    this.status = tr('SigningIn', '正在连接服务器...');
    const done = (r) => {
      this.busy = false;
      if (r && r.ok) {
        this.status = '';
        if (this.game.setState) this.game.setState('menu');
      } else this.fail(r && r.error);
    };
    const login = () => auth.login(f.username, f.password, this.remember).then(done)
      .catch(e => this.fail(String(e && e.message || e)));
    if (this.mode === 'register') {
      auth.register({ username: f.username, password: f.password, confirmPassword: f.confirm })
        .then(r => { if (!r.ok) this.fail(r.error); else login(); })
        .catch(e => this.fail(String(e && e.message || e)));
    } else login();
  }

  onButton(button) {
    const d = button.data;
    // Back leaves the panel without advancing to the menu; only submit does.
    if (d.kind === 'back') return 'account';
    if (d.kind.slice(0, 6) === 'field-') { this.editField(d.kind.slice(6)); return null; }
    if (d.kind === 'remember') {
      this.remember = !this.remember;
      const session = this.game && this.game.auth ? this.game.auth.session : null;
      if (session) {
        session.rememberLogin = this.remember;
        if (!this.remember && session.clearCredentials) session.clearCredentials();
        this.prefilled = this.remember && !!(session.savedCredentials && session.savedCredentials());
      }
      this.syncFields();
      return null;
    }
    if (d.kind === 'submit') { this.submitAsync(); return null; }
    return null;
  }
}

// MultiplayerLobbyScreen rows: the directory label is an English wire string
// ("map, 2 Players, 2 Teams, 1/2 Players, 2 Games, Desktop"). Rebuild the
// visible text from its numbers in Chinese instead of printing it verbatim,
// so URLs, platform tags and any other English never reach the list.
const ROOM_STATE_ZH = { WAITING: '等待中', PAUSED: '已暂停', PLAYING: '对局中' };

function roomTitleZh(title) {
  const s = String(title || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bGame\s*:/gi, '房间')
    .replace(/[A-Za-z][A-Za-z0-9_.:/+#?=&%-]*/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\(\s*[\d\s.,:/+-]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\u4e00-\u9fff]/.test(s) ? s : tr('GameRoom', '游戏房间');
}

function roomDetailZh(label) {
  const raw = String(label || '').split('|').pop();
  const clean = raw.replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[A-Za-z][A-Za-z0-9_.:/+#?=&%-]*/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\(\s*[\d\s.,:/+-]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const map = clean.split(/[,，]/)[0].trim();
  const parts = [/[\u4e00-\u9fff]/.test(map) ? map : tr('Skirmish', '遭遇战')];
  const seated = /(\d+)\s*\/\s*(\d+)\s*Players/i.exec(raw);
  if (seated) parts.push(`${seated[1]}/${seated[2]} 名玩家`);
  else {
    const cap = /(\d+)\s*Players/i.exec(raw);
    if (cap) parts.push(`${cap[1]} 人房`);
  }
  const teams = /(\d+)\s*Teams/i.exec(raw);
  if (teams) parts.push(`${teams[1]} 支队伍`);
  const games = /(\d+)\s*Games/i.exec(raw);
  if (games) parts.push(`${games[1]} 局`);
  const platform = /\bDesktop\b/i.test(raw) ? '桌面端'
    : /\bAndroid\b/i.test(raw) ? '安卓'
    : /\biOS\b/i.test(raw) ? '苹果'
    : /\b(WeChat|Weixin|MiniGame)\b/i.test(raw) ? '微信小游戏'
    : /\bMobile\b/i.test(raw) ? '移动端' : '';
  if (platform) parts.push(platform);
  return parts.join(' · ');
}

// A hosted room must stay identifiable across backend upgrades. The local
// authority sends ownerId, but older online contracts used other keys; `host`
// is deliberately excluded because it is the transport host ("ws"), not the
// account that created the room.
function roomOwnerId(room) {
  if (!room || typeof room !== 'object') return '';
  const values = [room.ownerId, room.owner, room.creator, room.createdBy, room.ownerPlayerId, room.playerId];
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'object') {
      if (value.id !== undefined && value.id !== null && value.id !== '') return String(value.id);
      continue;
    }
    return String(value);
  }
  return '';
}

function sameRoomId(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a) === String(b) || Number(a) === Number(b);
}

// ---- Redesigned multiplayer room directory -------------------------------
// The room list shares ROOM_DESIGN/RoomButton with the room setup page. Rows,
// action tiles and the back control are self-drawn; no GUI atlas frames,
// nine-patches or UIButton styles from the original lobby are used.
class LobbyScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.rooms = [];
    this.status = '';
    this.statusError = false;
    this.roomInfo = null;
    this.roomState = null;
    this.ownedIds = new Set();
    this.visibleRows = 6;
    this.page = 0;
    this.m = null;
    this.buttons = [];
    if (ui && ui.w) this.layout(ui.w, ui.h);
  }

  enter() { this.layout(this.ui.w, this.ui.h); }

  setRooms(rooms) {
    this.rooms = rooms || [];
    const session = this.game && this.game.multiplayer;
    const playerId = session && session.auth && session.auth.session ? session.auth.session.playerId : '';
    const hosted = session && session.hostedRoomId;
    const ownedIds = new Set();
    this.rooms.forEach(r => {
      if (playerId && roomOwnerId(r) === String(playerId)) ownedIds.add(r.id);
      // A room we created can be full and drop out of the public directory's
      // owner field; the locally remembered id still marks it as ours.
      if (hosted !== null && hosted !== undefined && sameRoomId(r.id, hosted)) ownedIds.add(r.id);
    });
    this.ownedIds = ownedIds;
    this.page = Math.max(0, Math.min(this.maxPage(), this.page));
    if (this.m) this.buildButtons();
  }

  setStatus(text, isError) {
    this.status = String(text || '');
    this.statusError = !!isError;
  }

  setRoomDetail(room) { this.roomInfo = room; }
  setRoomState(state) {
    this.roomState = state;
    const seats = (state && state.seats) || [];
    for (const b of this.buttons || []) {
      if (!b.data || b.data.kind !== 'seat') continue;
      const slot = b.data.slot;
      const info = seats[slot];
      b.enabled = !!(state && slot < (state.slotCount || 0));
      if (!b.enabled) { b.label = '—'; b.variant = 'ghost'; continue; }
      const name = info && info.name ? info.name : '空位';
      b.label = `${slot}: ${name}`;
      b.variant = state.slot === slot ? 'primary' : (info && info.name ? 'row' : 'ghost');
    }
  }

  // Row 0 is always the host entry, mirroring the directory's first ListBox
  // row; later rows are the live rooms in the same order as setRooms().
  entries() {
    return [{ kind: 'host' }, ...this.rooms.map((room, i) => ({ kind: 'room', row: i + 1, room }))];
  }

  maxPage() { return Math.max(0, Math.ceil(this.entries().length / this.visibleRows) - 1); }

  layout(w, h) {
    const s = Math.max(0.4, Math.min((w - 48) / ROOM_DESIGN.w, (h - 40) / ROOM_DESIGN.h));
    const ox = (w - ROOM_DESIGN.w * s) / 2;
    const oy = (h - ROOM_DESIGN.h * s) / 2;
    this.m = { s, ox, oy, w, h, x: v => ox + v * s, y: v => oy + v * s };
    this.page = Math.max(0, Math.min(this.maxPage(), this.page));
    this.buildButtons();
  }

  buildButtons() {
    const m = this.m;
    if (!m) return;
    const buttons = [];
    const add = (rect, data, label, variant) => {
      const b = new RoomButton(m, rect, data, label, variant);
      buttons.push(b);
      return b;
    };
    this.back = add({ x: 28, y: 22, w: 118, h: 42 }, { kind: 'back' }, '返回菜单', 'ghost');
    const page = this.entries().slice(this.page * this.visibleRows, (this.page + 1) * this.visibleRows);
    page.forEach((entry, i) => {
      const b = add({ x: 48, y: 166 + i * 50, w: 610, h: 44 },
        { kind: entry.kind, row: entry.row || 0 }, '', 'row');
      b.room = entry.room || null;
    });
    add({ x: 52, y: 472, w: 32, h: 24 }, { kind: 'pagePrev' }, '<', 'small');
    add({ x: 622, y: 472, w: 32, h: 24 }, { kind: 'pageNext' }, '>', 'small');
    const actions = [
      { label: tr('QuickMatch', '快速加入'), kind: 'quick' },
      { label: tr('Refresh', '刷新'), kind: 'refresh' },
      { label: tr('Ready', '就绪'), kind: 'ready' },
      { label: tr('RoomSetup', '房间设置'), kind: 'hostName' },
      { label: tr('Kick', '踢人'), kind: 'kick' },
      { label: tr('CloseRoom', '关闭房间'), kind: 'close' },
    ];
    actions.forEach((a, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      add({ x: 718 + col * 158, y: 180 + row * 62, w: 148, h: 48 },
        { kind: a.kind }, a.label, 'action');
    });
    // Room seats are clickable: every player picks a slot and inherits the
    // nation/team/start position/unit owners baked into the host's snapshot.
    for (let i = 0; i < 8; i++) {
      const b = add({ x: 718 + (i % 4) * 79, y: 380 + Math.floor(i / 4) * 38, w: 73, h: 32 },
        { kind: 'seat', slot: i }, '—', 'ghost');
      b.enabled = false;
    }
    this.buttons = buttons;
    this.setRoomState(this.roomState);
  }

  // Paging replaces the scroll viewport: hit targets are plain top-left rects
  // and no atlas row can slide under the back control.
  allButtons() { return this.buttons; }

  pointerDown(x, y) { return ScreenBase.prototype.pointerDown.call(this, x, y); }
  pointerMove(x, y) { return ScreenBase.prototype.pointerMove.call(this, x, y); }
  pointerUp(x, y) { return ScreenBase.prototype.pointerUp.call(this, x, y); }

  shape(x, y, w, h, r, fill, stroke, lineWidth) {
    const ctx = this.ui.ctx, m = this.m;
    roomRoundPath(ctx, m.x(x), m.y(y), w * m.s, h * m.s, r * m.s);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) {
      ctx.lineWidth = (lineWidth || 1) * m.s;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  label(value, x, y, options) {
    const ui = this.ui, opts = options || {}, m = this.m;
    const scale = (opts.scale || 1) * m.s;
    const cap = ui.font ? ui.font.capHeight : 17;
    const baseline = ui.h - (m.y(y) + cap * scale);
    const pass = Object.assign({}, opts, { scale, maxWidth: (opts.maxWidth || 0) * m.s });
    ui.text(value, m.x(x), baseline, pass);
  }

  card(x, y, w, h, accent) {
    this.shape(x, y, w, h, 14, 'rgba(13,22,34,0.95)', 'rgba(120,165,205,0.34)');
    this.shape(x, y, 4, h, 2, accent, null);
  }

  section(index, title, x, y) {
    this.shape(x, y, 32, 26, 7, 'rgba(79,209,232,0.14)', 'rgba(79,209,232,0.46)');
    this.label(index, x, y + 5, { align: 'center', maxWidth: 32, scale: 0.78, color: '#4fd1e8' });
    this.label(title, x + 42, y + 2, { scale: 1.05, color: '#e8f2ff' });
  }

  occupancy(room) {
    const detail = String(room && room.label || '').split('|').pop();
    const m = /(\d+)\s*\/\s*(\d+)\s*Players/.exec(detail);
    return m ? `${m[1]}/${m[2]}` : '-';
  }

  drawRoomRow(b) {
    const r = b.rect, hover = b.state === 1 || b.state === 2;
    this.shape(r.x, r.y, r.w, r.h, 8,
      hover ? 'rgba(38,56,76,0.97)' : 'rgba(20,32,46,0.92)',
      hover ? 'rgba(79,209,232,0.72)' : 'rgba(120,165,205,0.26)');
    if (b.data.kind === 'host') {
      this.shape(r.x, r.y, 4, r.h, 2, '#f5b642', null);
      this.shape(r.x + 10, r.y + 8, 28, 28, 7, 'rgba(245,182,66,0.18)', 'rgba(245,182,66,0.5)');
      this.label('+', r.x + 10, r.y + 15, { align: 'center', maxWidth: 28, scale: 1.1, color: '#ffd68a' });
      this.label(tr('HostAGame', '创建一个游戏服务器'), r.x + 48, r.y + 6,
        { maxWidth: 320, scale: 0.92, color: '#e8f2ff' });
      this.label(tr('HostingNeedsLocalServer', '点击设置地图与对局选项'), r.x + 48, r.y + 25,
        { maxWidth: 400, scale: 0.76, color: '#8ea7bf' });
      return;
    }
    const room = b.room || this.rooms[b.data.row - 1];
    if (!room) return;
    const mine = this.ownedIds.has(room.id);
    this.shape(r.x, r.y, 4, r.h, 2, mine ? '#ffe000' : '#4fd1e8', null);
    this.shape(r.x + 10, r.y + 8, 28, 28, 7, 'rgba(79,209,232,0.12)', 'rgba(79,209,232,0.35)');
    this.label(String(b.data.row), r.x + 10, r.y + 15,
      { align: 'center', maxWidth: 28, scale: 0.78, color: '#4fd1e8' });
    const tags = `${mine ? ' [我的]' : ''}${room.locked ? ' [密码]' : ''}`;
    this.label(`${roomTitleZh(room.title)}${tags}`, r.x + 48, r.y + 6,
      { maxWidth: 330, scale: 0.9, color: mine ? '#ffe000' : '#e8f2ff' });
    const state = room.portOpen === false ? tr('ClosedGame', '不可接入') : tr('InternetGame', '网络游戏');
    this.label(`${state} · ${roomDetailZh(room.label)}`, r.x + 48, r.y + 25,
      { maxWidth: 390, scale: 0.74, color: '#8ea7bf' });
    this.label(this.occupancy(room), r.x + 440, r.y + 13,
      { maxWidth: 110, align: 'right', scale: 0.95, color: '#ffd68a' });
    this.label('>', r.x + 566, r.y + 13,
      { maxWidth: 30, align: 'center', scale: 1.05, color: '#4fd1e8' });
  }

  drawButton(b) {
    if (b.variant === 'row') { this.drawRoomRow(b); return; }
    const r = b.rect;
    const hover = b.state === 1 || b.state === 2;
    let fill = 'rgba(22,34,49,0.96)';
    let stroke = 'rgba(140,178,210,0.5)';
    let textColor = '#dce9f7';
    let scale = 0.92;
    if (b.variant === 'action') {
      fill = hover ? 'rgba(79,209,232,0.28)' : 'rgba(26,42,58,0.96)';
      stroke = 'rgba(79,209,232,0.46)';
      scale = 0.85;
    } else if (b.variant === 'small') {
      fill = hover ? 'rgba(79,209,232,0.32)' : 'rgba(79,209,232,0.13)';
      stroke = 'rgba(79,209,232,0.5)';
      textColor = '#c8f4fb';
      scale = 1.05;
    } else if (hover) {
      fill = 'rgba(38,56,76,0.98)';
      stroke = 'rgba(79,209,232,0.72)';
    }
    this.shape(r.x, r.y, r.w, r.h, b.variant === 'small' ? 6 : 9, fill, stroke);
    this.label(b.label, r.x, r.y + (r.h - 17 * scale) / 2, {
      maxWidth: r.w, align: 'center', scale, color: textColor,
    });
  }

  draw(deltaMs) {
    const ui = this.ui, ctx = ui.ctx;
    this.drawBackground(deltaMs);
    ctx.save();
    ctx.fillStyle = 'rgba(4,9,16,0.84)';
    ctx.fillRect(0, 0, ui.w, ui.h);
    ctx.strokeStyle = 'rgba(90,130,170,0.08)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= ui.w; gx += 64) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, ui.h); ctx.stroke(); }
    for (let gy = 0; gy <= ui.h; gy += 64) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(ui.w, gy); ctx.stroke(); }
    ctx.restore();

    this.label('多人对战', 168, 24, { scale: 1.9, color: '#eef6ff', fx: 'title' });
    this.label('选择房间加入，或创建一间新的作战室', 170, 68,
      { scale: 0.85, color: '#8ea7bf' });
    this.shape(930, 28, 122, 34, 17, 'rgba(79,209,232,0.1)', 'rgba(79,209,232,0.42)');
    this.label(`${this.rooms.length} 个房间`, 938, 36, { scale: 0.82, color: '#4fd1e8' });

    this.card(28, 112, 650, 392, '#4fd1e8');
    this.section('02', '房间目录', 48, 128);
    this.card(698, 112, 354, 392, '#f5b642');
    this.section('03', '房间控制', 718, 128);

    const ready = this.buttons.find(b => b.data.kind === 'ready');
    if (ready) ready.label = this.roomState && this.roomState.ready ? '取消就绪' : tr('Ready', '就绪');
    for (const b of this.buttons) this.drawButton(b);
    this.label(`第 ${this.page + 1} / ${this.maxPage() + 1} 页`, 96, 475,
      { scale: 0.75, color: '#8ea7bf' });

    const st = this.roomState;
    this.label('席位（点击选位）', 718, 364, { scale: 0.8, color: '#8ea7bf' });
    if (st && st.seats) {
      for (const b of this.buttons) {
        if (!b.data || b.data.kind !== 'seat' || !b.enabled) continue;
        const slot = b.data.slot;
        const info = st.seats[slot] || {};
        const detail = [info.team, info.nation].filter(Boolean).join(' · ');
        this.label(detail || '空位', 718 + (slot % 4) * 79, 416 + Math.floor(slot / 4) * 38, {
          maxWidth: 73, align: 'center', scale: 0.58, color: '#8ea7bf',
        });
      }
    }
    const channel = st ? `${ROOM_STATE_ZH[st.state] || tr('Online', '联机中')} (${st.connected})` : tr('Offline', '离线');
    this.label(channel, 718, 480, { maxWidth: 314, scale: 0.72, color: '#ffd68a' });

    this.card(28, 520, 1024, 80, '#6ee7a8');
    const account = st && st.loggedIn
      ? `${tr('Account', '账号')}: ${st.username || ''}` : tr('NotLoggedIn', '未登录');
    this.label(account, 52, 562, { maxWidth: 420, scale: 0.82, color: '#8ea7bf' });
    const hint = this.rooms.length
      ? `${this.rooms.length} ${tr('GamesAvailable', '个可加入的游戏')}`
      : tr('ScanningGames', '正在搜索游戏...');
    this.label(this.status || hint, 52, 536, {
      maxWidth: 620, scale: 0.92, color: this.statusError ? '#ff6b6b' : '#e8f2ff',
    });
    this.label('点击房间即可加入', 700, 548,
      { maxWidth: 320, align: 'right', scale: 0.82, color: '#6ee7a8' });
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'menu';
    if (d.kind === 'pagePrev') {
      if (this.page > 0) { this.page -= 1; this.buildButtons(); }
      return null;
    }
    if (d.kind === 'pageNext') {
      if (this.page < this.maxPage()) { this.page += 1; this.buildButtons(); }
      return null;
    }
    // HostGame opens MultiplayerGameMode's ten-row setup panel first; the REST
    // create only runs after the player confirms the configuration.
    if (d.kind === 'host' || d.kind === 'hostName') return 'hostSetup';
    const session = this.game && this.game.ensureMultiplayer ? this.game.ensureMultiplayer() : null;
    if (!session) return null;
    if (!session.client.isConnected()) session.connect(null);
    if (d.kind === 'seat') {
      const st = this.roomState || {};
      if (d.slot >= (st.slotCount || 0)) return null;
      session.selectSlot(d.slot);
      this.setStatus(`已选择 ${d.slot} 号席位`);
      return null;
    }
    if (d.kind === 'room') {
      const room = this.rooms[d.row - 1];
      if (!room) return null;
      this.joinRoom(session, room);
      return 'playing';
    }
    if (d.kind === 'quick') {
      const room = this.freeRoom();
      if (!room) { this.setStatus(tr('NoFreeRoom', '没有可加入的房间')); return null; }
      this.joinRoom(session, room);
      return 'playing';
    }
    if (d.kind === 'refresh') { session.listRooms(); this.setStatus(tr('ScanningGames', '正在搜索游戏...')); return null; }
    if (d.kind === 'ready') {
      const st = this.roomState || {};
      session.setReady(!st.ready);
      this.setStatus(st.ready ? tr('NotReady', '已取消就绪') : tr('Ready', '已就绪'));
      return null;
    }
    if (d.kind === 'kick') {
      const st = this.roomState || {};
      const victim = (st.names || []).filter(Boolean).find(n => n !== st.username);
      if (victim) session.admin('KICK', { uid: victim });
      else this.setStatus(tr('NoKickTarget', '没有可踢出的玩家'));
      return null;
    }
    if (d.kind === 'close') {
      if (typeof session.closeRoom !== 'function') { session.admin('CLOSE'); return null; }
      const id = this.closableRoomId(session);
      if (id === null) { this.setStatus('没有你创建的房间', true); return null; }
      this.setStatus('正在关闭房间...');
      Promise.resolve(session.closeRoom(id)).then((ok) => {
        if (!ok) {
          // MultiplayerSession already stored the concrete reason through
          // setStatus (for example "该房间不是你创建的"). Never paint over it.
          if (!this.statusError) this.setStatus('关闭房间失败', true);
          return;
        }
        this.setStatus('房间已关闭');
        // Take the row down at once; a directory poll already in flight may
        // still answer with the old room after the backend has retired it.
        this.setRooms(this.rooms.filter(r => !sameRoomId(r.id, id)));
        session.listRooms();
      }).catch(() => {
        if (!this.statusError) this.setStatus('关闭房间失败', true);
      });
      return null;
    }
    return null;
  }

  // Close the room this account created, not merely the room the socket is
  // attached to: after joining somebody else's match the live roomId points
  // at their room and the close is refused even though our room is still up.
  // The live id wins only when it is one of ours, or when no ownership
  // information is available at all (the server remains the final authority).
  closableRoomId(session) {
    const client = session.client || {};
    const playerId = session.auth && session.auth.session ? session.auth.session.playerId : '';
    const rooms = this.rooms || [];
    const hosted = session.hostedRoomId;
    const hasHosted = hosted !== null && hosted !== undefined;
    const ownIds = rooms
      .filter(r => playerId && roomOwnerId(r) === String(playerId))
      .map(r => r.id);
    if (hasHosted) ownIds.push(hosted);
    const isOwn = id => ownIds.some(own => sameRoomId(own, id));
    // A disconnected socket may still remember an old room id; only a live
    // connection makes that id a valid close target.
    const liveId = client.isConnected && client.isConnected() ? client.roomId : null;
    const hasLive = liveId !== null && liveId !== undefined;
    if (hasLive && (!ownIds.length || isOwn(liveId))) return liveId;
    const owned = rooms.find(r => isOwn(r.id));
    if (owned) return owned.id;
    if (hasHosted) return hosted;
    return hasLive ? liveId : null;
  }

  freeRoom() {
    return this.rooms.find((r) => {
      const m = /(\d+)\s*\/\s*(\d+)\s*Players/.exec(String(r.label || '').split('|').pop());
      return r.portOpen !== false && (!m || Number(m[1]) < Number(m[2]));
    });
  }

  joinRoom(session, room) {
    if (!room.locked) { session.join(room); return; }
    if (!this.game || !this.game.openTextInput) { session.join(room); return; }
    this.game.openTextInput({
      prompt: tr('RoomPassword', '房间密码'), value: '', defaultValue: '', maxLength: 32,
      onConfirm: (v) => session.join(room, v),
    });
  }

  refresh() {
    const session = this.game && this.game.ensureMultiplayer ? this.game.ensureMultiplayer() : null;
    if (!session) return;
    if (!session.client.isConnected()) session.connect(null);
    session.startPolling();
  }
}

class CampaignScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    const p = game && game.campaign;
    this.step = p && p.isComplete() ? 3 : (p && p.isStarted() ? 2 : 0);
    this.difficulty = p && p.isStarted() ? p.getDifficulty() : 0;
    this.dialog = null;
    this.dialogButtons = [];
  }

  // BaseMenuScreen rebuilds the widget tree every time the campaign screen is
  // entered, so progress made in a previous mission is reflected immediately.
  enter() {
    const p = this.game && this.game.campaign;
    this.step = p && p.isComplete() ? 3 : (p && p.isStarted() ? 2 : 0);
    this.difficulty = p && p.isStarted() ? p.getDifficulty() : 0;
    this.scrollOffset = 0;
    this.dialog = null;
    this.dialogButtons = [];
    this._lastProgressSync = Date.now();
    if (this.metrics) this.buildStepButtons();
    this.syncProgress();
  }

  // Pull the per-account unlock state from the backend. The local copy is a
  // cache, so an administrator can lock/reopen missions without a new upload.
  syncProgress() {
    const game = this.game;
    if (!game || !game.syncCampaignProgress) return;
    const p = game.campaign;
    const before = p ? `${p.getMissionNumber()}/${p.getScore()}/${p.getDifficulty()}` : '';
    game.syncCampaignProgress().then((r) => {
      if (!r || !r.ok || this.game !== game || game.state !== 'campaign') return;
      const now = game.campaign;
      const after = now ? `${now.getMissionNumber()}/${now.getScore()}/${now.getDifficulty()}` : '';
      if (after === before) return; // no admin change: keep the current scroll position
      this.step = now && now.isComplete() ? 3 : (now && now.isStarted() ? 2 : 0);
      this.difficulty = now && now.isStarted() ? now.getDifficulty() : this.difficulty;
      this.scrollOffset = 0;
      if (this.metrics) this.buildStepButtons();
    }).catch(() => { /* offline: keep the cached progress */ });
  }

  layout(w, h) {
    const m = menuMetrics(w, h);
    const s = scrollRect(m, h, 70);
    this.layoutW = w;
    const scoreH = 65;
    const scoreGap = 10;
    const topMargin = 90;
    const panelBottom = 40;
    s.panel.y = panelBottom;
    s.panel.h = h - topMargin - scoreH - scoreGap - panelBottom;
    s.inner = {
      x: s.panel.x + DIALOG_INSETS[0],
      y: s.panel.y + DIALOG_INSETS[1],
      w: s.panel.w - DIALOG_INSETS[0] - DIALOG_INSETS[2],
      h: s.panel.h - DIALOG_INSETS[1] - DIALOG_INSETS[3],
    };
    this.metrics = m;
    this.panel = s.panel;
    this.inner = s.inner;
    this.scrollOffset = 0;
    const panelW = (this.panel.w - 50 - 25) / 2;
    const scoreY = this.panel.y + this.panel.h + scoreGap;
    this.scorePanels = [
      { x: this.panel.x + 25, y: scoreY, w: panelW, h: scoreH },
      { x: this.panel.x + 25 + panelW + 25, y: scoreY, w: panelW, h: scoreH },
    ];
    if (this.step === undefined || this.step === null) this.step = 0;
    if (this.difficulty === undefined || this.difficulty === null) this.difficulty = 0;
    this.difficultyNames = DIFFICULTIES.map((k) => tr(k));
    this.buildStepButtons();
    this.buildDialogButtons();
  }

  showDialog(title, text, choices, onSelect) {
    this.dialog = { title, text, choices, onSelect };
    this.dragStartY = null;
    this.dragMoved = false;
    this.buildDialogButtons();
  }

  buildDialogButtons() {
    if (!this.dialog || !this.ui) { this.dialogButtons = []; return; }
    const ui = this.ui;
    const dw = Math.min(620, ui.w - 50), dh = Math.min(270, ui.h - 50);
    this.dialogBox = { x: (ui.w - dw) / 2, y: (ui.h - dh) / 2, w: dw, h: dh };
    const bw = FRAMES.menuButton.w;
    const gap = 18;
    const total = this.dialog.choices.length * bw + (this.dialog.choices.length - 1) * gap;
    const bx = this.dialogBox.x + (dw - total) / 2;
    const by = this.dialogBox.y + 24;
    this.dialogButtons = this.dialog.choices.map((label, i) =>
      new UIButton(bx + i * (bw + gap), by, FRAMES.menuButton, label, { kind: 'dialog', choice: i }));
  }

  drawDialog() {
    if (!this.dialog || !this.dialogBox) return;
    const ui = this.ui, b = this.dialogBox;
    ui.ninePatch(FRAMES.dialogPanel, b.x, b.y, b.w, b.h);
    ui.text(this.dialog.title, b.x + 24, b.y + b.h - 36, {
      color: COLORS.panelTitle, maxWidth: b.w - 48, fx: 'title',
    });
    const lines = ui.wrap(this.dialog.text, b.w - 48);
    lines.forEach((line, i) => {
      ui.text(line, b.x + 24, b.y + b.h - 72 - i * ui.lineHeight(), { maxWidth: b.w - 48, color: COLORS.white });
    });
    for (const button of this.dialogButtons) ui.drawButton(button);
  }

  buildStepButtons() {
    const ui = this.ui;
    const m = this.metrics;
    // The campaign panel fills the lower centre, so its back control stays
    // bottom-left where it cannot cover the mission rows or score panels.
    const back = makeBackButton(this.layoutW || ui.w, tr('Back', '返回'), 'left');
    this.backPanel = back.panel;
    this.buttons = [back.button];
    this.back = this.buttons[0];
    const x = this.inner.x + 5;
    const innerTop = this.inner.y + this.inner.h;
    const overview = tr('CampaignOverviewETC', '指挥一场正义与邪恶的战斗.');
    const overviewLines = ui.wrap(overview, this.inner.w - LAYOUT.scrollBarW - 10);
    const overviewH = overviewLines.length * ui.lineHeight();

    if (this.step === 0) {
      this.overviewTop = innerTop;
      this.overviewH = overviewH;
      this.overviewBlockBottom = innerTop - overviewH - 5;
      this.overviewY = topAlignedTextY(ui, innerTop);
      this.difficultyY = this.overviewBlockBottom - 15 - 55;
      this.listX = x;
      this.listW = this.inner.w - 10;
      this.buttons.push(new UIButton(x, this.difficultyY, FRAMES.listBoxSelection, '', { kind: 'diffPrev' }));
      this.buttons.push(new UIButton(x + this.listW - FRAMES.listBoxSelection.w, this.difficultyY, FRAMES.listBoxSelection, '', { kind: 'diffNext' }));
      const highlightX = this.inner.x + (this.inner.w - FRAMES.rowHighlight.w) / 2;
      this.actionRow = { x: this.inner.x, y: this.difficultyY - 55, w: this.inner.w, h: 55, hx: highlightX };
      this.buttons.push(new UIButton(highlightX + 2, this.actionRow.y + 2, FRAMES.menuButton, tr('Create', '创建'), { kind: 'create' }));
      this.scrollMax = 0;
    } else if (this.step === 1) {
      const story = this.game && this.game.campaign ? this.game.campaign.getCampaignStory() : CAMPAIGN_STORY;
      const storyLines = ui.wrap(story, this.inner.w - LAYOUT.scrollBarW - 10);
      const storyH = storyLines.length * ui.lineHeight();
      this.story = story;
      this.storyH = storyH;
      this.storyBlockBottom = innerTop - storyH - 5;
      this.storyY = topAlignedTextY(ui, innerTop);
      const highlightX = this.inner.x + (this.inner.w - FRAMES.rowHighlight.w) / 2;
      this.actionRow = { x: this.inner.x, y: this.storyBlockBottom - 13 - 55, w: this.inner.w, h: 55, hx: highlightX };
      this.buttons.push(new UIButton(highlightX + 2, this.actionRow.y + 2, FRAMES.menuButton, tr('Start', '开始'), { kind: 'start' }));
      this.scrollMax = Math.max(0, this.inner.y - this.actionRow.y);
    } else if (this.step === 3) {
      const progress = this.game && this.game.campaign;
      const complete = progress ? progress.getCampaignCompleteText() : CAMPAIGN_COMPLETE_TEXT;
      const completeLines = ui.wrap(complete, this.inner.w - LAYOUT.scrollBarW - 10);
      const completeH = completeLines.length * ui.lineHeight();
      this.completeText = complete;
      this.completeH = completeH;
      this.completeBlockBottom = innerTop - completeH - 5;
      this.completeY = topAlignedTextY(ui, innerTop);
      const highlightX = this.inner.x + (this.inner.w - FRAMES.rowHighlight.w) / 2;
      this.actionRow = { x: this.inner.x, y: this.completeBlockBottom - 13 - 55, w: this.inner.w, h: 55, hx: highlightX };
      this.buttons.push(new UIButton(highlightX + 2, this.actionRow.y + 2, FRAMES.menuButton, tr('Restart', '重新开始'), { kind: 'restartCampaign' }));
      this.scrollMax = Math.max(0, this.inner.y - this.actionRow.y);
    } else {
      this.missions = [];
      this.missionY = innerTop - 64;
      const progress = this.game && this.game.campaign;
      for (let i = 0; i < MISSIONS.length; i++) {
        const state = progress ? progress.missionState(i + 1)
          : (i === 0 ? 'current' : (i < 3 ? 'completed' : 'locked'));
        const rowY = this.missionY - i * 84;
        this.missions.push({
          index: i, state,
          textY: topAlignedTextY(ui, rowY + FRAMES.missionLocked.h),
          text: state === 'locked'
            ? format('MissionXLocked', i + 1, '任务 {0} 已锁定.')
            : state === 'completed'
              ? format('MissionXCompleted', i + 1, '任务 {0} 已完成.')
              : format('MissionX', i + 1, '任务 {0}:') + ' ' + (progress ? progress.getMissionDescription(i + 1) : MISSIONS[i].description),
        });
        if (state !== 'locked') {
          const style = state === 'current' ? FRAMES.lobbyHost : FRAMES.lobbyRoom;
          this.buttons.push(new UIButton(this.inner.x + 5, this.missionY - i * 84, style, '', { kind: 'mission', row: i }));
        }
      }
      const lastY = this.missionY - (MISSIONS.length - 1) * 84;
      this.difficultyY = lastY - 64 - 20 - 55;
      this.listX = this.inner.x + 5;
      this.listW = this.inner.w - 10;
      this.buttons.push(new UIButton(this.listX, this.difficultyY, FRAMES.listBoxSelection, '', { kind: 'diffPrev' }));
      this.buttons.push(new UIButton(this.listX + this.listW - FRAMES.listBoxSelection.w, this.difficultyY, FRAMES.listBoxSelection, '', { kind: 'diffNext' }));
      this.resetY = this.difficultyY - 55 - 15 - ui.lineHeight() - 5;
      this.buttons.push(new UIButton(this.inner.x + (this.inner.w - FRAMES.menuButton.w) / 2, this.resetY + 4, FRAMES.menuButton, tr('Reset', '重置'), { kind: 'reset' }));
      this.scrollMax = Math.max(0, innerTop - (this.resetY + 55));
    }
    this.syncButtons();
  }

  syncButtons() {
    for (const b of this.buttons) {
      const d = b.data;
      if (d.kind === 'mission') b.y = this.missionY - d.row * 84 + this.scrollOffset;
      else if (d.kind === 'diffPrev' || d.kind === 'diffNext' || d.kind === 'reset') {
        const base = d.kind === 'reset' ? this.resetY : this.difficultyY;
        b.y = base + (d.kind === 'reset' ? 4 : 0) + this.scrollOffset;
      } else if (d.kind === 'create' || d.kind === 'start' || d.kind === 'restartCampaign') {
        b.y = this.actionRow.y + 2 + this.scrollOffset;
      }
    }
  }

  allButtons() {
    if (this.dialog) return this.dialogButtons;
    return viewportButtons(this.buttons, this.inner, {
      mission: 1, diffPrev: 1, diffNext: 1, create: 1, start: 1, reset: 1, restartCampaign: 1,
    });
  }

  inList(x, y) {
    const by = this.ui.h - y;
    return x >= this.inner.x && x < this.inner.x + this.inner.w && by >= this.inner.y && by < this.inner.y + this.inner.h;
  }

  pointerDown(x, y) {
    if (this.dialog) return super.pointerDown(x, y);
    if (super.pointerDown(x, y)) return true;
    if (this.inList(x, y)) { this.dragStartY = y; this.dragMoved = false; return true; }
    return false;
  }

  pointerMove(x, y) {
    const over = super.pointerMove(x, y);
    if (this.dragStartY !== null) {
      const dy = this.dragStartY - y;
      if (Math.abs(dy) > 4) this.dragMoved = true;
      if (this.dragMoved) {
        this.scrollOffset = Math.max(0, Math.min(this.scrollMax, this.scrollOffset + dy));
        this.dragStartY = y;
        this.syncButtons();
        return true;
      }
    }
    return over;
  }

  pointerUp(x, y) {
    if (this.dragStartY !== null && this.dragMoved) {
      this.dragStartY = null;
      this.dragMoved = false;
      this.suppressClick = true;
      return super.pointerUp(x, y);
    }
    this.dragStartY = null;
    this.dragMoved = false;
    return super.pointerUp(x, y);
  }

  drawListBox(ui, label) {
    const prev = this.buttons.find(b => b.data.kind === 'diffPrev');
    const next = this.buttons.find(b => b.data.kind === 'diffNext');
    if (!prev || !next) return;
    ui.drawButton(prev);
    ui.drawButton(next);
    ui.text(label, prev.x + prev.w, prev.y + (prev.h - ui.lineHeight()) / 2, {
      maxWidth: next.x - prev.x - prev.w,
      align: 'center',
      color: COLORS.listText,
    });
  }

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    const gui = ui.gui;

    // An administrator can relock a mission while this screen is open; poll
    // occasionally so the cached unlock cursor cannot stay stale for long.
    if (this.game && this.game.state === 'campaign'
      && Date.now() - (this._lastProgressSync || 0) > 12000) {
      this._lastProgressSync = Date.now();
      this.syncProgress();
    }

    this.scorePanels.forEach((p, i) => ui.ninePatch(FRAMES.menuPanel, p.x, p.y, p.w, p.h));
    ui.text(tr('CurrentScore', '当前得分'), this.scorePanels[0].x + 30, this.scorePanels[0].y + 23, { color: COLORS.caption });
    const progress = this.game && this.game.campaign;
    ui.text(String(progress ? progress.getScore() : 0), this.scorePanels[0].x, this.scorePanels[0].y + 8, {
      maxWidth: this.scorePanels[0].w - 30, align: 'right', color: COLORS.red, fx: 'highlight',
    });
    ui.text(tr('HighScore', '最高分数'), this.scorePanels[1].x + 30, this.scorePanels[1].y + 23, { color: COLORS.caption });
    ui.text(String(progress ? progress.getHighScore() : 0), this.scorePanels[1].x, this.scorePanels[1].y + 8, {
      maxWidth: this.scorePanels[1].w - 30, align: 'right', color: COLORS.red, fx: 'highlight',
    });

    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    this.syncButtons();

    ui.clipped(this.inner.x, this.inner.y, this.inner.w, this.inner.h, () => {
      const offsetY = this.scrollOffset;
      if (this.step === 0) {
        const overview = tr('CampaignOverviewETC', '指挥一场正义与邪恶的战斗.');
        const overviewH = this.overviewH;
        ui.ninePatch(FRAMES.listPanel, this.inner.x, this.overviewBlockBottom + offsetY, this.inner.w, overviewH + 10);
        ui.text(overview, this.inner.x + 5, this.overviewY + offsetY, { maxWidth: this.inner.w - LAYOUT.scrollBarW - 10, color: COLORS.white });
        ui.ninePatch(FRAMES.listPanel, this.listX, this.difficultyY + offsetY, this.listW, 55);
        this.drawListBox(ui, format('DifficultyX', this.difficultyNames[this.difficulty], '难度: {0}'));
        const actionY = this.actionRow.y + offsetY;
        ui.ninePatch(FRAMES.rowPanel, this.actionRow.x, actionY, this.actionRow.w, this.actionRow.h);
        ui.drawRegion(gui, FRAMES.rowHighlight, this.actionRow.hx, actionY + 2, FRAMES.rowHighlight.w, FRAMES.rowHighlight.h);
      } else if (this.step === 1) {
        const storyH = this.storyH;
        ui.ninePatch(FRAMES.listPanel, this.inner.x, this.storyBlockBottom + offsetY, this.inner.w, storyH + 10);
        ui.text(this.story, this.inner.x + 5, this.storyY + offsetY, { maxWidth: this.inner.w - LAYOUT.scrollBarW - 10, color: COLORS.white });
        const actionY = this.actionRow.y + offsetY;
        ui.ninePatch(FRAMES.rowPanel, this.actionRow.x, actionY, this.actionRow.w, this.actionRow.h);
        ui.drawRegion(gui, FRAMES.rowHighlight, this.actionRow.hx, actionY + 2, FRAMES.rowHighlight.w, FRAMES.rowHighlight.h);
      } else if (this.step === 3) {
        const completeH = this.completeH;
        ui.ninePatch(FRAMES.listPanel, this.inner.x, this.completeBlockBottom + offsetY, this.inner.w, completeH + 10);
        ui.text(this.completeText, this.inner.x + 5, this.completeY + offsetY, { maxWidth: this.inner.w - LAYOUT.scrollBarW - 10, color: COLORS.white });
        const actionY = this.actionRow.y + offsetY;
        ui.ninePatch(FRAMES.rowPanel, this.actionRow.x, actionY, this.actionRow.w, this.actionRow.h);
        ui.drawRegion(gui, FRAMES.rowHighlight, this.actionRow.hx, actionY + 2, FRAMES.rowHighlight.w, FRAMES.rowHighlight.h);
      } else {
        for (const mission of this.missions) {
          const y = this.missionY - mission.index * 84 + this.scrollOffset;
          // Keep partially visible rows; the clip does the exact trimming.
          if (y + FRAMES.missionLocked.h < this.inner.y || y > this.inner.y + this.inner.h) continue;
          if (mission.state === 'locked') {
            ui.drawRegion(gui, FRAMES.missionLocked, this.inner.x + 5, y, FRAMES.missionLocked.w, FRAMES.missionLocked.h);
          } else {
            const b = this.buttons.find(v => v.data.kind === 'mission' && v.data.row === mission.index);
            if (b) ui.drawButton(b);
          }
          ui.text(mission.text, this.inner.x + 74, mission.textY + this.scrollOffset, { maxWidth: this.inner.w - 79 - LAYOUT.scrollBarW, color: COLORS.white });
        }
        const dy = this.difficultyY + this.scrollOffset;
        if (dy > this.inner.y - 60 && dy < this.inner.y + this.inner.h) {
          ui.ninePatch(FRAMES.listPanel, this.listX, dy, this.listW, 55);
          this.drawListBox(ui, format('DifficultyX', this.difficultyNames[this.difficulty], '难度: {0}'));
        }
        const ry = this.resetY + this.scrollOffset;
        if (ry > this.inner.y - 60 && ry < this.inner.y + this.inner.h) {
          ui.text(tr('ResetTheCampaignETC', '重置任务(无法撤销）') + ':', this.inner.x + 5, ry - 15, { maxWidth: this.inner.w - 10, color: COLORS.white });
          ui.ninePatch(FRAMES.listPanel, this.inner.x, ry, this.inner.w, 55);
        }
      }

      for (const b of this.buttons) {
        if (b.data.kind !== 'create' && b.data.kind !== 'start' && b.data.kind !== 'reset'
          && b.data.kind !== 'restartCampaign') continue;
        ui.drawButton(b);
      }
    });
    // The back control sits at the bottom-left outside the scrollable panel;
    // keep it above the rows while any modal dialog still draws on top.
    drawBack(ui, this);
    this.drawDialog();
  }

  startMission(number) {
    const game = this.game;
    if (!game) return null;
    const progress = game.campaign;
    const mapName = progress ? progress.selectMission(number) : (MISSIONS[number - 1] || {}).map;
    if (!mapName) return null;
    if (game.reportCampaignProgress) game.reportCampaignProgress('select', { mission: number });
    if (game.startSession) return game.startSession('campaign', mapName) ? 'playing' : null;
    if (game.loadMap) return game.loadMap(mapName) ? 'playing' : null;
    return null;
  }

  resumeMission() {
    return this.game && this.game.loadSavedWorld('campaign') ? 'playing' : null;
  }

  resetCampaign() {
    if (this.game && this.game.campaign) {
      this.game.campaign.resetCampaign();
      if (this.game.reportCampaignProgress) this.game.reportCampaignProgress('reset');
    }
    // CampaignGameMode.resetCampaign() deletes the campaign world save too;
    // the mini game keeps that slot under the session SaveStore key.
    if (this.game && this.game.saveStore) this.game.saveStore.deleteSavedWorld('campaign');
    this.step = 0; this.difficulty = 0; this.scrollOffset = 0;
    this.buildStepButtons();
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'dialog') {
      const action = this.dialog && this.dialog.onSelect ? this.dialog.onSelect(d.choice) : null;
      this.dialog = null;
      this.dialogButtons = [];
      return action || null;
    }
    if (d.kind === 'back') return 'menu';
    if (d.kind === 'create') {
      // CampaignScreen -2: first press only reveals the story confirmation.
      this.step = 1; this.scrollOffset = 0; this.buildStepButtons(); return null;
    }
    if (d.kind === 'start') {
      if (this.game && this.game.campaign) {
        this.game.campaign.startCampaign(this.difficulty);
        if (this.game.reportCampaignProgress) this.game.reportCampaignProgress('start');
      }
      this.step = 2; this.scrollOffset = 0; this.buildStepButtons(); return null;
    }
    if (d.kind === 'diffPrev' || d.kind === 'diffNext') {
      const next = d.kind === 'diffPrev'
        ? Math.max(0, this.difficulty - 1)
        : Math.min(this.difficultyNames.length - 1, this.difficulty + 1);
      if (next === this.difficulty) return null;
      this.difficulty = next;
      // The started campaign's difficulty list calls startCampaign immediately.
      if (this.step === 2 && this.game && this.game.campaign) {
        this.game.campaign.startCampaign(this.difficulty);
        if (this.game.reportCampaignProgress) this.game.reportCampaignProgress('start');
      }
      this.buildStepButtons();
      return null;
    }
    if (d.kind === 'reset') {
      this.showDialog(tr('CampaignReset', '重置战役'), tr('CampaignResetETC', '确定要重置战役并从头开始吗？'),
        [tr('Reset', '重置'), tr('Cancel', '取消')], (choice) => {
          if (choice !== 0) return null;
          this.resetCampaign();
          return null;
        });
      return null;
    }
    if (d.kind === 'restartCampaign') {
      this.resetCampaign();
      return null;
    }
    if (d.kind === 'mission') {
      this.selectedMission = d.row;
      const number = d.row + 1;
      const progress = this.game && this.game.campaign;
      const hasSave = !!(this.game && this.game.saveStore && this.game.saveStore.hasSavedWorld('campaign'));
      if (!progress || !hasSave) return this.startMission(number);
      if (progress.getSelectedMission() === number) {
        this.showDialog(tr('ContinueGame', '继续游戏'), tr('ContinueGameETC', '要继续当前的游戏吗？'),
          [tr('Continue', '继续'), tr('NewGame', '新游戏')], (choice) =>
            choice === 0 ? this.resumeMission() : this.startMission(number));
        return null;
      }
      this.showDialog(tr('ExistingGame', '当前的游戏'),
        format('ExistingGameCampaignXETC', progress.getSelectedMission(), '任务 {0} 已有存档；继续新游戏会删除它。'),
        [tr('Cancel', '取消'), tr('NewGame', '新游戏')], (choice) =>
          choice === 1 ? this.startMission(number) : null);
      return null;
    }
    return null;
  }
}

class PanelScreen extends ScreenBase {
  constructor(ui, background, game, title) {
    super(ui, background, game);
    this.title = title;
  }

  layout(w, h) {
    const m = menuMetrics(w, h);
    const s = scrollRect(m, h, 70);
    this.metrics = m;
    this.panel = s.panel;
    this.inner = s.inner;
    const back = makeBackButton(w, tr('Back', '返回'));
    this.backPanel = back.panel;
    this.back = back.button;
    this.buttons = [this.back];
    this.buildRows();
  }

  buildRows() {}

  drawRows() {}

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    ui.text(this.title, this.inner.x + 5, this.inner.y + this.inner.h - 12, {
      maxWidth: this.inner.w - 10, color: COLORS.panelTitle, fx: 'title',
    });
    this.drawRows();
    for (const b of this.buttons) if (b !== this.back) ui.drawButton(b);
    // The rows can scroll under the bottom-right corner; the back control
    // stays visible on top of them.
    drawBack(ui, this);
  }

  onButton(button) {
    if (button.data.kind === 'back') return 'menu';
    return null;
  }
}

class SkirmishSetupScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('Skirmish', '遭遇战'));
    this.setup = {
      map: SKIRMISH_MAP_OPTIONS[0], nation: null, players: null, teams: null,
      view: 0, commando: 0, money: null, income: null, timeLimit: null,
      difficulty: DIFFICULTIES[1],
    };
    this.scrollOffset = 0;
    this.dialog = null;
    this.dialogButtons = [];
  }

  // SkirmishGameMode counters and the "existing game" row are rebuilt on entry.
  enter() {
    this.scrollOffset = 0;
    this.dialog = null;
    this.dialogButtons = [];
    if (this.metrics) this.layout(this.ui.w, this.ui.h);
  }

  hasSavedGame() {
    return !!(this.game && this.game.saveStore && this.game.saveStore.hasSavedWorld('skirmish'));
  }

  duration(seconds) {
    if (!Number.isFinite(seconds)) return '';
    const total = Math.floor(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  layout(w, h) {
    const m = menuMetrics(w, h);
    // The configuration panel keeps its original top edge but extends 40px
    // further down than the shared panel screens; the extra room is vertical
    // breathing space for the two parameter columns and the action bar.
    const s = scrollRect(m, h, -10);
    this.metrics = m;
    this.panel = s.panel;
    this.inner = s.inner;
    const back = makeBackButton(w, tr('Back', '返回'), 'left');
    this.backPanel = back.panel;
    this.back = back.button;
    this.buttons = [this.back];
    this.buildRows();
    this.buildDialogButtons();
  }

  mapOptions() { return SKIRMISH_MAP_OPTIONS; }

  setupDefs() {
    const def = [
      { key: 'map', label: tr('Map', '地图'), values: this.mapOptions(), display: v => v.label },
      { key: 'nation', label: tr('NationX', '选择国家'), values: [null, ...RANDOM_NATIONS], display: v => v || tr('Default', '默认') },
      { key: 'players', label: tr('PlayersX', '玩家'), values: [null, 2, 3, 4, 5, 6, 7, 8], display: v => v || tr('Default', '默认') },
      { key: 'teams', label: tr('TeamsX', '队伍'), values: [null, 0, 2, 3, 4], display: v => v === null ? tr('Default', '默认') : (v === 0 ? tr('None', '无') : String(v)) },
      { key: 'view', label: tr('View', '视图'), values: [0, 1, 2, 3, 4], display: v => ['默认', '探索+迷雾', '仅探索', '仅迷雾', '无探索/迷雾'][v] },
      { key: 'commando', label: tr('CommandoUnitX', '战斗单元'), values: [0, 1, 2], display: v => [tr('Default', '默认'), tr('Enabled', '有效'), tr('Disabled', '无效')][v] },
      { key: 'money', label: tr('MoneyX', '余额'), values: [null, 0, 2500, 5000, 7500, 10000, 12500, 15000, 17500, 20000, 22500, 25000, 27500, 30000], display: v => v === null ? tr('Default', '默认') : String(v) },
      { key: 'income', label: tr('IncomeX', '奖励'), values: [null, 0, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500], display: v => v === null ? tr('Default', '默认') : `${v}/t` },
      { key: 'timeLimit', label: tr('TimeLimitX', '时间限制'), values: [null, 0, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600], display: v => v === null ? tr('Default', '默认') : (v === 0 ? tr('None', '无') : this.duration(v)) },
      { key: 'difficulty', label: tr('DifficultyX', '难度'), values: DIFFICULTIES, display: v => tr(v) },
    ];
    const textKeys = {
      nation: 'NationX', players: 'PlayersX', teams: 'TeamsX', commando: 'CommandoUnitX',
      money: 'MoneyX', income: 'IncomeX', timeLimit: 'TimeLimitX', difficulty: 'DifficultyX',
    };
    for (const row of def) {
      if (row.key === 'map') row.line = v => `${tr('Map', '地图')}-${v}`;
      else if (row.key === 'view') row.line = v => tr('ViewDefault', '视图：默认').replace('默认', v);
      else row.line = v => setupLine(textKeys[row.key], v, row.label);
    }
    return def;
  }

  buildRows() {
    // The gold dialog frame, top counters and back control are the original
    // menu chrome; everything below is laid out fresh inside that frame.
    this.rows = [];
    this.groups = [];
    this.existing = null;
    this.existingCard = null;
    this.playButton = null;
    this.randomButton = null;
    this.scrollOffset = this.scrollOffset || 0;
    this.scrollMax = 0;
    this.buttons = [this.back];
    const inner = this.inner;
    const innerTop = inner.y + inner.h;
    this.header = { x: inner.x, y: innerTop - 38, w: inner.w, h: 38 };

    const bw = FRAMES.menuButton.w;
    const gap = 14;
    const actionW = 160, actionH = 40;
    const cx = inner.x + (inner.w - actionW * 2 - gap) / 2;
    const cardCx = inner.x + (inner.w - bw * 2 - gap) / 2;
    const contentTop = this.header.y - 6;
    this.listTop = contentTop; // rows are clipped below the fixed title strip
    const remainingH = contentTop - inner.y;
    this.actionY = inner.y + 10;
    if (this.hasSavedGame() && !this.dialog) {
      const cardH = 130;
      const cardY = inner.y + Math.max(0, (remainingH - cardH) / 2);
      this.existingCard = { x: inner.x, y: cardY, w: inner.w, h: cardH };
      const y = cardY + 26;
      this.existing = [
        new UIButton(cardCx - bw - gap / 2, y, FRAMES.menuButton, tr('Continue', '继续'), { kind: 'continue' }),
        new UIButton(cardCx + gap / 2, y, FRAMES.menuButton, tr('Delete', '删除'), { kind: 'delete' }),
      ];
      this.buttons.push(...this.existing);
      this.scrollOffset = 0;
      return;
    }

    const def = this.setupDefs();
    const leftKeys = new Set(['map', 'nation', 'players', 'teams', 'view']);
    let rowH = 58, rowGap = 20;
    const titleH = 28, side = 14, colGap = 24;
    const colW = (inner.w - side * 2 - colGap) / 2;
    const leftCount = def.filter(row => leftKeys.has(row.key)).length;
    const rightCount = def.length - leftCount;
    const maxRows = Math.max(leftCount, rightCount);
    // Small/landscape phones get a shorter but still readable row stack rather
    // than scrolling the parameters up over the title strip.
    const rowsBudget = remainingH - actionH - 8 - titleH - 16;
    while (rowH > 44 && rowGap > 10
      && maxRows * rowH + (maxRows - 1) * rowGap > rowsBudget) {
      rowH -= 2;
      rowGap -= 2;
    }
    const rowsH = maxRows * rowH + (maxRows - 1) * rowGap;
    const groupH = titleH + 8 + rowsH + 8;
    const blockH = groupH + 8 + actionH;
    this.scrollMax = Math.max(0, blockH - remainingH);
    this.scrollOffset = Math.max(0, Math.min(this.scrollOffset, this.scrollMax));
    this.header.scrollable = this.scrollMax > 0;

    // Keep a real bottom gutter so the action buttons never sit on the gold
    // frame; tall viewports still center the stack below the header.
    const spare = remainingH - blockH;
    const gutter = spare > 72 ? spare / 2 : Math.max(0, Math.min(18, spare / 2));
    const blockBottom = inner.y + gutter;
    this.actionY = blockBottom;
    const groupY = this.actionY + actionH + 8;
    const titleY = groupY + groupH - titleH - 8;
    const firstRowTop = groupY + groupH - titleH - 16;
    this.groups = [
      { x: inner.x + side, w: colW, y: groupY, h: groupH, titleY, titleH, title: tr('BattlefieldSetup', '战场配置') },
      { x: inner.x + side + colW + colGap, w: colW, y: groupY, h: groupH, titleY, titleH, title: tr('RuleSetup', '规则配置') },
    ];

    let leftSlot = 0, rightSlot = 0;
    this.rows = def.map((row) => {
      const col = leftKeys.has(row.key) ? 0 : 1;
      const slot = col === 0 ? leftSlot++ : rightSlot++;
      const group = this.groups[col];
      const baseY = firstRowTop - slot * (rowH + rowGap) - rowH;
      // Native 48px artwork is drawn at 36px so the value column gets the
      // recovered width; hitW/hitH keep the tap target at the drawn size.
      const stepW = 36, stepH = 36, edge = 6, textGap = 8;
      const buttonY = baseY + Math.max(0, (rowH - stepH) / 2);
      const prev = new UIButton(group.x + edge, buttonY, this.prevFrame || FRAMES.listBoxSelection, '', { kind: 'prev', key: row.key });
      const next = new UIButton(group.x + group.w - stepW - edge, buttonY,
        this.nextFrame || FRAMES.listBoxSelection, '', { kind: 'next', key: row.key });
      for (const button of [prev, next]) {
        button.drawW = stepW;
        button.drawH = stepH;
        button.hitW = stepW;
        button.hitH = stepH;
      }
      const shortLabel = String(row.label).replace(/\\+$/, '').replace(/\{0\}/g, '')
        .replace(/[:：].*$/, '').trim();
      const textX = prev.x + stepW + textGap;
      return {
        ...row, col, slot, baseY, buttonY, rowH, shortLabel, textX,
        valueMaxWidth: next.x - textX - textGap, prev, next,
      };
    });
    for (const row of this.rows) this.buttons.push(row.prev, row.next);

    const labels = this.actionLabels || [tr('Play', '开始'), tr('Randomize', '随机选择')];
    const kinds = this.actionKinds || ['start', 'randomize'];
    this.playButton = new UIButton(cx, this.actionY, FRAMES.menuButton, labels[0], { kind: kinds[0] });
    this.randomButton = new UIButton(cx + actionW + gap, this.actionY, FRAMES.menuButton, labels[1], { kind: kinds[1] });
    for (const button of [this.playButton, this.randomButton]) {
      button.drawW = actionW;
      button.drawH = actionH;
      button.hitW = actionW;
      button.hitH = actionH;
    }
    this.buttons.push(this.playButton, this.randomButton);
    this.syncButtons();
  }

  syncButtons() {
    const offset = this.scrollOffset || 0;
    for (const row of this.rows) {
      row.prev.y = row.buttonY + offset;
      row.next.y = row.buttonY + offset;
    }
    if (this.playButton) this.playButton.y = this.actionY + offset;
    if (this.randomButton) this.randomButton.y = this.actionY + offset;
  }

  allButtons() {
    if (this.dialog) return this.dialogButtons;
    const inside = (b) => b.y + b.h > this.inner.y && b.y < this.inner.y + this.inner.h;
    return this.buttons.filter(b => b === this.back || inside(b));
  }

  inList(x, y) {
    const by = this.ui.h - y;
    return x >= this.inner.x && x < this.inner.x + this.inner.w && by >= this.inner.y && by < this.inner.y + this.inner.h;
  }

  pointerDown(x, y) {
    if (this.dialog) return super.pointerDown(x, y);
    if (super.pointerDown(x, y)) return true;
    if (this.inList(x, y)) { this.dragStartY = y; this.dragMoved = false; return true; }
    return false;
  }

  pointerMove(x, y) {
    const over = super.pointerMove(x, y);
    if (this.dragStartY !== null) {
      const dy = this.dragStartY - y;
      if (Math.abs(dy) > 4) this.dragMoved = true;
      if (this.dragMoved) {
        this.scrollOffset = Math.max(0, Math.min(this.scrollMax, this.scrollOffset + dy));
        this.dragStartY = y;
        this.syncButtons();
        return true;
      }
    }
    return over;
  }

  pointerUp(x, y) {
    if (this.dragStartY !== null && this.dragMoved) {
      this.dragStartY = null;
      this.dragMoved = false;
      this.suppressClick = true;
    } else {
      this.dragStartY = null;
      this.dragMoved = false;
    }
    return super.pointerUp(x, y);
  }

  showDialog(title, text, choices, onSelect) {
    this.dialog = { title, text, choices, onSelect };
    this.dragStartY = null;
    this.dragMoved = false;
    this.buildRows();
    this.buildDialogButtons();
  }

  buildDialogButtons() {
    if (!this.dialog) { this.dialogButtons = []; return; }
    const ui = this.ui;
    const dw = Math.min(560, ui.w - 50), dh = Math.min(240, ui.h - 50);
    this.dialogBox = { x: (ui.w - dw) / 2, y: (ui.h - dh) / 2, w: dw, h: dh };
    const bw = FRAMES.menuButton.w, gap = 18;
    const total = this.dialog.choices.length * bw + (this.dialog.choices.length - 1) * gap;
    const bx = this.dialogBox.x + (dw - total) / 2;
    this.dialogButtons = this.dialog.choices.map((label, i) =>
      new UIButton(bx + i * (bw + gap), this.dialogBox.y + 24, FRAMES.menuButton, label, { kind: 'dialogChoice', choice: i }));
  }

  drawDialog() {
    if (!this.dialog || !this.dialogBox) return;
    const ui = this.ui, b = this.dialogBox;
    ui.ninePatch(FRAMES.dialogPanel, b.x, b.y, b.w, b.h);
    ui.text(this.dialog.title, b.x + 24, b.y + b.h - 36, {
      color: COLORS.panelTitle, maxWidth: b.w - 48, fx: 'title',
    });
    ui.wrap(this.dialog.text, b.w - 48).forEach((line, i) => {
      ui.text(line, b.x + 24, b.y + b.h - 72 - i * ui.lineHeight(), { maxWidth: b.w - 48, color: COLORS.white });
    });
    for (const button of this.dialogButtons) ui.drawButton(button);
  }

  drawCounters() {
    const ui = this.ui;
    const y = ui.h - 70;
    const gap = 20;
    const w = (this.panel.w - gap) / 2;
    const panels = [
      { x: this.panel.x, label: tr('GamesWon', '获胜次数'), value: this.game && this.game.skirmish ? this.game.skirmish.getWins() : 0 },
      { x: this.panel.x + w + gap, label: tr('GamesPlayed', '已玩次数'), value: this.game && this.game.skirmish ? this.game.skirmish.getGamesPlayed() : 0 },
    ];
    for (const p of panels) {
      ui.ninePatch(FRAMES.menuPanel, p.x, y, w, 58);
      ui.text(p.label, p.x + 24, y + 18, { color: COLORS.caption });
      ui.text(String(p.value), p.x, y + 6, { maxWidth: w - 24, align: 'right', color: COLORS.red });
    }
  }

  draw(deltaMs) {
    const ui = this.ui;
    const inner = this.inner;
    this.drawBackground(deltaMs);
    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    this.drawCounters();
    this.syncButtons();

    // Inner header: a compact mission/identity strip inside the original
    // gold frame. The map name answers "which scenario" at a glance.
    if (this.header) {
      const h = this.header;
      ui.ninePatch(FRAMES.listPanel, h.x, h.y, h.w, h.h);
      ui.text(tr('BattleConfig', '作战配置'), h.x + 20, h.y + 12,
        { color: COLORS.panelTitle, fx: 'title' });
      const mapName = this.setup.map && this.setup.map.label ? this.setup.map.label : '';
      const mapTextW = h.w * 0.6;
      ui.text(mapName, h.x + h.w - 20 - mapTextW, h.y + 12,
        { maxWidth: mapTextW, align: 'right', color: COLORS.green, fx: 'highlight' });
    }

    const listH = Math.max(1, (this.listTop || inner.y + inner.h) - inner.y);
    ui.clipped(inner.x, inner.y, inner.w, listH, () => {
      const offset = this.scrollOffset || 0;
      if (this.existing) {
        const card = this.existingCard || { x: inner.x, y: inner.y + 70, w: inner.w, h: 130 };
        ui.ninePatch(FRAMES.listPanel, card.x, card.y, card.w, card.h);
        ui.text(tr('ExistingGameETC', '已有一场进行中的游戏，可继续或删除后新建。'),
          card.x + 18, card.y + card.h - 28,
          { maxWidth: card.w - 36, color: COLORS.white });
        for (const b of this.existing) ui.drawButton(b);
        return;
      }

      for (const g of this.groups) {
        const y = g.y + offset;
        ui.ninePatch(FRAMES.rowPanel, g.x, y, g.w, g.h);
        ui.ninePatch(FRAMES.listPanel, g.x, g.titleY + offset, g.w, g.titleH);
        ui.text(g.title, g.x + 10, g.titleY + offset + 7,
          { color: COLORS.panelTitle, fx: 'title' });
      }
      for (const row of this.rows) {
        const y = row.baseY + offset;
        if (y + row.rowH < inner.y || y > inner.y + inner.h) continue;
        const g = this.groups[row.col];
        ui.ninePatch(FRAMES.menuPanel, g.x, y, g.w, row.rowH);
        ui.drawButton(row.prev);
        ui.drawButton(row.next);

        const idx = row.values.indexOf(this.setup[row.key]);
        const value = row.values[idx < 0 ? 0 : idx];
        const labelBudget = Math.max(48, row.valueMaxWidth * 0.38);
        const label = fitSetupLine(ui, row.shortLabel + '：', labelBudget);
        const labelW = measureSetupText(ui, label);
        const valueW = Math.max(40, row.valueMaxWidth - labelW - 8);
        // ui.text takes a bottom-left baseline: placing it at the row centre
        // minus capHeight keeps the glyph box vertically centred in the row.
        const cap = ui.font && ui.font.capHeight ? ui.font.capHeight : 17;
        const textY = y + Math.round((row.rowH - cap) / 2);
        ui.text(label, row.textX, textY,
          { maxWidth: row.valueMaxWidth, color: COLORS.caption });
        ui.text(fitSetupLine(ui, row.display(value), valueW, { fx: 'title' }),
          row.textX + labelW + 8, textY,
          { maxWidth: valueW, color: this.rowColor || COLORS.listText, fx: 'title' });
      }
      if (this.playButton) {
        ui.drawButton(this.playButton);
        ui.drawButton(this.randomButton);
      }
    });
    // Setup rows scroll under the shared bottom-right anchor; draw the back
    // control above them, but keep any modal dialog on top.
    drawBack(ui, this);
    this.drawDialog();
  }

  startMission() {
    const game = this.game;
    if (!game) return null;
    const option = this.setup.map;
    let mapName = option.name;
    if (option.kind === 'random') {
      mapName = `random-${option.scenario}-${option.size}-${Date.now()}`;
      MAPS[mapName] = createRandomMap(option.scenario, option.size, Date.now());
    }
    const settings = {
      map: mapName,
      nation: this.setup.nation, players: this.setup.players, teams: this.setup.teams,
      view: this.setup.view, commando: this.setup.commando,
      money: this.setup.money, income: this.setup.income,
      timeLimit: this.setup.timeLimit, difficulty: this.setup.difficulty,
    };
    game.skirmishSetup = settings;
    if (game.startSession) return game.startSession('skirmish', mapName) ? 'playing' : null;
    if (game.loadMap) return game.loadMap(mapName, settings) ? 'playing' : null;
    return null;
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'dialogChoice') {
      const action = this.dialog && this.dialog.onSelect ? this.dialog.onSelect(d.choice) : null;
      this.dialog = null;
      this.dialogButtons = [];
      this.buildRows();
      return action || null;
    }
    if (d.kind === 'back') return 'menu';
    if (d.kind === 'start') return this.startMission();
    if (d.kind === 'randomize') {
      for (const row of this.rows) {
        // The retail Randomize button leaves time limit and difficulty alone.
        if (row.key === 'timeLimit' || row.key === 'difficulty') continue;
        this.setup[row.key] = row.values[Math.floor(Math.random() * row.values.length)];
      }
      return null;
    }
    if (d.kind === 'continue') {
      return this.game && this.game.loadSavedWorld('skirmish') ? 'playing' : null;
    }
    if (d.kind === 'delete') {
      this.showDialog(tr('DeleteGame', '删除游戏'), tr('DeleteGameETC', '确定要删除当前存档吗？'),
        [tr('Delete', '删除'), tr('Cancel', '取消')], (choice) => {
          if (choice !== 0) return null;
          if (this.game && this.game.saveStore) this.game.saveStore.deleteSavedWorld('skirmish');
          this.buildRows();
          return null;
        });
      return null;
    }
    if (d.kind === 'prev' || d.kind === 'next') {
      const row = this.rows.find(r => r.key === d.key);
      if (!row) return null;
      let i = row.values.indexOf(this.setup[d.key]);
      if (i < 0) i = 0;
      i = d.kind === 'next' ? Math.min(row.values.length - 1, i + 1) : Math.max(0, i - 1);
      this.setup[d.key] = row.values[i];
      return null;
    }
    return null;
  }
}

// ---- Redesigned multiplayer room creation page ---------------------------
// A self-drawn "operations console" page. Nothing here uses the original GUI
// atlas frames, nine-patches or UIButton styles: cards, fields, step buttons
// and the primary action are painted from primitives in a top-left design
// space that is uniformly fitted to the logical viewport.
const ROOM_DESIGN = { w: 1080, h: 620 };
// The map picker is a scrollable dialog in the same design space as the room
// page, so all hit tests and text keep scaling with the viewport.
const MAP_PICKER = {
  panel: { x: 278, y: 78, w: 524, h: 476 },
  close: { x: 752, y: 100, w: 32, h: 30 },
  list: { x: 300, y: 156, w: 472, h: 344 },
  rowH: 44,
};

function roomRoundPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

class RoomButton {
  constructor(metrics, rect, data, label, variant) {
    this.rect = rect;
    this.x = metrics.x(rect.x);
    this.y = metrics.y(rect.y);
    this.w = rect.w * metrics.s;
    this.h = rect.h * metrics.s;
    this.data = data;
    this.label = label || '';
    this.variant = variant || 'ghost';
    this.state = 0;
    this.enabled = true;
  }

  contains(px, py) {
    return this.enabled && px >= this.x && px < this.x + this.w
      && py >= this.y && py < this.y + this.h;
  }

  down(px, py) {
    if (!this.contains(px, py)) return false;
    if (this.state === 0 || this.state === 1) this.state = 2;
    return true;
  }

  move(px, py) {
    if (!this.enabled) return false;
    this.state = this.contains(px, py) ? (this.state === 2 ? 2 : 1) : 0;
    return this.state !== 0;
  }

  up(px, py) {
    if (!this.enabled) return false;
    const inside = this.contains(px, py);
    if (this.state === 2 && inside) this.state = 0;
    else this.state = inside ? 1 : 0;
    return this.state === 0 && inside;
  }

  reset() { if (this.enabled) this.state = 0; }
}

class HostSetupScreen extends SkirmishSetupScreen {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.title = tr('HostGameSetup', '创建房间');
    // Every official .world map is a valid multiplayer world: campaign,
    // skirmish, tutorial and the original testing scenario.
    this._mapOptions = ALL_MAPS.map(name => ({ kind: 'file', name, label: localizedMapName(name) }));
    this.setup.map = this._mapOptions[0];
    this.roomName = '';
    this.password = '';
    this.status = '';
    this.statusError = false;
    this.hosting = false;
    this.rows = [];
    this.m = null;
    this.buttons = [];
    this.mapPicker = false;
    this.mapPickerButtons = [];
    this.mapPickerScroll = 0;
    this.mapPickerMaxScroll = 0;
    this.mapPickerDragY = null;
    this.mapPickerDragged = false;
    if (ui && ui.w) this.layout(ui.w, ui.h);
  }

  // All official maps are hostable; the snapshot carries the full map module.
  mapOptions() { return this._mapOptions; }
  hasSavedGame() { return false; }

  enter() { this.layout(this.ui.w, this.ui.h); }

  // RoomButton hit tests use top-left design coordinates. While the map picker
  // is open it owns every tap so the page behind it cannot be hit by accident.
  allButtons() { return this.mapPicker ? this.mapPickerButtons : this.buttons; }

  inMapList(x, y) {
    const r = MAP_PICKER.list, m = this.m;
    if (!m) return false;
    return x >= m.x(r.x) && x < m.x(r.x + r.w)
      && y >= m.y(r.y) && y < m.y(r.y + r.h);
  }

  buildMapPickerButtons() {
    if (!this.m) return;
    const r = MAP_PICKER.list;
    const rows = this._mapOptions.map((option, index) => new RoomButton(this.m, {
      x: r.x + 4, y: r.y + index * MAP_PICKER.rowH, w: r.w - 18, h: MAP_PICKER.rowH - 4,
    }, { kind: 'map-pick', index }, ''));
    const close = new RoomButton(this.m, MAP_PICKER.close, { kind: 'map-picker-close' }, '×', 'small');
    // Last in hit order: a tap outside the dialog simply dismisses it.
    const dismiss = new RoomButton(this.m,
      { x: 0, y: 0, w: ROOM_DESIGN.w, h: ROOM_DESIGN.h }, { kind: 'map-picker-dismiss' }, '');
    this.mapPickerButtons = [close, ...rows, dismiss];
    this.mapPickerMaxScroll = Math.max(0, rows.length * MAP_PICKER.rowH - r.h);
    this.syncMapPickerButtons();
  }

  syncMapPickerButtons() {
    if (!this.m || !this.mapPickerButtons) return;
    const r = MAP_PICKER.list, scroll = this.mapPickerScroll || 0;
    for (const b of this.mapPickerButtons) {
      if (b.data.kind !== 'map-pick') continue;
      b.rect.y = r.y + b.data.index * MAP_PICKER.rowH - scroll;
      b.y = this.m.y(b.rect.y);
      b.enabled = b.rect.y + b.rect.h > r.y && b.rect.y < r.y + r.h;
    }
  }

  openMapPicker() {
    const index = this._mapOptions.indexOf(this.setup.map);
    this.mapPickerScroll = Math.max(0, Math.min(this.mapPickerMaxScroll,
      (index < 0 ? 0 : index) * MAP_PICKER.rowH - MAP_PICKER.list.h / 2));
    this.mapPicker = true;
    this.mapPickerDragY = null;
    this.mapPickerDragged = false;
    this.syncMapPickerButtons();
  }

  closeMapPicker() {
    this.mapPicker = false;
    this.mapPickerDragY = null;
    this.mapPickerDragged = false;
  }

  pointerDown(x, y) {
    if (this.mapPicker && this.inMapList(x, y)) {
      this.mapPickerDragY = y;
      this.mapPickerDragged = false;
    }
    return ScreenBase.prototype.pointerDown.call(this, x, y);
  }

  pointerMove(x, y) {
    if (this.mapPicker && this.mapPickerDragY !== null) {
      const dy = this.mapPickerDragY - y;
      if (Math.abs(dy) > 4) this.mapPickerDragged = true;
      if (this.mapPickerDragged) {
        this.mapPickerScroll = Math.max(0, Math.min(this.mapPickerMaxScroll, this.mapPickerScroll + dy));
        this.mapPickerDragY = y;
        this.syncMapPickerButtons();
      }
    }
    return ScreenBase.prototype.pointerMove.call(this, x, y);
  }

  pointerUp(x, y) {
    if (this.mapPicker && this.mapPickerDragY !== null && this.mapPickerDragged) this.suppressClick = true;
    this.mapPickerDragY = null;
    this.mapPickerDragged = false;
    return ScreenBase.prototype.pointerUp.call(this, x, y);
  }

  setStatus(text, isError) {
    this.status = String(text || '');
    this.statusError = !!isError;
  }

  layout(w, h) {
    const s = Math.max(0.4, Math.min((w - 48) / ROOM_DESIGN.w, (h - 40) / ROOM_DESIGN.h));
    const ox = (w - ROOM_DESIGN.w * s) / 2;
    const oy = (h - ROOM_DESIGN.h * s) / 2;
    this.m = { s, ox, oy, x: v => ox + v * s, y: v => oy + v * s };
    this.rows = this.setupDefs();
    const buttons = [];
    const add = (rect, data, label, variant) => {
      const b = new RoomButton(this.m, rect, data, label, variant);
      buttons.push(b);
      return b;
    };
    add({ x: 28, y: 22, w: 118, h: 42 }, { kind: 'back' }, '返回大厅', 'ghost');
    add({ x: 374, y: 190, w: 36, h: 36 }, { kind: 'room-name' }, '改', 'small');
    add({ x: 374, y: 264, w: 36, h: 36 }, { kind: 'room-password' }, '改', 'small');
    // Tapping the map field opens the scrollable map dialog.
    add({ x: 482, y: 190, w: 412, h: 36 }, { kind: 'map-picker' }, '');
    for (let i = 1; i < this.rows.length; i++) {
      const col = (i - 1) % 3;
      const row = Math.floor((i - 1) / 3);
      const x = 476 + col * 190;
      const y = 238 + row * 78;
      add({ x: x + 6, y: y + 36, w: 28, h: 26 }, { kind: 'prev', key: this.rows[i].key }, '-', 'small');
      add({ x: x + 144, y: y + 36, w: 28, h: 26 }, { kind: 'next', key: this.rows[i].key }, '+', 'small');
    }
    this.createButton = add({ x: 792, y: 512, w: 232, h: 68 },
      { kind: 'host-create' }, '创建房间', 'primary');
    this.buttons = buttons;
    this.buildMapPickerButtons();
  }

  // Design-space primitives. ui.text still owns glyph rendering (BMFont on
  // device, canvas fallback in tests); only the coordinate conversion is new.
  shape(x, y, w, h, r, fill, stroke, lineWidth) {
    const ctx = this.ui.ctx, m = this.m;
    roomRoundPath(ctx, m.x(x), m.y(y), w * m.s, h * m.s, r * m.s);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) {
      ctx.lineWidth = (lineWidth || 1) * m.s;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  label(value, x, y, options) {
    const ui = this.ui, opts = options || {}, m = this.m;
    const scale = (opts.scale || 1) * m.s;
    const cap = ui.font ? ui.font.capHeight : 17;
    const baseline = ui.h - (m.y(y) + cap * scale);
    const pass = Object.assign({}, opts, { scale, maxWidth: (opts.maxWidth || 0) * m.s });
    ui.text(value, m.x(x), baseline, pass);
  }

  card(x, y, w, h, accent) {
    this.shape(x, y, w, h, 14, 'rgba(13,22,34,0.95)', 'rgba(120,165,205,0.34)');
    this.shape(x, y, 4, h, 2, accent, null);
  }

  section(index, title, x, y) {
    this.shape(x, y, 32, 26, 7, 'rgba(79,209,232,0.14)', 'rgba(79,209,232,0.46)');
    this.label(index, x, y + 5, { align: 'center', maxWidth: 32, scale: 0.78, color: '#4fd1e8' });
    this.label(title, x + 42, y + 2, { scale: 1.05, color: '#e8f2ff' });
  }

  // Setup labels come from Java MessageFormat strings such as "玩家: {0}\\".
  // The compact grid shows the label and its value in separate lines.
  cleanRowLabel(label) {
    return String(label).replace(/\\+$/, '').replace(/\{0\}/g, '').replace(/[:：]\s*$/, '');
  }

  field(title, x, y, w, value, color) {
    this.label(title, x, y, { scale: 0.82, color: '#8ea7bf' });
    this.shape(x, y + 24, w, 36, 8, 'rgba(255,255,255,0.045)', 'rgba(120,165,205,0.22)');
    this.label(value, x + 12, y + 32, {
      maxWidth: w - 24, scale: 1, color: color || '#e8f2ff',
    });
  }

  drawButton(b) {
    const r = b.rect;
    const hover = b.state === 1 || b.state === 2;
    let fill = 'rgba(22,34,49,0.96)';
    let stroke = 'rgba(140,178,210,0.5)';
    let textColor = '#dce9f7';
    let scale = 0.92;
    if (b.variant === 'primary') {
      fill = hover && b.enabled ? '#ffd27a' : (b.enabled ? '#f5b642' : '#6d624b');
      stroke = '#ffe2aa';
      textColor = '#1b1407';
      scale = 1.2;
    } else if (b.variant === 'small') {
      fill = hover ? 'rgba(79,209,232,0.32)' : 'rgba(79,209,232,0.13)';
      stroke = 'rgba(79,209,232,0.5)';
      textColor = '#c8f4fb';
      scale = 1.05;
    } else if (hover) {
      fill = 'rgba(38,56,76,0.98)';
      stroke = 'rgba(79,209,232,0.72)';
    }
    this.shape(r.x, r.y, r.w, r.h, b.variant === 'primary' ? 12 : 8, fill, stroke);
    this.label(b.label, r.x, r.y + (r.h - 17 * scale) / 2, {
      maxWidth: r.w - 6, align: 'center', scale, color: textColor,
    });
  }

  draw(deltaMs) {
    const ui = this.ui, ctx = ui.ctx, m = this.m;
    this.drawBackground(deltaMs);
    ctx.save();
    ctx.fillStyle = 'rgba(4,9,16,0.84)';
    ctx.fillRect(0, 0, ui.w, ui.h);
    ctx.strokeStyle = 'rgba(90,130,170,0.08)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= ui.w; gx += 64) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, ui.h); ctx.stroke();
    }
    for (let gy = 0; gy <= ui.h; gy += 64) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(ui.w, gy); ctx.stroke();
    }
    ctx.restore();

    this.label('创建房间', 168, 24, { scale: 1.9, color: '#eef6ff', fx: 'title' });
    this.label('设置作战参数，创建后即可在大厅邀请队友', 170, 68,
      { scale: 0.85, color: '#8ea7bf' });
    this.shape(930, 28, 122, 34, 17, 'rgba(79,209,232,0.1)', 'rgba(79,209,232,0.42)');
    this.label('房间草稿', 946, 36, { scale: 0.85, color: '#4fd1e8' });

    this.card(28, 112, 410, 360, '#4fd1e8');
    this.section('01', '房间身份', 52, 128);
    this.field('房间名称', 52, 166, 314, this.roomName || tr('Default', '默认'));
    this.field('房间密码', 52, 240, 314, this.password ? '••••••' : tr('None', '无'),
      this.password ? '#f5d489' : '#8ea7bf');
    this.field('房间权限', 52, 314, 358,
      this.password ? '私密 · 需要密码' : '公开 · 无需密码', '#a9d7f0');
    const note = '房间名与密码在输入后即时保存；密码留空时任何玩家都可以加入。';
    ui.wrap(note, 358, { scale: 0.85 }).forEach((line, i) => {
      this.label(line, 52, 390 + i * 18, { maxWidth: 358, scale: 0.82, color: '#8ea7bf' });
    });
    this.shape(52, 430, 358, 26, 6, 'rgba(110,231,168,0.09)', 'rgba(110,231,168,0.3)');
    this.label('创建成功后自动进入等待大厅', 64, 436,
      { maxWidth: 334, scale: 0.8, color: '#6ee7a8' });

    this.card(458, 112, 594, 360, '#f5b642');
    this.section('02', '作战参数', 482, 128);
    const map = this.setup.map || this.rows[0].values[0];
    this.label('战场地图（点击选择）', 482, 170, { scale: 0.82, color: '#8ea7bf' });
    this.shape(482, 190, 412, 36, 8, 'rgba(245,182,66,0.08)', 'rgba(245,182,66,0.28)');
    this.label(map.label, 494, 198, { maxWidth: 330, scale: 1, color: '#ffd68a' });
    this.label('选', 862, 198, { scale: 0.9, color: '#ffd68a' });
    for (let i = 1; i < this.rows.length; i++) {
      const row = this.rows[i];
      const col = (i - 1) % 3;
      const line = Math.floor((i - 1) / 3);
      const x = 476 + col * 190;
      const y = 238 + line * 78;
      this.shape(x, y, 178, 68, 10, 'rgba(255,255,255,0.035)', 'rgba(120,165,205,0.2)');
      this.label(this.cleanRowLabel(row.label), x + 10, y + 8,
        { maxWidth: 158, scale: 0.72, color: '#8ea7bf' });
      const index = row.values.indexOf(this.setup[row.key]);
      const value = row.values[index < 0 ? 0 : index];
      this.label(row.display(value), x + 36, y + 35,
        { maxWidth: 106, align: 'center', scale: 0.88, color: '#e8f2ff' });
    }

    this.card(28, 492, 1024, 104, '#6ee7a8');
    this.label('即将创建', 52, 508, { scale: 0.8, color: '#8ea7bf' });
    const spec = this.createSpec();
    this.label(`${spec.slotCount} 人 / ${spec.teamCount} 队 / ${map.label}`, 52, 532,
      { maxWidth: 620, scale: 1.05, color: '#e8f2ff' });
    const status = this.status || '确认参数后点击创建房间，进入后可邀请队友';
    this.label(status, 52, 560, {
      maxWidth: 620, scale: 0.82, color: this.statusError ? '#ff6b6b' : '#8ea7bf',
    });
    this.createButton.label = this.hosting ? tr('CreatingRoom', '创建中...') : tr('CreateRoom', '创建房间');
    this.createButton.enabled = !this.hosting;
    for (const b of this.buttons) {
      if (b.data.kind !== 'map-picker') this.drawButton(b);
    }
    if (this.mapPicker) this.drawMapPicker();
  }

  // Scrollable map dialog: rows are drawn clipped to the list viewport, while
  // the RoomButtons are repositioned/shared so drag and tap use the same rects.
  drawMapPicker() {
    const ui = this.ui, ctx = ui.ctx, m = this.m, p = MAP_PICKER;
    ctx.save();
    ctx.fillStyle = 'rgba(2,6,12,0.78)';
    ctx.fillRect(0, 0, ui.w, ui.h);
    ctx.restore();

    this.card(p.panel.x, p.panel.y, p.panel.w, p.panel.h, '#4fd1e8');
    this.label('选择战场地图', p.panel.x + 24, p.panel.y + 20,
      { scale: 1.15, color: '#eef6ff' });
    this.label(`共 ${this._mapOptions.length} 张 · 上下滑动`, p.panel.x + 170, p.panel.y + 24,
      { scale: 0.78, color: '#8ea7bf' });

    const r = p.list;
    this.shape(r.x, r.y, r.w, r.h, 8, 'rgba(4,10,18,0.92)', 'rgba(120,165,205,0.3)');
    ui.clipped(m.x(r.x), ui.h - m.y(r.y + r.h), r.w * m.s, r.h * m.s, () => {
      this._mapOptions.forEach((option, i) => {
        const y = r.y + i * p.rowH - this.mapPickerScroll;
        if (y + p.rowH < r.y || y > r.y + r.h) return;
        const selected = option === this.setup.map;
        const x = r.x + 4, w = r.w - 18, h = p.rowH - 4;
        this.shape(x, y + 2, w, h, 7,
          selected ? 'rgba(245,182,66,0.22)' : 'rgba(255,255,255,0.035)',
          selected ? 'rgba(245,182,66,0.65)' : 'rgba(120,165,205,0.16)');
        this.label(option.label, x + 12, y + 24, {
          maxWidth: w - 24, scale: 0.95, color: selected ? '#ffd68a' : '#dce9f7',
        });
      });
    });

    const trackX = r.x + r.w + 6;
    this.shape(trackX, r.y, 6, r.h, 3, 'rgba(255,255,255,0.08)', null);
    const contentH = this._mapOptions.length * p.rowH;
    const thumbH = Math.max(28, r.h * r.h / Math.max(r.h, contentH));
    const thumbY = r.y + (r.h - thumbH) * (this.mapPickerScroll / Math.max(1, this.mapPickerMaxScroll));
    this.shape(trackX, thumbY, 6, thumbH, 3, 'rgba(79,209,232,0.65)', null);

    for (const b of this.mapPickerButtons) {
      if (b.data.kind === 'map-pick' || b.data.kind === 'map-picker-dismiss') continue;
      this.drawButton(b);
    }
  }

  editRoomInfo(focus) {
    const game = this.game;
    if (!game || !game.openTextInput) {
      this.setStatus(tr('KeyboardUnavailable', '无法打开输入法'), true);
      return;
    }
    const openPassword = () => game.openTextInput({
      prompt: tr('RoomPasswordOptional', '房间密码（可空）'), value: '',
      defaultValue: '', maxLength: 32,
      onConfirm: (p) => {
        this.password = p;
        this.setStatus(`${tr('RoomName', '房间名')}: ${this.roomName || tr('Default', '默认')}`);
      },
    });
    if (focus === 'password') { openPassword(); return; }
    game.openTextInput({
      prompt: tr('RoomName', '房间名'), value: this.roomName, defaultValue: '', maxLength: 32,
      onConfirm: (v) => {
        this.roomName = v;
        if (focus === 'name') {
          this.setStatus(`${tr('RoomName', '房间名')}: ${v || tr('Default', '默认')}`);
          return;
        }
        if (focus === 'password') { openPassword(); return; }
        openPassword();
      },
    });
  }

  createSpec() {
    const s = this.setup;
    const map = s.map || this._mapOptions[0];
    const slotCount = s.players || 2;
    // null = Default (map teams), 0 = None (free-for-all), n = slot % n camps.
    const teamCount = s.teams === 0 ? 0
      : (Number(s.teams) > 0 ? Math.min(s.teams, slotCount) : null);
    return {
      roomName: this.roomName || '', password: this.password || '',
      slotCount, teamCount, mapName: map.name,
      mapLabel: `${map.label}, ${slotCount} Players, ${teamCount == null ? 'Default' : teamCount} Teams`,
      setup: {
        nation: s.nation, players: s.players, teams: s.teams, view: s.view,
        commando: s.commando, money: s.money, income: s.income,
        timeLimit: s.timeLimit, difficulty: s.difficulty,
      },
    };
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'lobby';
    if (d.kind === 'host-create') {
      if (!this.hosting) hostRoom(this.game, this.createSpec(), this);
      return null;
    }
    if (d.kind === 'host-info' || d.kind === 'room-name' || d.kind === 'room-password') {
      const focus = d.kind === 'room-name' ? 'name'
        : d.kind === 'room-password' ? 'password' : null;
      this.editRoomInfo(focus);
      return null;
    }
    if (d.kind === 'map-picker') { this.openMapPicker(); return null; }
    if (d.kind === 'map-picker-close' || d.kind === 'map-picker-dismiss') {
      this.closeMapPicker();
      return null;
    }
    if (d.kind === 'map-pick') {
      const option = this._mapOptions[d.index];
      if (option) this.setup.map = option;
      this.closeMapPicker();
      return null;
    }
    if (d.kind === 'prev' || d.kind === 'next') {
      const row = this.rows.find(r => r.key === d.key);
      if (!row) return null;
      let i = row.values.indexOf(this.setup[d.key]);
      if (i < 0) i = 0;
      i = d.kind === 'next' ? Math.min(row.values.length - 1, i + 1) : Math.max(0, i - 1);
      this.setup[d.key] = row.values[i];
      return null;
    }
    return null;
  }
}

class OptionsScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('Options', '选项'));
    this.values = game && game.settings ? game.settings
      : { worldSpeed: 1, musicVolume: 0.7, sfxVolume: 0.7, showAI: false, audioEnabled: true };
    this.scrollOffset = 0;
    this.scrollMax = 0;
  }

  buildRows() {
    const defs = [
      { key: 'worldSpeed', label: '世界速度', values: [0.5, 1, 2] },
      { key: 'musicVolume', label: '音乐音量', values: [0, 0.25, 0.5, 0.75, 1] },
      { key: 'sfxVolume', label: '音效音量', values: [0, 0.25, 0.5, 0.75, 1] },
      { key: 'language', label: '语言', values: ['zh', 'en'] },
      { key: 'showAI', label: '显示 AI 调试', values: [false, true] },
      { key: 'renderDetails', label: '渲染细节', values: [false, true] },
      // Locked to the device maximum: any lower preset would reintroduce the
      // system upscale blur that made high-DPI phones look soft.
      { key: 'renderQuality', label: '画面精度', values: ['high'] },
      { key: 'showTutorial', label: '显示教程', values: [false, true] },
      { key: 'statistics', label: '统计面板', values: [false, true] },
      { key: 'touchScroll', label: '触摸滚屏', values: [false, true] },
      { key: 'typingEnabled', label: '输入中提示', values: [false, true] },
      { key: 'audioEnabled', label: '音频', values: [false, true] },
    ];
    // Like the original ScrollPane + ListBox layout: wide panels hold two
    // columns of list boxes, narrow ones scroll the single column inside the
    // dialog viewport.
    const rowH = 44;
    const cols = this.inner.w >= 620 ? 2 : 1;
    const perCol = Math.ceil(defs.length / cols);
    const usable = Math.max(rowH, this.inner.h - 70);
    const pitch = Math.min(58, Math.max(rowH, Math.floor(usable / perCol)));
    const colW = this.inner.w / cols;
    const top = this.inner.y + this.inner.h - 62 - Math.max(0, (usable - perCol * pitch) / 2);
    this.scrollMax = Math.max(0, perCol * pitch - usable);
    this.scrollOffset = Math.max(-this.scrollMax, Math.min(0, this.scrollOffset || 0));
    this.rows = defs.map((def, i) => {
      const x = this.inner.x + Math.floor(i / perCol) * colW + 5;
      const baseY = top - (i % perCol) * pitch;
      return {
        ...def,
        y: baseY + this.scrollOffset,
        baseY,
        prev: new UIButton(x, baseY, FRAMES.listBoxSelection, '', { kind: 'prev', key: def.key }),
        next: new UIButton(x + colW - FRAMES.listBoxSelection.w - 10, baseY, FRAMES.listBoxSelection, '', { kind: 'next', key: def.key }),
      };
    });
    for (const row of this.rows) this.buttons.push(row.prev, row.next);
    this.syncButtons();
  }

  syncButtons() {
    for (const row of this.rows) {
      row.y = row.baseY + this.scrollOffset;
      row.prev.y = row.y;
      row.next.y = row.y;
    }
  }

  allButtons() { return viewportButtons(this.buttons, this.inner, { prev: 1, next: 1 }); }

  inList(x, y) {
    const by = this.ui.h - y;
    return x >= this.inner.x && x < this.inner.x + this.inner.w && by >= this.inner.y && by < this.inner.y + this.inner.h;
  }

  pointerDown(x, y) {
    if (super.pointerDown(x, y)) return true;
    if (this.inList(x, y)) { this.dragStartY = y; this.dragMoved = false; return true; }
    return false;
  }

  pointerMove(x, y) {
    const over = super.pointerMove(x, y);
    if (this.dragStartY !== null) {
      const dy = this.dragStartY - y;
      if (Math.abs(dy) > 4) this.dragMoved = true;
      if (this.dragMoved) {
        this.scrollOffset = Math.max(-this.scrollMax, Math.min(0, this.scrollOffset - dy));
        this.dragStartY = y;
        this.syncButtons();
        return true;
      }
    }
    return over;
  }

  pointerUp(x, y) {
    if (this.dragStartY !== null && this.dragMoved) this.suppressClick = true;
    this.dragStartY = null;
    this.dragMoved = false;
    return super.pointerUp(x, y);
  }

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    ui.text(this.title, this.inner.x + 5, this.inner.y + this.inner.h - 12, {
      maxWidth: this.inner.w - 10, color: COLORS.panelTitle, fx: 'title',
    });
    this.syncButtons();
    ui.clipped(this.inner.x, this.inner.y, this.inner.w, this.inner.h - 30, () => {
      this.drawRows();
      for (const b of this.buttons) if (b !== this.back) ui.drawButton(b);
    });
    // The option rows scroll under the bottom-right corner; the back frame
    // and button are drawn last so they stay visible.
    drawBack(ui, this);
  }

  drawRows() {
    const ui = this.ui;
    for (const row of this.rows) {
      const value = this.values[row.key];
      const text = typeof value === 'boolean' ? (value ? '开' : '关')
        : row.key === 'worldSpeed' ? value + 'x'
          : (row.key === 'musicVolume' || row.key === 'sfxVolume') ? Math.round(value * 100) + '%'
            : row.key === 'renderQuality' ? (QUALITY_LABELS[value] || String(value))
              : String(value);
      ui.text(row.label + ': ' + text, row.prev.x + row.prev.w, row.y + 14, {
        maxWidth: row.next.x - row.prev.x - row.prev.w,
        align: 'center', color: COLORS.listText,
      });
    }
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'menu';
    if (d.kind !== 'prev' && d.kind !== 'next') return null;
    const row = this.rows.find(r => r.key === d.key);
    if (!row) return null;
    let i = row.values.indexOf(this.values[d.key]);
    if (i < 0) i = 0;
    i = d.kind === 'next'
      ? Math.min(row.values.length - 1, i + 1)
      : Math.max(0, i - 1);
    const value = row.values[i];
    if (this.game && this.game.setSetting) this.game.setSetting(d.key, value);
    else this.values[d.key] = value;
    return null;
  }
}

class ManualScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('Manual', '游戏教程'));
  }

  drawRows() {
    const ui = this.ui;
    const lines = [
      '左键/轻点：选择单位或建筑',
      '右键/点地面：移动、攻击、占领',
      '拖动：平移地图；双指缩放',
      '点编队栏左侧「框选」：拖动框选多个单位，完成后自动恢复平移',
      '选中基地后可生产单位；资源随时间增长',
      '将官阵亡会导致其部队毁灭',
    ];
    lines.forEach((line, i) => {
      ui.text(line, this.inner.x + 12, this.inner.y + this.inner.h - 80 - i * 34, {
        maxWidth: this.inner.w - 24, color: COLORS.white,
      });
    });
  }
}

class CreditsScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('Credits', '制作人员'));
  }

  drawRows() {
    const ui = this.ui;
    const lines = [
      'Desert Stormfront',
      'Copyright © 2012 by Noble Master LLC',
      'Original Java/libGDX edition',
      'WeChat Mini Game port: behavior-faithful recreation',
    ];
    lines.forEach((line, i) => {
      ui.text(line, this.inner.x + 12, this.inner.y + this.inner.h - 80 - i * 34, {
        maxWidth: this.inner.w - 24, color: COLORS.white,
      });
    });
  }
}

// PlayTutorialETC confirmation dialog before TutorialGameMode.createStartWorld().
class TutorialConfirmScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('Tutorial', '游戏教程'));
  }

  buildRows() {
    this.buttons.push(new UIButton(
      this.inner.x + (this.inner.w - FRAMES.menuButton.w) / 2,
      this.inner.y + 20, FRAMES.menuButton, tr('Start', '开始'), { kind: 'tutorialStart' },
    ));
  }

  drawRows() {
    this.ui.text(tr('PlayTutorialETC', '是否开始游戏教程？'),
      this.inner.x + 12, this.inner.y + this.inner.h - 90, {
        maxWidth: this.inner.w - 24, color: COLORS.white,
      });
  }

  onButton(button) {
    if (button.data.kind === 'back') return 'menu';
    if (button.data.kind === 'tutorialStart' && this.game && this.game.startTutorial()) return 'playing';
    return null;
  }
}

class LoadGameScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('LoadGame', '读取游戏'));
  }

  // SaveGameStore is read on access: sessions may be created or deleted while
  // the screen object is alive.
  get saveSlots() { return this.game && this.game.saveStore ? this.game.saveStore.slots() : []; }
  get saveInfo() { return this.saveSlots[0] || null; }

  refreshSlots() { if (this.metrics) this.layout(this.ui.w, this.ui.h); }

  buildRows() {
    this.saveSlots.forEach((slot, i) => {
      this.buttons.push(new UIButton(
        this.inner.x + (this.inner.w - FRAMES.menuButton.w) / 2,
        this.inner.y + 20 + i * 58, FRAMES.menuButton,
        tr('Load', '读取'), { kind: 'load', slot: slot.session },
      ));
    });
  }

  drawRows() {
    if (!this.saveSlots || this.saveSlots.length === 0) {
      this.ui.text(tr('NoSavedGames', '暂无存档'), this.inner.x + 12, this.inner.y + this.inner.h - 80, {
        maxWidth: this.inner.w - 24, color: COLORS.caption,
      });
      return;
    }
    this.saveSlots.forEach((info, i) => {
      const y = this.inner.y + 20 + i * 58;
      this.ui.text(String(info.name), this.inner.x + 12, y + 60, {
        maxWidth: this.inner.w - 24, color: COLORS.white,
      });
      this.ui.text(tr('GameTime', '游戏时间') + ': ' + Math.floor(info.time) + 's',
        this.inner.x + 12, y + 40, {
          maxWidth: this.inner.w - 24, color: COLORS.caption,
        });
    });
  }

  onButton(button) {
    if (button.data.kind === 'back') return 'menu';
    if (button.data.kind === 'load') {
      const slot = button.data.slot !== undefined ? button.data.slot
        : (this.saveInfo ? this.saveInfo.session : undefined);
      if (this.game && this.game.loadSavedWorld(slot)) return 'playing';
    }
    return null;
  }
}

function createScreens(ui, background, game) {
  // Boot/account stages keep the loading artwork behind them; only the
  // in-game screens use the scrolling menu/map background.
  const bootBackground = new LoadingBackdrop(game);
  return {
    loading: new LoadingStageScreen(ui, bootBackground, game),
    splash: new SplashScreen(ui, background, game),
    account: new AccountMenuScreen(ui, bootBackground, game),
    menu: new MainMenuScreen(ui, background, game),
    login: new LoginScreen(ui, bootBackground, game, 'login'),
    register: new LoginScreen(ui, bootBackground, game, 'register'),
    lobby: new LobbyScreen(ui, background, game),
    hostSetup: new HostSetupScreen(ui, background, game),
    campaign: new CampaignScreen(ui, background, game),
    skirmish: new SkirmishSetupScreen(ui, background, game),
    options: new OptionsScreen(ui, background, game),
    manual: new ManualScreen(ui, background, game),
    credits: new CreditsScreen(ui, background, game),
    load: new LoadGameScreen(ui, background, game),
    tutorial: new TutorialConfirmScreen(ui, background, game),
  };
}

module.exports = {
  LoadingStageScreen, SplashScreen, AccountMenuScreen, MainMenuScreen, LoginScreen, LobbyScreen, CampaignScreen,
  SkirmishSetupScreen, HostSetupScreen, OptionsScreen, ManualScreen, CreditsScreen, LoadGameScreen, TutorialConfirmScreen,
  createScreens, menuMetrics, scrollRect,
};
