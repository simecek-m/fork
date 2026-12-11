// Icons from the design (stroke 1.8–2.4, round caps).
type P = { size?: number; color?: string; width?: number; dashed?: boolean; class?: string };
const FOLDER = 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z';

const Svg = ({ size = 16, color = 'currentColor', width = 1.8, d, extra, dashed, class: cls }: P & { d: string; extra?: preact.ComponentChildren }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={width} stroke-linecap="round" stroke-linejoin="round"
    stroke-dasharray={dashed ? '3 2.5' : undefined} aria-hidden="true" class={cls} style={{ flex: `0 0 ${size}px` }}>
    <path d={d} />
    {extra}
  </svg>
);

export const IconFolder = (p: P) => <Svg {...p} d={FOLDER} />;
export const IconFolderPlus = (p: P) => <Svg {...p} d={FOLDER + 'M12 11v6M9 14h6'} />;
export const IconClose = (p: P) => <Svg width={2.2} {...p} d="M6 6l12 12M18 6L6 18" />;
export const IconCheck = (p: P) => <Svg width={2.4} {...p} d="M5 12.5l4.5 4.5L19 7.5" />;
export const IconChevron = (p: P) => <Svg width={2} {...p} d="M6 9l6 6 6-6" />;
export const IconUpDown = (p: P) => <Svg width={2.4} {...p} d="M8 9l4-4 4 4M8 15l4 4 4-4" />;
export const IconReload = (p: P) => <Svg width={2} {...p} d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />;
export const IconSliders = (p: P) => (
  <Svg width={2} {...p} d="M4 7h10M18 7h2M4 17h4M12 17h8" extra={<><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>} />
);
export const IconTag = (p: P) => <Svg width={2} {...p} d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" extra={<circle cx="8" cy="8" r="1.5" />} />;
export const IconWarn = (p: P) => <Svg width={2} {...p} d="M12 3l10 18H2zM12 10v5M12 18v.5" />;
export const IconClock = (p: P) => <Svg width={1.6} {...p} d="M12 7v5l3 2" extra={<circle cx="12" cy="12" r="9" />} />;
export const IconBranch = (p: P) => (
  <Svg width={2.6} {...p} d="M6 8.5v7M18 10.5c0 4-6 3-11 6" extra={<><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="8" r="2.5" /></>} />
);
export const IconAppearance = (p: P) => <Svg {...p} d="M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18zM12 3v18M12 8h6M12 13h8M12 18h5" />;
export const IconGeneral = (p: P) => <Svg {...p} d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4" />;
export const IconInfo = (p: P) => <Svg {...p} d="M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18zM12 11v6M12 7.5v.5" />;
export const IconCopy = (p: P) => <Svg {...p} d="M9 9h10v12H9zM5 15V3h10" />;
export const IconSearch = (p: P) => <Svg width={2.1} {...p} d="M20 20l-4.2-4.2" extra={<circle cx="11" cy="11" r="6.5" />} />;
export const IconCommand = (p: P) => <Svg width={2} {...p} d="M8 9l3 3-3 3M13 15h4" />;
export const IconWindow = (p: P) => <Svg width={2} {...p} d="M4 5h16v14H4zM4 9h16M10 16l5-5M11 11h4v4" />;
export const IconPin = (p: P) => <Svg width={2} {...p} d="M9 4h6l-1 6 3 3v1H7v-1l3-3zM12 14v6" />;
export const IconTarget = (p: P) => <Svg width={2} {...p} d="M12 3v3M12 18v3M3 12h3M18 12h3" extra={<circle cx="12" cy="12" r="5" />} />;
export const IconCommit = (p: P) => <Svg width={2} {...p} d="M3 12h5.5M15.5 12H21" extra={<circle cx="12" cy="12" r="3.5" />} />;
