// Original menu screens ported to Canvas 2D. All layout values come from
// MainMenuScreen.java, MultiplayerLobbyScreen.java, CampaignScreen.java and
// BaseMenuScreen.java; coordinates remain bottom-left until drawing.
const { UIButton } = require('./ui.js');
const { COLORS, FRAMES, MENU_BG, DIALOG_INSETS, LAYOUT } = require('./ui-config.js');
const msg = require('./i18n.js');
const { MISSIONS, CAMPAIGN_STORY, DIFFICULTIES, SKIRMISH_MAPS } = require('./content.js');

function tr(key, fallback) {
  return msg[key] || fallback || key;
}

// The render quality levels of the options screen (see js/display.js).
const QUALITY_LABELS = { auto: '自动', high: '高清', balanced: '均衡', smooth: '流畅' };

function format(key, arg, fallback) {
  return tr(key, fallback).replace(/\{0\}/g, String(arg));
}

function menuMetrics(w, h) {
  const i4 = w < 800 ? 0 : Math.floor((w - 800) / 16);
  const leftX = 18 + i4;
  const leftY = h - LAYOUT.leftMenuH - 18 - i4;
  const contentX = leftX + LAYOUT.leftMenuW + 18 + i4;
  const contentW = w - contentX - (18 + i4);
  return { i4, leftX, leftY, contentX, contentW, contentY: 0, contentH: h };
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
      ui.text('DESERT STORMFRONT', ui.w / 2 - 170, ui.h * 0.62, { color: COLORS.white });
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
    ui.text('STATISTICS', sx, this.stats.y + this.stats.h - 30, { maxWidth: sw, align: 'center', color: COLORS.panelTitle });
    // One row per statistic: caption on the left, value(s) on the same line on
    // the right, divider below. Rows are kept bottom-up so the panel reads
    // top-down (high score first) like the original.
    const rows = [
      [tr('BasesCapturedLost', '失守的基地数'), '0', '0', COLORS.green],
      [tr('DamageInflicedSustained', '所遭受的损坏'), '0.0', '0.0', COLORS.green],
      [tr('UnitsDestroyedLost', '损毁数量'), '0', '0', COLORS.green],
      [tr('HoursPlayed', '已玩时间（小时)'), null, '0', COLORS.white],
      [tr('CampaignHighScore', '最高得分'), null, '0', COLORS.white],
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
    return null;
  }
}

class LobbyScreen extends ScreenBase {
  constructor(ui, background, game) {
    super(ui, background, game);
    this.rooms = [];
  }

  setRooms(rooms) {
    this.rooms = rooms || [];
    this.scrollMax = Math.max(0, (this.rooms.length + 1) * LAYOUT.listRowH - this.inner.h);
    this.scrollOffset = Math.max(-this.scrollMax, Math.min(0, this.scrollOffset || 0));
    this.syncButtons();
  }

  layout(w, h) {
    const m = menuMetrics(w, h);
    const s = scrollRect(m, h, 0);
    this.metrics = m;
    this.panel = s.panel;
    this.inner = s.inner;
    this.scrollOffset = 0;
    this.scrollMax = Math.max(0, LAYOUT.lobbyRows * LAYOUT.listRowH - s.inner.h);
    this.buttons = [];
    for (let i = 0; i < LAYOUT.lobbyRows; i++) {
      const style = i === 0 ? FRAMES.lobbyHost : FRAMES.lobbyRoom;
      this.buttons.push(new UIButton(s.inner.x + 5, s.inner.y + 5, style, '', { kind: i === 0 ? 'host' : 'room', row: i }));
    }
    this.back = new UIButton(m.leftX + 19, m.leftY + 166 + 12, FRAMES.backButton, tr('Back', '返回'), { kind: 'back' });
    this.buttons.push(this.back);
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
    ui.drawRegion(ui.gui, FRAMES.backPanel, this.metrics.leftX, this.metrics.leftY + 166, FRAMES.backPanel.w, FRAMES.backPanel.h);
    ui.drawButton(this.back);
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
          ui.text(room.title, tx, b.y + 2, { color: COLORS.white, maxWidth: this.inner.w - 80 });
          ui.text(room.label.split('|').pop(), tx, b.y + 25, { color: COLORS.caption, maxWidth: this.inner.w - 74 });
        }
      }
    });
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'menu';
    const session = this.game && this.game.ensureMultiplayer ? this.game.ensureMultiplayer() : null;
    if (!session) return null;
    if (!session.client.isConnected()) session.connect(null);
    if (d.kind === 'host') {
      session.host({ slotCount: 2, teamCount: 2 });
      return null;
    }
    if (d.kind === 'room') {
      const room = this.rooms[d.row - 1];
      if (!room) return null;
      session.join(room);
      return 'playing';
    }
    return null;
  }

  refresh() {
    const session = this.game && this.game.ensureMultiplayer ? this.game.ensureMultiplayer() : null;
    if (!session) return;
    if (!session.client.isConnected()) session.connect(null);
    session.listRooms();
  }
}

class CampaignScreen extends ScreenBase {
  constructor(ui, background, game) { super(ui, background, game); }

  layout(w, h) {
    const m = menuMetrics(w, h);
    const s = scrollRect(m, h, 70);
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
    this.step = 0;
    this.difficulty = 0;
    this.difficultyNames = ['Casual', 'Normal', 'Hard', 'Extreme'].map((k) => tr(k));
    this.buildStepButtons();
  }

  buildStepButtons() {
    const ui = this.ui;
    const m = this.metrics;
    this.buttons = [new UIButton(m.leftX + 19, 70, FRAMES.backButton, tr('Back', '返回'), { kind: 'back' })];
    this.back = this.buttons[0];
    const x = this.inner.x + 5;
    const innerTop = this.inner.y + this.inner.h;
    const overview = tr('CampaignOverviewETC', '指挥一场正义与邪恶的战斗.');
    const overviewLines = ui.wrap(overview, this.inner.w - LAYOUT.scrollBarW - 10);
    const overviewH = overviewLines.length * ui.lineHeight();

    if (this.step === 0) {
      this.overviewY = innerTop - overviewH;
      this.difficultyY = this.overviewY - 20 - 55;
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
      this.storyY = innerTop - storyH;
      const highlightX = this.inner.x + (this.inner.w - FRAMES.rowHighlight.w) / 2;
      this.actionRow = { x: this.inner.x, y: this.storyY - 18 - 55, w: this.inner.w, h: 55, hx: highlightX };
      this.buttons.push(new UIButton(highlightX + 2, this.actionRow.y + 2, FRAMES.menuButton, tr('Start', '开始'), { kind: 'start' }));
      this.scrollMax = Math.max(0, this.inner.y - this.actionRow.y);
    } else {
      this.missions = [];
      this.missionY = innerTop - 64;
      const progress = this.game && this.game.campaign;
      for (let i = 0; i < MISSIONS.length; i++) {
        const state = progress ? progress.missionState(i + 1)
          : (i === 0 ? 'current' : (i < 3 ? 'completed' : 'locked'));
        this.missions.push({
          index: i, state,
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
      } else if (d.kind === 'create' || d.kind === 'start') {
        b.y = this.actionRow.y + 2 + this.scrollOffset;
      }
    }
  }

  allButtons() {
    return viewportButtons(this.buttons, this.inner, {
      mission: 1, diffPrev: 1, diffNext: 1, create: 1, start: 1, reset: 1,
    });
  }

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
    const m = this.metrics;

    this.scorePanels.forEach((p, i) => ui.ninePatch(FRAMES.menuPanel, p.x, p.y, p.w, p.h));
    ui.text(tr('CurrentScore', '当前得分'), this.scorePanels[0].x + 30, this.scorePanels[0].y + 23, { color: COLORS.caption });
    const progress = this.game && this.game.campaign;
    ui.text(String(progress ? progress.getScore() : 0), this.scorePanels[0].x, this.scorePanels[0].y + 8, { maxWidth: this.scorePanels[0].w - 30, align: 'right', color: COLORS.red });
    ui.text(tr('HighScore', '最高分数'), this.scorePanels[1].x + 30, this.scorePanels[1].y + 23, { color: COLORS.caption });
    ui.text(String(progress ? progress.getHighScore() : 0), this.scorePanels[1].x, this.scorePanels[1].y + 8, { maxWidth: this.scorePanels[1].w - 30, align: 'right', color: COLORS.red });

    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    ui.drawRegion(gui, FRAMES.backPanel, m.leftX, this.back.y - 12, FRAMES.backPanel.w, FRAMES.backPanel.h);
    ui.drawButton(this.back);
    this.syncButtons();

    ui.clipped(this.inner.x, this.inner.y, this.inner.w, this.inner.h, () => {
      const offsetY = this.scrollOffset;
      if (this.step === 0) {
        const overview = tr('CampaignOverviewETC', '指挥一场正义与邪恶的战斗.');
        const overviewH = ui.wrap(overview, this.inner.w - LAYOUT.scrollBarW - 10).length * ui.lineHeight();
        ui.ninePatch(FRAMES.listPanel, this.inner.x, this.overviewY - 5 + offsetY, this.inner.w, overviewH + 10);
        ui.text(overview, this.inner.x + 5, this.overviewY + offsetY, { maxWidth: this.inner.w - LAYOUT.scrollBarW - 10, color: COLORS.white });
        ui.ninePatch(FRAMES.listPanel, this.listX, this.difficultyY + offsetY, this.listW, 55);
        this.drawListBox(ui, format('DifficultyX', this.difficultyNames[this.difficulty], '难度: {0}'));
        const actionY = this.actionRow.y + offsetY;
        ui.ninePatch(FRAMES.rowPanel, this.actionRow.x, actionY, this.actionRow.w, this.actionRow.h);
        ui.drawRegion(gui, FRAMES.rowHighlight, this.actionRow.hx, actionY + 2, FRAMES.rowHighlight.w, FRAMES.rowHighlight.h);
      } else if (this.step === 1) {
        const storyH = ui.wrap(this.story, this.inner.w - LAYOUT.scrollBarW - 10).length * ui.lineHeight();
        ui.ninePatch(FRAMES.listPanel, this.inner.x, this.storyY - 5 + offsetY, this.inner.w, storyH + 10);
        ui.text(this.story, this.inner.x + 5, this.storyY + offsetY, { maxWidth: this.inner.w - LAYOUT.scrollBarW - 10, color: COLORS.white });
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
          ui.text(mission.text, this.inner.x + 74, y, { maxWidth: this.inner.w - 79 - LAYOUT.scrollBarW, color: COLORS.white });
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
        if (b.data.kind !== 'create' && b.data.kind !== 'start' && b.data.kind !== 'reset') continue;
        ui.drawButton(b);
      }
    });
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'menu';
    if (d.kind === 'create') {
      if (this.game && this.game.campaign) this.game.campaign.startCampaign(this.difficulty);
      this.step = 1; this.scrollOffset = 0; this.buildStepButtons(); return null;
    }
    if (d.kind === 'start') { this.step = 2; this.scrollOffset = 0; this.buildStepButtons(); return null; }
    if (d.kind === 'diffPrev') {
      this.difficulty = Math.max(0, this.difficulty - 1);
      this.buildStepButtons();
      return null;
    }
    if (d.kind === 'diffNext') {
      this.difficulty = Math.min(this.difficultyNames.length - 1, this.difficulty + 1);
      this.buildStepButtons();
      return null;
    }
    if (d.kind === 'reset') {
      if (this.game && this.game.campaign) this.game.campaign.resetCampaign();
      this.step = 0; this.scrollOffset = 0; this.buildStepButtons(); return null;
    }
    if (d.kind === 'mission') {
      this.selectedMission = d.row;
      if (this.game && this.game.campaign) {
        const mapName = this.game.campaign.selectMission(d.row + 1);
        if (mapName && this.game.startSession) this.game.startSession('campaign', mapName);
        else if (mapName && this.game.loadMap) this.game.loadMap(mapName);
      }
      return 'playing';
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
    this.back = new UIButton(m.leftX + 19, 30, FRAMES.backButton, tr('Back', '返回'), { kind: 'back' });
    this.buttons = [this.back];
    this.buildRows();
  }

  buildRows() {}

  drawRows() {}

  draw(deltaMs) {
    const ui = this.ui;
    this.drawBackground(deltaMs);
    ui.ninePatch(FRAMES.dialogPanel, this.panel.x, this.panel.y, this.panel.w, this.panel.h);
    ui.drawRegion(ui.gui, FRAMES.backPanel, this.metrics.leftX, this.back.y - 12, FRAMES.backPanel.w, FRAMES.backPanel.h);
    ui.text(this.title, this.inner.x + 5, this.inner.y + this.inner.h - 12, {
      maxWidth: this.inner.w - 10, color: COLORS.panelTitle,
    });
    this.drawRows();
    for (const b of this.buttons) ui.drawButton(b);
  }

  onButton(button) {
    if (button.data.kind === 'back') return 'menu';
    return null;
  }
}

class SkirmishSetupScreen extends PanelScreen {
  constructor(ui, background, game) {
    super(ui, background, game, tr('Skirmish', '遭遇战'));
    this.setup = { map: SKIRMISH_MAPS[0], players: 2, difficulty: DIFFICULTIES[0] };
  }

  buildRows() {
    const top = this.inner.y + this.inner.h - 70;
    const choices = [
      { key: 'map', values: SKIRMISH_MAPS, label: '地图' },
      { key: 'players', values: [2, 4, 6, 8], label: '玩家数' },
      { key: 'difficulty', values: DIFFICULTIES, label: '难度' },
    ];
    this.rows = choices.map((def, i) => ({
      ...def,
      y: top - i * 58,
      prev: new UIButton(this.inner.x + 5, top - i * 58, FRAMES.listBoxSelection, '', { kind: 'prev', key: def.key }),
      next: new UIButton(this.inner.x + this.inner.w - FRAMES.listBoxSelection.w - 5, top - i * 58, FRAMES.listBoxSelection, '', { kind: 'next', key: def.key }),
    }));
    for (const row of this.rows) this.buttons.push(row.prev, row.next);
    this.start = new UIButton(
      this.inner.x + (this.inner.w - FRAMES.menuButton.w) / 2,
      this.inner.y + 18,
      FRAMES.menuButton,
      tr('Start', '开始'),
      { kind: 'start' },
    );
    this.buttons.push(this.start);
    this.syncButtons();
  }

  syncButtons() {
    for (const row of this.rows) {
      row.prev.y = row.y;
      row.next.y = row.y;
    }
  }

  drawRows() {
    const ui = this.ui;
    for (const row of this.rows) {
      const idx = row.values.indexOf(this.setup[row.key]);
      const value = row.values[idx < 0 ? 0 : idx];
      ui.text(row.label + ': ' + value, row.prev.x + row.prev.w, row.y + 14, {
        maxWidth: row.next.x - row.prev.x - row.prev.w,
        align: 'center', color: COLORS.listText,
      });
    }
  }

  onButton(button) {
    const d = button.data;
    if (d.kind === 'back') return 'menu';
    if (d.kind === 'start') {
      if (this.game) {
        this.game.skirmishSetup = { ...this.setup };
        if (this.game.startSession) this.game.startSession('skirmish', this.setup.map);
        else if (this.game.loadMap) this.game.loadMap(this.setup.map);
      }
      return 'playing';
    }
    if (d.kind === 'prev' || d.kind === 'next') {
      const row = this.rows.find(r => r.key === d.key);
      if (!row) return null;
      let i = row.values.indexOf(this.setup[d.key]);
      if (i < 0) i = 0;
      i = d.kind === 'next'
        ? Math.min(row.values.length - 1, i + 1)
        : Math.max(0, i - 1);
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
    ui.drawRegion(ui.gui, FRAMES.backPanel, this.metrics.leftX, this.back.y - 12, FRAMES.backPanel.w, FRAMES.backPanel.h);
    ui.text(this.title, this.inner.x + 5, this.inner.y + this.inner.h - 12, {
      maxWidth: this.inner.w - 10, color: COLORS.panelTitle,
    });
    this.syncButtons();
    ui.clipped(this.inner.x, this.inner.y, this.inner.w, this.inner.h - 30, () => {
      this.drawRows();
      for (const b of this.buttons) if (b !== this.back) ui.drawButton(b);
    });
    ui.drawButton(this.back);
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
      '点编队栏左侧「框选」切换：拖动框选多个单位；再点恢复平移',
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
  SplashScreen, MainMenuScreen, LobbyScreen, CampaignScreen,
  SkirmishSetupScreen, OptionsScreen, ManualScreen, CreditsScreen, LoadGameScreen, TutorialConfirmScreen,
  createScreens, menuMetrics, scrollRect,
};
