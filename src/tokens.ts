// "Soft" style – design tokens shared by Windows and macOS (single source, see Branding).
// Colors reach the UI as CSS variables, so switching the theme only swaps the
// set of values; the layout never changes.

export type ThemeName = 'dark' | 'light';

const dark = {
  ground: '#1A191F',
  panel: '#25232C',
  panel2: '#2A2731',
  menu: '#2A2731',
  field: '#211F27',
  border: '#383541',
  text: '#F1EFF5',
  muted: '#A9A4B5',
  sel: '#342E4A',
  sideSel: '#33295A',
  sideSelFg: '#D9CCFF',
  accent: '#A78BFA',
  accentHover: '#C4B5FD',
  accentBtn: '#A78BFA',
  btnText: '#1A1033',
  headBg: '#33295A',
  headText: '#D9CCFF',
  iconBg: '#33295A',
  overlay: 'rgba(10,8,16,.55)',
  scrim: 'rgba(26,25,31,.72)',
  add: '#86EFAC',
  del: '#FDA4AF',
  addBg: 'rgba(134,239,172,.10)',
  delBg: 'rgba(253,164,175,.11)',
  dirty: '#FCD34D',
  dirtyBg: 'rgba(252,211,77,.10)',
  dropBorder: '#5A5568',
  kbd: 'rgba(26,16,51,.16)',
  errBg: '#3A2A1A',
  errBorder: '#7A5420',
  errText: '#FCD34D',
  tabOn: '#33295A',
  lightOff: '#4A4752',
  well: 'rgba(255,255,255,.045)',
  track: 'rgba(255,255,255,.10)',
  pick: 'rgba(255,255,255,.07)',
  /** Sidebar row of the checked-out branch, behind a 6 px bar in its lane colour (also in variant C). */
  hover: 'rgba(150,140,185,.09)',
  hoverStrong: 'rgba(150,140,185,.12)',
  lift: 'inset 0 1px 0 rgba(255,255,255,.05), 0 2px 6px rgba(0,0,0,.28), 0 18px 44px rgba(0,0,0,.38)',
  chipShadow: 'inset 0 1px 0 rgba(255,255,255,.05), 0 1px 2px rgba(0,0,0,.3), 0 6px 16px rgba(0,0,0,.24)',
  menuShadow: '0 12px 32px rgba(0,0,0,.34)',
  dialogShadow: '0 24px 56px rgba(0,0,0,.45)',
  headRing: 'rgba(244,114,182,.35)',
  fieldBottomWin: '#A9A4B5',
  scrollbar: 'rgba(127,127,127,.35)',
  /** Syntax highlighting in the diff window (highlight.js classes, see styles.css). */
  synKeyword: '#C4B5FD',
  synString: '#FDE68A',
  synNumber: '#FDBA74',
  synComment: '#8C8799',
  synTitle: '#93C5FD',
  synType: '#99F6E4',
  synAttr: '#F9A8D4',
  synMeta: '#A5B4FC',
};

const light: typeof dark = {
  ground: '#F0EEF6',
  panel: '#FFFFFF',
  panel2: '#FBFAFE',
  menu: '#FFFFFF',
  field: '#FFFFFF',
  border: '#E0DCEB',
  text: '#1C1A22',
  muted: '#5E5A6B',
  sel: '#F1ECFE',
  sideSel: '#E2D9FC',
  sideSelFg: '#4B2FB5',
  accent: '#6D4AE0',
  accentHover: '#5935D0',
  accentBtn: '#6D4AE0',
  btnText: '#FFFFFF',
  headBg: '#EAE3FD',
  headText: '#4B2FB5',
  iconBg: '#EAE3FD',
  overlay: 'rgba(28,26,34,.3)',
  scrim: 'rgba(240,238,246,.75)',
  add: '#15803D',
  del: '#BE123C',
  addBg: 'rgba(21,128,61,.08)',
  delBg: 'rgba(190,18,60,.07)',
  dirty: '#B45309',
  dirtyBg: 'rgba(180,83,9,.08)',
  dropBorder: '#B9B3C8',
  kbd: 'rgba(255,255,255,.22)',
  errBg: '#FFF4E5',
  errBorder: '#F5C27A',
  errText: '#8A4300',
  tabOn: '#E9E2FD',
  lightOff: '#CFCBD8',
  well: 'rgba(28,26,34,.04)',
  track: 'rgba(28,26,34,.10)',
  pick: 'rgba(28,26,34,.06)',
  hover: 'rgba(150,140,185,.09)',
  hoverStrong: 'rgba(150,140,185,.12)',
  lift: '0 1px 2px rgba(40,30,80,.06), 0 12px 32px rgba(70,50,140,.12)',
  chipShadow: '0 1px 2px rgba(40,30,80,.07), 0 6px 16px rgba(70,50,140,.10)',
  menuShadow: '0 12px 32px rgba(40,30,80,.18)',
  dialogShadow: '0 24px 56px rgba(40,30,80,.25)',
  headRing: 'rgba(219,39,119,.22)',
  fieldBottomWin: '#5E5A6B',
  scrollbar: 'rgba(127,127,127,.35)',
  synKeyword: '#6D28D9',
  synString: '#9A3412',
  synNumber: '#B45309',
  synComment: '#6E6A7C',
  synTitle: '#1D4ED8',
  synType: '#0F766E',
  synAttr: '#BE185D',
  synMeta: '#4338CA',
};

/**
 * Main window (variant C): flat panels separated by hairlines. Applied under `.vc`, so the
 * welcome screen and Settings keep the tokens above. `bg` = sidebar and detail panel,
 * `hist` = history, `line` = hairlines between and inside the panels.
 */
const flat: Record<ThemeName, Record<string, string>> = {
  dark: {
    bg: '#19181E', hist: '#1F1D25', menu: '#2A2731', text: '#F1EFF5', muted: '#A9A4B5', line: 'rgba(255,255,255,.08)',
    border: '#383541', accent: '#A78BFA', sel: '#342E4A', pick: '#2E2842', well: 'rgba(167,139,250,.07)',
    track: 'rgba(180,160,255,.13)', iconBg: '#33295A', add: '#86EFAC', del: '#FDA4AF', sideSel: '#33295A', sideSelFg: '#D9CCFF',
    overlay: 'rgba(10,8,16,.55)',
    // the old names, so shared components (menus, graph dots) follow the flat panels
    ground: '#19181E',
    // the detail panel; shared components outside the panels follow `hist` or `menu`
    panel: '#1D1B25',
  },
  light: {
    bg: '#F3F1F8', hist: '#FFFFFF', menu: '#FFFFFF', text: '#1C1A22', muted: '#5E5A6B', line: 'rgba(28,26,34,.10)',
    border: '#DCD7E8', accent: '#6D4AE0', sel: '#EEE8FD', pick: '#E6DFFA', well: 'rgba(109,74,224,.05)',
    track: 'rgba(109,74,224,.10)', iconBg: '#EAE3FD', add: '#15803D', del: '#BE123C', sideSel: '#E2D9FC', sideSelFg: '#4B2FB5',
    overlay: 'rgba(28,26,34,.3)',
    ground: '#F3F1F8', panel: '#FAF9FE',
  },
};

/** Graph lane colors: 0 main (blue), 1 dev (pink), 2 feature (green), 3 fix (orange), 4–7 others, cycling. */
const lanes: Record<ThemeName, { line: string; fg: string; halo: string }[]> = {
  dark: [
    { line: '#60A5FA', fg: '#A5CDFD', halo: 'rgba(96,165,250,.18)' },
    { line: '#F472B6', fg: '#F9A8D4', halo: 'rgba(244,114,182,.18)' },
    { line: '#34D399', fg: '#86EFAC', halo: 'rgba(52,211,153,.18)' },
    { line: '#FBBF24', fg: '#FDE68A', halo: 'rgba(251,191,36,.18)' },
    { line: '#A78BFA', fg: '#C4B5FD', halo: 'rgba(167,139,250,.18)' },
    { line: '#2DD4BF', fg: '#99F6E4', halo: 'rgba(45,212,191,.18)' },
    { line: '#F87171', fg: '#FECACA', halo: 'rgba(248,113,113,.18)' },
    { line: '#38BDF8', fg: '#BAE6FD', halo: 'rgba(56,189,248,.18)' },
  ],
  light: [
    { line: '#2563EB', fg: '#1D4ED8', halo: 'rgba(37,99,235,.14)' },
    { line: '#DB2777', fg: '#BE185D', halo: 'rgba(219,39,119,.14)' },
    { line: '#059669', fg: '#047857', halo: 'rgba(5,150,105,.14)' },
    { line: '#D97706', fg: '#B45309', halo: 'rgba(217,119,6,.14)' },
    { line: '#7C3AED', fg: '#6D28D9', halo: 'rgba(124,58,237,.14)' },
    { line: '#0D9488', fg: '#0F766E', halo: 'rgba(13,148,136,.14)' },
    { line: '#DC2626', fg: '#B91C1C', halo: 'rgba(220,38,38,.14)' },
    { line: '#0284C7', fg: '#0369A1', halo: 'rgba(2,132,199,.14)' },
  ],
};

export const LANE_COUNT = 8;

export const radius = { control: '10px', menu: '14px', card: '18px', button: '999px', badge: '999px' };

export const fonts = {
  ui: '"Nunito Sans Variable", "Nunito Sans", -apple-system, "Segoe UI", system-ui, sans-serif',
  head: '"Manrope Variable", Manrope, "Nunito Sans Variable", sans-serif',
  mono: '"JetBrains Mono Variable", "JetBrains Mono", "Cascadia Mono", "SF Mono", ui-monospace, Consolas, monospace',
};

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

/** Generates CSS with all tokens for both themes. */
export function tokenCss(): string {
  const block = (name: ThemeName) => {
    const t = name === 'dark' ? dark : light;
    const vars = Object.entries(t).map(([k, v]) => `--${kebab(k)}:${v};`);
    lanes[name].forEach((l, i) => vars.push(`--lane-${i}:${l.line};--lane-${i}-fg:${l.fg};--lane-${i}-halo:${l.halo};`));
    const flatVars = Object.entries(flat[name]).map(([k, v]) => `--${kebab(k)}:${v};`).join('');
    return `:root[data-theme="${name}"]{color-scheme:${name};${vars.join('')}}:root[data-theme="${name}"] .vc{${flatVars}}`;
  };
  const shared = [
    `--r-control:${radius.control}`,
    `--r-menu:${radius.menu}`,
    `--r-card:${radius.card}`,
    `--r-button:${radius.button}`,
    `--font-ui:${fonts.ui}`,
    `--font-head:${fonts.head}`,
    `--font-mono:${fonts.mono}`,
  ].join(';');
  // Variant C: smaller radii in the main window.
  const flatShared = '.vc{--r-control:7px;--r-menu:8px;--r-card:8px}';
  return `:root{${shared}}` + flatShared + block('dark') + block('light');
}

export const laneVar = (i: number) => `var(--lane-${((i % LANE_COUNT) + LANE_COUNT) % LANE_COUNT})`;
export const laneFg = (i: number) => `var(--lane-${((i % LANE_COUNT) + LANE_COUNT) % LANE_COUNT}-fg)`;
export const laneHalo = (i: number) => `var(--lane-${((i % LANE_COUNT) + LANE_COUNT) % LANE_COUNT}-halo)`;
