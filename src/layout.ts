// Widths of the main window's panels: sidebar | history | detail, with a hairline between each.
// Pure helpers, so `npm test` can check them.

export const SIDE = { def: 252, min: 200, max: 400 };
export const DETAIL = { def: 372, min: 300, max: 560 };
/** The history never gets narrower than this while the detail panel is docked. */
export const HIST_MIN = 420;
/** Dragging the detail panel's divider this far past its minimum hides the panel. */
export const COLLAPSE_AT = DETAIL.min - 80;
/** While hidden, dragging the right window edge this far left shows the panel again. */
export const REOPEN_AT = 120;
/** Arrow keys on a panel divider move it by this much. */
export const PANEL_STEP = 16;
const LINE = 1;

export interface Fit {
  side: number;
  /** Detail panel width; 0 when collapsed. */
  detail: number;
  /** The window is too narrow to dock the detail panel: it opens over the history instead. */
  overlay: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Lays out the panels in a window `win` px wide from the saved widths. The sidebar keeps its width;
 * the detail panel shrinks first (down to DETAIL.min), and only when even that leaves the history
 * below HIST_MIN does the panel float over the history.
 */
export function fitPanels(win: number, side: number, detail: number, collapsed: boolean): Fit {
  side = clamp(side, SIDE.min, SIDE.max);
  detail = clamp(detail, DETAIL.min, DETAIL.max);
  if (collapsed) return { side, detail: 0, overlay: false };
  const room = win - side - HIST_MIN - 2 * LINE;
  if (room >= DETAIL.min) return { side, detail: Math.min(detail, room), overlay: false };
  // Floating: as wide as saved, but leave a strip of the history visible.
  return { side, detail: clamp(win - side - LINE - 48, 0, detail), overlay: true };
}

/**
 * Where a drag of the detail panel's edge lands: hidden below `threshold` (COLLAPSE_AT on the
 * divider, REOPEN_AT on the edge of the hidden panel), else a width in range.
 */
export function detailDrag(raw: number, max: number, threshold = COLLAPSE_AT): { hidden: boolean; width: number } {
  if (raw < threshold) return { hidden: true, width: DETAIL.min };
  return { hidden: false, width: Math.round(clamp(raw, DETAIL.min, max)) };
}

/** Largest sidebar width a drag may reach without pushing the history below HIST_MIN. */
export function sideMax(win: number, fit: Fit): number {
  const detail = fit.overlay || !fit.detail ? 0 : DETAIL.min;
  return clamp(win - HIST_MIN - detail - 2 * LINE, SIDE.min, SIDE.max);
}

/** Largest detail width a drag may reach without pushing the history below HIST_MIN. */
export function detailMax(win: number, fit: Fit): number {
  return clamp(win - fit.side - HIST_MIN - 2 * LINE, DETAIL.min, DETAIL.max);
}
