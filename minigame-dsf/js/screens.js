// Original menu screens ported to Canvas 2D. All layout values come from
// MainMenuScreen.java, MultiplayerLobbyScreen.java, CampaignScreen.java and
// BaseMenuScreen.java; coordinates remain bottom-left until drawing.
const { UIButton } = require('./ui.js');
const { COLORS, FRAMES, MENU_BG, DIALOG_INSETS, LAYOUT, HUD_STYLES } = require('./ui-config.js');
const msg = require('./i18n.js');
const { MISSIONS, CAMPAIGN_STORY, CAMPAIGN_COMPLETE_TEXT, DIFFICULTIES, SKIRMISH_MAPS, CAMPAIGN_MAPS } = require('./content.js');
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

function localizedMapName(name) {
  let text = parseWorld(MAPS[name]).name || name;
  text = text.replace('Map-', '');
  text = text.replace('Supremacy', tr('Supremacy', '权力之争'));
  text = text.replace('Flag Battle', tr('FlagBattle', '夺旗战'));
  return text;
}
const SKIRMISH_MAP_OPTIONS = [
  ...SKIRMISH_MAPS.map(name => ({ kind: 'file', name, label: localizedMapName(name) })),
  ...RANDOM_SCENARIOS.flatMap((scenario) => RANDOM_MAP_SIZES.map((size) => {
    const kind = scenario === 'flag' ? tr('FlagBattle', '夺旗战')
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

function makeBackButton(w, label) {
  const panel = backFrame(w);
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

  toast(text) { this.ui.showToast(text, Date.now()); }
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

class MainMenuScreen extends ScreenBase {
  constructor(ui, background, game) { super(ui, background, game); }

  layout(w, h) {
    const m = menuMetrics(w, h);
    this.metrics = m;
    const itemCount = LAYOUT.menuItemCount;
    let gap = (h - itemCount * LAYOUT.menuItemH) / (itemCount - 1);
    if (gap > 12) gap = 12;
    if (gap < 0) gap = 0;
    const step = gap + LAYOUT.menuItemH;
    const firstY = (h - itemCount * LAYOUT.menuItemH - (itemCount - 1) * gap) / 3;
    // The button stack hangs on the wooden divider. Like the original
    // landscape menu it is right-anchored, and the statistics panel is placed
    // relative to it below so both move together.
    const itemX = m.contentX + m.contentW - LAYOUT.menuItemW - 30;
    this.items = [];
    this.buttons = [];
    const keys = ['Tutorial', 'Campaign', 'Skirmish', 'Multiplayer', 'Options'];
    for (let i = 0; i < itemCount; i++) {
      const y = firstY + (itemCount - 1 - i) * step;
      const bx = itemX + 19;
      const by = y + 12;
      const style = i === 0 ? FRAMES.mainMenuTutorialButton : FRAMES.mainMenuButton;
      this.items.push({ x: itemX, y, key: keys[i] });
      const menuButton = new UIButton(bx, by, style, tr(keys[i]), { kind: 'menu', index: i });
      menuButton.textColor = COLORS.black;
      this.buttons.push(menuButton);
    }
    // items[0] is the top button, items[count-1] the bottom one (bottom-left y).
    const columnBottom = this.items[itemCount - 1].y;
    const columnTop = this.items[0].y + LAYOUT.menuItemH;
    this.stats = {
      x: itemX - 230 - 25 - 25 - 20 - m.i4,
      y: Math.max(columnBottom, 100),
      w: 280,
      h: 0,
    };
    this.stats.h = columnTop - this.stats.y;
    // One continuous post running down from the top of the screen, with a
    // framed panel in every gap (and above/below the stack).
    this.divider = {
      x: itemX + 83,
      y: columnTop,
      h: h - columnTop,
      endY: columnTop,
      segments: [],
    };
    for (let i = 0; i < itemCount; i++) {
      this.divider.segments.push({ y: this.items[i].y + LAYOUT.menuItemH, h: gap });
    }
    this.divider.segments.push({ y: columnBottom - gap, h: gap });
    this.back = new UIButton(m.leftX + 19, 30, FRAMES.backButton, tr('Exit', '退出'), { kind: 'exit' });
    this.buttons.push(this.back);
    this.buttons.push(new UIButton(m.leftX + 180 + 19, 30, FRAMES.manualButton, '', { kind: 'manual' }));
    this.buttons.push(new UIButton(m.leftX + 270 + 19, 30, FRAMES.creditsButton, '', { kind: 'credits' }));
    // Account entry: the login gate can be skipped offline, so it stays
    // reachable from the menu (LoginScreen's "offline entry" is not a dead end).
    this.buttons.push(new UIButton(m.leftX + 350, 30, FRAMES.backButton,
      tr('Account', '账号'), { kind: 'account' }));
  }

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    const gui = ui.gui;
    const m = this.metrics;

    ui.drawRegion(gui, FRAMES.dividerLine, this.divider.x, this.divider.y, FRAMES.dividerLine.w, this.divider.h);
    for (const seg of this.divider.segments) {
      const half = seg.h / 2;
      ui.drawRegion(gui, FRAMES.dividerLine, this.divider.x, seg.y, FRAMES.dividerLine.w, half);
      ui.drawRegion(gui, FRAMES.dividerEnd, this.divider.x, seg.y + half, FRAMES.dividerEnd.w, half);
    }
    ui.drawRegion(gui, FRAMES.dividerEnd, this.divider.x, this.divider.endY, FRAMES.dividerEnd.w, FRAMES.dividerEnd.h);

    ui.ninePatch(FRAMES.menuPanel, this.stats.x, this.stats.y, this.stats.w, this.stats.h);
    const sx = this.stats.x + 25;
    const sw = 230;
    ui.text('STATISTICS', sx, this.stats.y + this.stats.h - 30, {
      maxWidth: sw, align: 'center', color: COLORS.panelTitle, fx: 'title',
    });
    // One row per statistic: caption on the left, value(s) on the same line on
    // the right, divider below. Rows are kept bottom-up so the panel reads
    // top-down (high score first) like the original.
    const career = (this.game && this.game.campaign && this.game.campaign.getCareerStats())
      || { basesCaptured: 0, basesLost: 0, damageInflicted: 0, damageReceived: 0, destroyedUnits: 0, lostUnits: 0 };
    const highScore = this.game && this.game.campaign ? this.game.campaign.getHighScore() : 0;
    const rows = [
      [tr('BasesCapturedLost', '失守的基地数'), String(career.basesCaptured), String(career.basesLost), COLORS.green],
      [tr('DamageInflicedSustained', '所遭受的损坏'), String(career.damageInflicted), String(career.damageReceived), COLORS.green],
      [tr('UnitsDestroyedLost', '损毁数量'), String(career.destroyedUnits), String(career.lostUnits), COLORS.green],
      [tr('HoursPlayed', '已玩时间（小时)'), null, '0', COLORS.white],
      [tr('CampaignHighScore', '最高得分'), null, String(highScore), COLORS.white],
    ];
    const rowGap = (this.stats.h - 110) / rows.length;
    const baseY = this.stats.y + 45;
    rows.forEach((row, i) => {
      const y = baseY + i * rowGap;
      ui.drawRegion(gui, FRAMES.statsLine, sx, y - 20, sw, FRAMES.statsLine.h);
      ui.text(row[0], sx, y, { color: COLORS.caption });
      if (row[1] !== null) {
        ui.text(row[1], sx, y, { maxWidth: sw - 48, align: 'right', color: row[3] });
        ui.text(row[2], sx, y, { maxWidth: sw, align: 'right', color: COLORS.red });
      } else {
        ui.text(row[2], sx, y, { maxWidth: sw, align: 'right', color: row[3] });
      }
    });

    for (const item of this.items) {
      ui.drawRegion(gui, FRAMES.mainMenuBase, item.x, item.y, FRAMES.mainMenuBase.w, FRAMES.mainMenuBase.h);
    }
    ui.drawRegion(gui, FRAMES.backPanel, m.leftX, this.back.y - 12, FRAMES.backPanel.w, FRAMES.backPanel.h);
    for (const b of this.buttons) {
      if (b.data.kind === 'manual' || b.data.kind === 'credits') {
        ui.drawRegion(gui, FRAMES.manualPanel, b.x - 19, b.y - 12, FRAMES.manualPanel.w, FRAMES.manualPanel.h);
      }
      ui.drawButton(b);
    }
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
    if (d.kind === 'account') return 'login';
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

// LoginScreen.java / LoginGate.java equivalent: an in-game account gate that
// works on PC and phone alike (the official Windows launcher cannot exist in a
// mini game). Offline entry is always available, and a successful login goes
// straight to the menu; registration logs in once more (register returns 201
// without a token, exactly like /api/auth/register).
class LoginScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.fields = { username: '', password: '', confirm: '' };
    this.mode = 'login';
    this.status = '';
    this.busy = false;
    this.remember = true;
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
    this.modeButton = make(tr('CreateAccount', '创建账号'), 'authMode');
    this.offlineButton = make(tr('PlayOffline', '离线进入'), 'offline');
    this.rememberButton = make('', 'remember', checkboxStyle(this.remember));
    const back = makeBackButton(w, tr('Back', '返回'));
    this.backPanel = back.panel;
    this.back = back.button;
    this.buttons = [this.back, this.fieldButtons.username, this.fieldButtons.password,
      this.fieldButtons.confirm, this.submit, this.modeButton, this.offlineButton,
      this.rememberButton];
    this.syncFields();
  }

  hintText() {
    const session = this.game && this.game.auth ? this.game.auth.session : null;
    return this.busy ? tr('SigningIn', '正在连接服务器...')
      : (this.status || (session && session.isLoggedIn()
        ? `${tr('SignedInAs', '已登录: ')}${session.username}`
        // Fullwidth punctuation has no glyph in font_default_zh.fnt; keep ASCII.
        : tr('LoginHint', '登录后可创建/加入房间, 离线进入仍可玩单人内容')));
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

    // drawBack owns the bottom-right corner on every BaseMenuScreen: keep the
    // action row clear of it on narrow landscape phones.
    const rowW = this.backPanel
      ? Math.min(this.contentW, this.backPanel.x - this.contentX - 12) : this.contentW;
    const bw = Math.max(80, Math.min(192, (rowW - 20) / 3));
    for (const [i, b] of [this.submit, this.modeButton, this.offlineButton].entries()) {
      b.x = this.contentX + i * (bw + 10);
      b.y = start;
      b.w = bw;
      b.h = bh;
      centreLabel(b);
    }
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
    this.modeButton.label = this.mode === 'register' ? tr('BackToLogin', '返回登录') : tr('CreateAccount', '创建账号');
    this.rememberButton.style = checkboxStyle(this.remember);
    this.layoutForm();
  }

  setStatus(text) { this.status = String(text || ''); }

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
    ui.text(tr('AccountLogin', '账号登录 / 注册'), inner.x, head.titleY,
      { color: COLORS.white, fx: 'title', maxWidth: inner.w });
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
    this.game.openTextInput({
      prompt: captions[key], value: this.fields[key], defaultValue: '',
      maxLength: key === 'username' ? 32 : 64,
      onConfirm: (v) => { this.fields[key] = v; this.syncFields(); },
    });
  }

  fail(text) { this.busy = false; this.status = String(text || tr('LoginFailed', '操作失败')); }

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
    if (d.kind === 'back') return 'menu';
    if (d.kind.slice(0, 6) === 'field-') { this.editField(d.kind.slice(6)); return null; }
    if (d.kind === 'authMode') {
      this.mode = this.mode === 'register' ? 'login' : 'register';
      this.status = '';
      this.syncFields();
      return null;
    }
    if (d.kind === 'remember') {
      this.remember = !this.remember;
      if (this.game && this.game.auth) this.game.auth.session.rememberLogin = this.remember;
      return null;
    }
    if (d.kind === 'offline') {
      // LoginScreen: "offline entry" sets multiplayer_skip_login.
      if (this.game && this.game.setSetting) this.game.setSetting('multiplayer_skip_login', true);
      return 'menu';
    }
    if (d.kind === 'submit') { this.submitAsync(); return null; }
    return null;
  }
}

class LobbyScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.rooms = [];
    this.status = '';
    this.roomInfo = null;
    this.roomState = null;
    this.hostSpec = { roomName: '', password: '', slotCount: 2, mapIndex: 0 };
  }

  setRooms(rooms) {
    this.rooms = rooms || [];
    this.scrollMax = Math.max(0, (this.rooms.length + 1) * LAYOUT.listRowH - this.inner.h);
    this.scrollOffset = Math.max(-this.scrollMax, Math.min(0, this.scrollOffset || 0));
    this.syncButtons();
  }

  setStatus(text) { this.status = String(text || ''); }
  setRoomDetail(room) { this.roomInfo = room; }
  setRoomState(state) { this.roomState = state; }

  layout(w, h) {
    const m = menuMetrics(w, h);
    // Reserve a bottom strip for the directory/host controls; drawBack owns the
    // bottom-right corner (same anchor as every other BaseMenuScreen).
    const s = scrollRect(m, h, 120);
    this.metrics = m;
    this.panel = s.panel;
    this.inner = s.inner;
    this.scrollOffset = 0;
    this.scrollMax = Math.max(0, LAYOUT.lobbyRows * LAYOUT.listRowH - s.inner.h);
    const back = makeBackButton(w, tr('Back', '返回'));
    this.backPanel = back.panel;
    this.back = back.button;
    const mk = (x, label, kind) => new UIButton(x, 24, FRAMES.backButton, label, { kind });
    this.controls = [
      mk(s.panel.x, tr('QuickMatch', '快速加入'), 'quick'),
      mk(s.panel.x + 130, tr('Refresh', '刷新'), 'refresh'),
      mk(s.panel.x + 260, tr('Ready', '就绪'), 'ready'),
      mk(s.panel.x + 390, tr('RoomSetup', '房间设置'), 'hostName'),
      mk(s.panel.x + 520, tr('Kick', '踢人'), 'kick'),
      mk(s.panel.x + 650, tr('CloseRoom', '关闭房间'), 'close'),
    ];
    // The back button comes first so it wins hit testing over a room row that
    // scrolls beneath the bottom-right corner.
    this.buttons = [this.back, ...this.controls];
    for (let i = 0; i < LAYOUT.lobbyRows; i++) {
      const style = i === 0 ? FRAMES.lobbyHost : FRAMES.lobbyRoom;
      this.buttons.push(new UIButton(s.inner.x + 5, s.inner.y + 5, style, '', { kind: i === 0 ? 'host' : 'room', row: i }));
    }
    this.syncButtons();
  }

  syncButtons() {
    for (const b of this.buttons) {
      if (b.data.kind === 'host' || b.data.kind === 'room') {
        b.y = this.inner.y + this.inner.h - 5 - LAYOUT.listRowH - b.data.row * LAYOUT.listRowH + this.scrollOffset;
      }
    }
  }

  allButtons() { return viewportButtons(this.buttons, this.inner, { host: 1, room: 1 }); }

  inList(x, y) {
    const ui = this.ui;
    const by = ui.h - y;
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

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    this.syncButtons();

    ui.clipped(this.inner.x, this.inner.y, this.inner.w, this.inner.h, () => {
      for (const b of this.buttons) {
        if (b.data.kind === 'back') continue;
        const row = b.data.row;
        if (row > this.rooms.length) continue;
        if (b.y + b.h < this.inner.y || b.y > this.inner.y + this.inner.h) continue;
        ui.ninePatch(FRAMES.rowPanel, this.inner.x, b.y, this.inner.w, LAYOUT.listRowH - 5);
        ui.drawButton(b);
        const tx = this.inner.x + 74;
        if (row === 0) {
          ui.text(tr('HostAGame', '创建一个游戏服务器'), tx, b.y + 2, { color: COLORS.white });
          ui.text(tr('HostingNeedsLocalServer', '将通过房间服务建立对局'), tx, b.y + 25, { color: COLORS.caption, maxWidth: this.inner.w - 74 });
        } else {
          const room = this.rooms[row - 1];
          // MultiplayerLobbyScreen: "4|" is the version prefix, the rest of the
          // label carries map, players, teams and platform.
          const detail = String(room.label || '').split('|').pop();
          const m = /(\d+)\s*\/\s*(\d+)\s*Players/.exec(detail);
          const free = m ? Number(m[2]) - Number(m[1]) : 1;
          const kind = room.portOpen === false ? tr('ClosedGame', '不可接入')
            : (free > 0 ? tr('InternetGame', '网络游戏') : tr('FullGame', '已满'));
          ui.text(`${room.title}${room.locked ? ' [P]' : ''}`, tx, b.y + 2,
            { color: COLORS.white, maxWidth: this.inner.w - 160 });
          ui.text(`${kind} · ${detail}`, tx, b.y + 25,
            { color: COLORS.caption, maxWidth: this.inner.w - 74 });
        }
      }
    });
    // Directory status + roster strip in the reserved bottom area.
    const st = this.roomState;
    const names = st && st.names ? st.names.filter(Boolean) : [];
    const roster = names.length ? `${tr('Players', '玩家')}: ${names.join(' / ')}` : tr('WaitingForPlayers', '等待玩家...');
    const channel = st ? `${st.state} (${st.connected})` : tr('Offline', '离线');
    ui.text(`${channel} · ${roster}`, this.panel.x, 104,
      { color: COLORS.white, maxWidth: this.panel.w - 180 });
    ui.text(this.status || (this.rooms.length
      ? `${this.rooms.length} ${tr('GamesAvailable', '个可加入的游戏')}`
      : tr('ScanningGames', '正在搜索游戏...')),
    this.panel.x, 80, { color: COLORS.caption, maxWidth: this.panel.w - 180 });
    for (const b of this.controls) ui.drawButton(b);
    // Drawn last: the room-list rows scroll under this corner and must not
    // cover the way back to the main menu.
    drawBack(ui, this);
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'menu';
    const session = this.game && this.game.ensureMultiplayer ? this.game.ensureMultiplayer() : null;
    if (!session) return null;
    if (!session.client.isConnected()) session.connect(null);
    if (d.kind === 'host') {
      const maps = SKIRMISH_MAPS;
      const spec = {
        roomName: this.hostSpec.roomName || '', password: this.hostSpec.password,
        slotCount: this.hostSpec.slotCount, teamCount: 2,
        mapName: maps[this.hostSpec.mapIndex % maps.length],
      };
      session.host(spec);
      this.setStatus(tr('CreatingRoom', '正在创建房间...'));
      return null;
    }
    if (d.kind === 'room') {
      const room = this.rooms[d.row - 1];
      if (!room) return null;
      this.joinRoom(session, room);
      return 'playing';
    }
    if (d.kind === 'quick') {
      // Quick match = first WAITING directory entry with a free seat, the same
      // "browse and join" matching the original lobby screen offers.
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
    if (d.kind === 'hostName') { this.editHostSpec(); return null; }
    if (d.kind === 'kick') {
      const st = this.roomState || {};
      const names = (st.names || []).filter(Boolean);
      const victim = names.find(n => n !== st.username);
      if (victim) session.admin('KICK', { uid: victim });
      else this.setStatus(tr('NoKickTarget', '没有可踢出的玩家'));
      return null;
    }
    if (d.kind === 'close') { session.admin('CLOSE'); return null; }
    return null;
  }

  freeRoom() {
    return this.rooms.find((r) => {
      const m = /(\d+)\s*\/\s*(\d+)\s*Players/.exec(String(r.label || '').split('|').pop());
      return r.portOpen !== false && (!m || Number(m[1]) < Number(m[2]));
    });
  }

  joinRoom(session, room) {
    // A locked room asks for its password through the platform keyboard,
    // mirroring POST /api/cloud-room/join {roomId, password}.
    if (!room.locked) { session.join(room); return; }
    if (!this.game || !this.game.openTextInput) { session.join(room); return; }
    this.game.openTextInput({
      prompt: tr('RoomPassword', '房间密码'), value: '', defaultValue: '', maxLength: 32,
      onConfirm: (v) => session.join(room, v),
    });
  }

  editHostSpec() {
    if (!this.game || !this.game.openTextInput) return;
    this.game.openTextInput({
      prompt: tr('RoomName', '房间名'), value: this.hostSpec.roomName,
      defaultValue: '', maxLength: 32,
      onConfirm: (v) => {
        this.hostSpec.roomName = v;
        this.setStatus(`${tr('RoomName', '房间名')}: ${v || tr('Default', '默认')}`);
        this.game.openTextInput({
          prompt: tr('RoomPasswordOptional', '房间密码（可空）'), value: '',
          defaultValue: '', maxLength: 32,
          onConfirm: (p) => {
            this.hostSpec.password = p;
            this.hostSpec.slotCount = this.hostSpec.slotCount >= 8 ? 2 : this.hostSpec.slotCount + 2;
            this.setStatus(`${tr('RoomSetup', '房间设置')}: ${this.hostSpec.slotCount} ${tr('Slots', '席')}`);
          },
        });
      },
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
    if (this.metrics) this.buildStepButtons();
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
    const back = makeBackButton(this.layoutW || ui.w, tr('Back', '返回'));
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
    // The mission rows scroll under the bottom-right corner; keep the back
    // control above them while any modal dialog still draws on top.
    drawBack(ui, this);
    this.drawDialog();
  }

  startMission(number) {
    const game = this.game;
    if (!game) return null;
    const progress = game.campaign;
    const mapName = progress ? progress.selectMission(number) : (MISSIONS[number - 1] || {}).map;
    if (!mapName) return null;
    if (game.startSession) return game.startSession('campaign', mapName) ? 'playing' : null;
    if (game.loadMap) return game.loadMap(mapName) ? 'playing' : null;
    return null;
  }

  resumeMission() {
    return this.game && this.game.loadSavedWorld('campaign') ? 'playing' : null;
  }

  resetCampaign() {
    if (this.game && this.game.campaign) this.game.campaign.resetCampaign();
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
      if (this.game && this.game.campaign) this.game.campaign.startCampaign(this.difficulty);
      this.step = 2; this.scrollOffset = 0; this.buildStepButtons(); return null;
    }
    if (d.kind === 'diffPrev' || d.kind === 'diffNext') {
      const next = d.kind === 'diffPrev'
        ? Math.max(0, this.difficulty - 1)
        : Math.min(this.difficultyNames.length - 1, this.difficulty + 1);
      if (next === this.difficulty) return null;
      this.difficulty = next;
      // The started campaign's difficulty list calls startCampaign immediately.
      if (this.step === 2 && this.game && this.game.campaign) this.game.campaign.startCampaign(this.difficulty);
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
    const s = scrollRect(m, h, 70);
    this.metrics = m;
    this.panel = s.panel;
    this.inner = s.inner;
    const back = makeBackButton(w, tr('Back', '返回'));
    this.backPanel = back.panel;
    this.back = back.button;
    this.buttons = [this.back];
    this.buildRows();
    this.buildDialogButtons();
  }

  buildRows() {
    this.rows = [];
    if (this.hasSavedGame() && !this.dialog) {
      const y = this.inner.y + this.inner.h - 70;
      this.existing = [
        new UIButton(this.inner.x + 5, y, FRAMES.menuButton, tr('Continue', '继续'), { kind: 'continue' }),
        new UIButton(this.inner.x + this.inner.w - FRAMES.menuButton.w - 5, y, FRAMES.menuButton, tr('Delete', '删除'), { kind: 'delete' }),
      ];
      this.buttons.push(...this.existing);
      this.scrollMax = 0;
      return;
    }
    this.existing = null;
    const def = [
      { key: 'map', label: tr('Map', '地图'), values: SKIRMISH_MAP_OPTIONS, display: v => v.label },
      { key: 'nation', label: tr('NationX', '选择国家'), values: [null, ...RANDOM_NATIONS], display: v => v || tr('Default', '默认') },
      { key: 'players', label: tr('PlayersX', '玩家'), values: [null, 2, 3, 4, 5, 6, 7, 8], display: v => v || tr('Default', '默认') },
      { key: 'teams', label: tr('TeamsX', '队伍'), values: [null, 0, 2, 3, 4], display: v => v === null ? tr('Default', '默认') : (v === 0 ? tr('None', '无') : String(v)) },
      { key: 'view', label: tr('ViewDefault', '视图'), values: [0, 1, 2, 3, 4], display: v => ['默认', '探索+迷雾', '仅探索', '仅迷雾', '无探索/迷雾'][v] },
      { key: 'commando', label: tr('CommandoUnitX', '战斗单元'), values: [0, 1, 2], display: v => [tr('Default', '默认'), tr('Enabled', '有效'), tr('Disabled', '无效')][v] },
      { key: 'money', label: tr('MoneyX', '余额'), values: [null, 0, 2500, 5000, 7500, 10000, 12500, 15000, 17500, 20000, 22500, 25000, 27500, 30000], display: v => v === null ? tr('Default', '默认') : String(v) },
      { key: 'income', label: tr('IncomeX', '奖励'), values: [null, 0, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500], display: v => v === null ? tr('Default', '默认') : `${v}/t` },
      { key: 'timeLimit', label: tr('TimeLimitX', '时间限制'), values: [null, 0, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600], display: v => v === null ? tr('Default', '默认') : (v === 0 ? tr('None', '无') : this.duration(v)) },
      { key: 'difficulty', label: tr('DifficultyX', '难度'), values: DIFFICULTIES, display: v => tr(v) },
    ];
    const top = this.inner.y + this.inner.h - 70;
    this.rows = def.map((row, i) => ({
      ...row,
      baseY: top - i * 58,
      prev: new UIButton(this.inner.x + 5, top - i * 58, FRAMES.listBoxSelection, '', { kind: 'prev', key: row.key }),
      next: new UIButton(this.inner.x + this.inner.w - FRAMES.listBoxSelection.w - 5, top - i * 58, FRAMES.listBoxSelection, '', { kind: 'next', key: row.key }),
    }));
    for (const row of this.rows) this.buttons.push(row.prev, row.next);
    const bw = FRAMES.menuButton.w;
    const gap = 14;
    const cx = this.inner.x + (this.inner.w - bw * 2 - gap) / 2;
    this.actionY = top - this.rows.length * 58 - 18;
    this.playButton = new UIButton(cx, this.actionY, FRAMES.menuButton, tr('Play', '开始'), { kind: 'start' });
    this.randomButton = new UIButton(cx + bw + gap, this.actionY, FRAMES.menuButton, tr('Randomize', '随机选择'), { kind: 'randomize' });
    this.buttons.push(this.playButton, this.randomButton);
    this.scrollMax = Math.max(0, top - (this.actionY - 55) - this.inner.y);
    this.syncButtons();
  }

  syncButtons() {
    for (const row of this.rows) {
      row.prev.y = row.baseY + this.scrollOffset;
      row.next.y = row.baseY + this.scrollOffset;
    }
    if (this.playButton) this.playButton.y = this.actionY + this.scrollOffset;
    if (this.randomButton) this.randomButton.y = this.actionY + this.scrollOffset;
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
    this.drawBackground(deltaMs);
    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    this.drawCounters();
    this.syncButtons();

    ui.clipped(this.inner.x, this.inner.y, this.inner.w, this.inner.h, () => {
      if (this.existing) {
        ui.text(tr('ExistingGameETC', '已有一场进行中的游戏，可继续或删除后新建。'),
          this.inner.x + 12, this.inner.y + this.inner.h - 24,
          { maxWidth: this.inner.w - 24, color: COLORS.white });
        for (const b of this.existing) ui.drawButton(b);
        return;
      }
      for (const row of this.rows) {
        const y = row.baseY + this.scrollOffset;
        if (y + FRAMES.listBoxSelection.h < this.inner.y || y > this.inner.y + this.inner.h) continue;
        ui.drawButton(row.prev);
        ui.drawButton(row.next);
        const idx = row.values.indexOf(this.setup[row.key]);
        const value = row.values[idx < 0 ? 0 : idx];
        ui.text(row.label + ': ' + row.display(value), row.prev.x + row.prev.w, y + 14, {
          maxWidth: row.next.x - row.prev.x - row.prev.w,
          align: 'center', color: COLORS.listText,
        });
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
      // The render scale of the picture: "auto" draws in the device pixels and
      // steps down when the device cannot keep the frame rate up.
      { key: 'renderQuality', label: '画面精度', values: ['auto', 'high', 'balanced', 'smooth'] },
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
  return {
    splash: new SplashScreen(ui, background, game),
    menu: new MainMenuScreen(ui, background, game),
    login: new LoginScreen(ui, background, game),
    lobby: new LobbyScreen(ui, background, game),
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
  SplashScreen, MainMenuScreen, LoginScreen, LobbyScreen, CampaignScreen,
  SkirmishSetupScreen, OptionsScreen, ManualScreen, CreditsScreen, LoadGameScreen, TutorialConfirmScreen,
  createScreens, menuMetrics, scrollRect,
};
