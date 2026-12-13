// Exact GUI rectangles and layout constants transcribed from the original Java
// sources (GuiAssets.java, BaseMenuScreen.java, the menu screens and ListBox).
// Coordinates are in the original bottom-left origin; Canvas conversion happens in ui.js.

const COLORS = {
  white: '#ffffff',
  black: '#000000',
  panelTitle: '#e0e0e0',
  caption: '#909090',
  captionDark: '#808080',
  green: '#ffe000',
  red: '#ff0000',
  listText: '#c8c8c8',
  toastBg: 'rgba(0,0,0,0.78)',
};

// Text treatment for the bitmap font. Effects are opt-in (BMFont keeps its
// original one-blit-per-glyph path when no fx is given), so panel body copy
// stays cheap while titles and combat readouts get a military metal finish.
const FONT_FX = {
  plain: null,
  // White labels drawn over the map: a tight dark keyline keeps them legible.
  hud: { shadow: { dx: 1, dy: 1, color: '#05080c', alpha: 0.85 } },
  // Button captions: deeper drop shadow matches the carved GUI frames.
  button: { shadow: { dx: 1, dy: 2, color: '#05080c', alpha: 0.8 } },
  // Section titles: raised bevel + drop shadow, like stamped metal plates.
  title: { emboss: true, shadow: { dx: 1, dy: 2, color: '#05080c', alpha: 0.72 } },
  // Scores/alerts: dark keyline plus a muted amber halo, 10% larger.
  highlight: {
    scale: 1.1,
    outline: { width: 1, color: '#05080c', alpha: 0.9 },
    glow: { color: '#ffd76a', alpha: 0.26, radius: 2 },
  },
};

const FRAMES = {
  mainMenuBase: { x: 0, y: 160, w: 223, h: 71 },
  mainMenuButton: { fx: [392, 392, 392, 392], fy: [580, 672, 718, 764], w: 186, h: 45 },
  mainMenuTutorialButton: { fx: [392, 392, 392, 392], fy: [626, 672, 718, 764], w: 186, h: 45 },
  backPanel: { x: 0, y: 232, w: 161, h: 71 },
  backButton: { fx: [333, 333, 333, 333], fy: [396, 442, 488, 534], w: 123, h: 45 },
  manualPanel: { x: 0, y: 304, w: 83, h: 71 },
  manualButton: { fx: [229, 229, 229, 229], fy: [33, 79, 125, 171], w: 45, h: 45 },
  creditsButton: { fx: [579, 579, 579, 579], fy: [626, 672, 718, 764], w: 45, h: 45 },
  menuPanel: [84, 152, 171, 240, 304, 335, 357, 390],
  listPanel: [719, 736, 756, 773, 926, 943, 963, 980],
  rowPanel: [719, 736, 756, 773, 981, 998, 1018, 1035],
  dialogPanel: [1508, 1554, 2001, 2048, 349, 395, 681, 708],
  rowHighlight: { x: 770, y: 690, w: 196, h: 51 },
  menuButton: { fx: [774, 774, 774, 774], fy: [840, 889, 938, 987], w: 192, h: 48 },
  lobbyHost: { fx: [0, 65, 130, 195], fy: [1036, 1036, 1036, 1036], w: 64, h: 64 },
  lobbyRoom: { fx: [772, 837, 902, 902], fy: [604, 604, 604, 604], w: 64, h: 64 },
  missionLocked: { x: 325, y: 1036, w: 64, h: 64 },
  listBoxItem: { fx: [771, 820, 869, 918], fy: [791, 791, 791, 791], w: 48, h: 48 },
  listBoxSelection: { fx: [771, 820, 869, 918], fy: [742, 742, 742, 742], w: 48, h: 48 },
  dividerLine: { x: 162, y: 233, w: 57, h: 14 },
  dividerEnd: { x: 162, y: 249, w: 57, h: 16 },
  statsLine: { x: 163, y: 266, w: 55, h: 3 },
  completeBar: { x: 549, y: 474, w: 364, h: 53 },
};

const MENU_BG = {
  scene: { x: 0, y: 0, w: 2048, h: 1601 },
  plate: { x: 216, y: 1601, w: 752, h: 447 },
  floatA: { x: 0, y: 1601, w: 114, h: 104 },
  floatB: { x: 114, y: 1601, w: 102, h: 104 },
  floatC: { x: 0, y: 1705, w: 216, h: 207 },
  logo: { x: 968, y: 1601, w: 273, h: 273 },
  curtain: { x: 968, y: 1874, w: 30, h: 144 },
};

// ---- In-game HUD frames (texture_gui.png, top-left atlas coordinates) -----
// Transcribed from ui/hud/GuiAssets.java and the individual HUD widgets.
const HUD_FRAMES = {
  timeBar: { x: 0, y: 0, w: 207, h: 51 },
  timeBarTall: { x: 0, y: 0, w: 207, h: 109 },
  minimapExpanded: { x: 0, y: 825, w: 255, h: 138 },
  minimapCollapsed: { x: 256, y: 825, w: 109, h: 61 },
  groupToggleIcon: { x: 711, y: 0, w: 58, h: 58 },
  groupSlotIcon: { x: 0, y: 400, w: 32, h: 32 },
  unitTypeIcon: { x: 0, y: 1101, w: 78, h: 48 },
  unitTypeIconDisabled: { x: 0, y: 1150, w: 78, h: 48 },
  panelTitle: { x: 461, y: 810, w: 122, h: 74 },
  damageAgainst: { x: 0, y: 366, w: 12, h: 14 },
  damageFrom: { x: 0, y: 381, w: 12, h: 14 },
  infoPanel: { x: 823, y: 402, w: 91, h: 71 },
  splitIcon: { x: 348, y: 911, w: 23, h: 21 },
  emptySlot: { x: 0, y: 531, w: 80, h: 48 },
  lockedSlot: { x: 81, y: 531, w: 80, h: 48 },
  slotCountBar: { x: 0, y: 1199, w: 80, h: 48 },
  slotHealthBar: { x: 0, y: 1248, w: 80, h: 48 },
  commandIcons: { x: 579, y: 577, w: 56, h: 26 },
  headerIcon: { x: 0, y: 0, w: 78, h: 48 },
  hintPointer: { x: 549, y: 403, w: 63, h: 70 },
  resultSeparator: { x: 565, y: 967, w: 1, h: 68 },
  resultBannerVictory: { x: 0, y: 967, w: 287, h: 68 },
  resultBannerDefeat: { x: 288, y: 967, w: 275, h: 68 },
  scoreRating: { x: 256, y: 912, w: 22, h: 20 },
  flag: { x: 1359, y: 1098, w: 68, h: 69 },
  inGameMenu: { x: 1535, y: 0, w: 513, h: 348 },
  messageDialog: { x: 1019, y: 0, w: 503, h: 332 },
  missionBriefing: { x: 1508, y: 709, w: 540, h: 388 },
  scoreDialog: { x: 967, y: 622, w: 540, h: 388 },
  loadingProgress: { x: 1019, y: 333, w: 481, h: 172 },
  buildingPanel: { x: 736, y: 0, w: 282, h: 387 },
  carrierPanel: { x: 511, y: 0, w: 224, h: 388 },
  singlePanel: { x: 511, y: 0, w: 224, h: 198 },
  singlePanelFooter: { x: 772, y: 669, w: 194, h: 17 },
  squadPanel: { x: 786, y: 1052, w: 80, h: 48 },
  selectionStatsSlot: { x: 162, y: 531, w: 80, h: 48 },
  rowHighlight: { x: 256, y: 887, w: 56, h: 20 },
};

// ButtonStyle(frameX[4], frameY[4], w, h) for NORMAL/HOVER/PRESSED/DISABLED.
const style = (fx, fy, w, h) => ({ fx, fy, w, h });
const HUD_STYLES = {
  inGameMenu: style([0, 50, 100, 150], [110, 110, 110, 110], 49, 49),
  minimapCollapse: style([388, 437, 486, 486], [933, 933, 933, 933], 48, 24),
  minimapZoomIn: style([256, 289, 322, 355], [950, 950, 950, 950], 32, 16),
  minimapZoomOut: style([256, 289, 322, 355], [933, 933, 933, 933], 32, 16),
  minimapExpand: style([486, 535, 388, 388], [933, 933, 933, 933], 48, 24),
  groupSlot: style([452, 452, 452, -1], [0, 71, 142, -1], 58, 70),
  groupSlotGround: style([275, 275, 275, -1], [0, 71, 142, -1], 58, 70),
  groupSlotWater: style([334, 334, 334, -1], [0, 71, 142, -1], 58, 70),
  groupSlotAir: style([393, 393, 393, -1], [0, 71, 142, -1], 58, 70),
  groupToggle: style([625, 625, 625, -1], [604, 669, 734, -1], 64, 64),
  unitSlot: style([0, 81, 162, 243], [433, 433, 433, 433], 80, 48),
  production: style([0, 81, 162, 243], [482, 482, 482, 482], 80, 48),
  fullCount: style([672, 753, 834, 0], [528, 528, 528, 528], 80, 48),
  panelClose: style([613, 674, 735, 735], [394, 394, 394, 394], 60, 79),
  panelSmall: style([193, 251, 309, 460], [773, 773, 773, 885], 57, 45),
  dialogButton: style([0, 0, 0, 0], [629, 678, 727, 776], 192, 48),
  hintBoxButton: style([390, 522, 654, 654], [1036, 1036, 1036, 1036], 131, 64),
  checkbox: style([1116, 1165, 1214, 1263, 1312, 1361, 1410, 1459], [506, 506, 506, 506, 506, 506, 506, 506], 48, 48),
  listBoxItem: style([193, 242, 291, 340], [678, 678, 678, 678], 48, 48),
  listBoxSelection: style([193, 242, 291, 340], [629, 629, 629, 629], 48, 48),
};

const HUD_LAYOUT = {
  groupBarW: 541, groupBarH: 81,
  groupBarLeftInset: 245,
  panelBaseY: 122, panelBottomInset: 74,
  chatX: 5, chatYBelowStatus: 10,
  minimapW: 255, minimapH: 138,
  minimapDiamondW: 220, minimapDiamondH: 110,
  hintBoxW: 500,
};

// DsfRuleset.java:60 nation keys -> Faction.getId(), the index into
// GuiAssets.flagRegions (1359 + 69*i, 1098) used for briefing portraits.
const FACTION_IDS = {
  USA: 0, AFGHANISTAN: 1, FRANCE: 2, ENGLAND: 3, ITALY: 4,
  SAUDI_ARABIA: 5, IRAQ: 6, IRAN: 7, EGYPT: 8, REBELS: 9,
};

const DIALOG_INSETS = [49, 48, 48, 46];

const LAYOUT = {
  leftMenuW: 161,
  leftMenuH: 237,
  menuItemW: 223,
  menuItemH: 71,
  menuItemCount: 5,
  menuButtonW: 186,
  menuButtonH: 45,
  listRowH: 69,
  listRowGap: 5,
  missionCount: 25,
  lobbyRows: 64,
  scrollBarW: 28,
  fontAscent: -7,
  fontLineHeight: 22,
};

module.exports = { COLORS, FONT_FX, FRAMES, MENU_BG, DIALOG_INSETS, LAYOUT, HUD_FRAMES, HUD_STYLES, HUD_LAYOUT, FACTION_IDS };
