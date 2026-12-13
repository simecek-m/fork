// Main window (variant C): one window, three flat parts side by side –
// sidebar | history graph | detail panel. The top row of the parts is the title bar.
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  api, type Branch, type BranchInfo, type BranchRelation, type GraphRow, type HistoryPage, type InfoEvent, type Opened, type RecentEntry,
} from '../api';
import { useConfig } from '../appearance';
import { IconCheck, IconChevron, IconClose, IconCmdKey, IconCopy, IconFolder, IconFolderPlus, IconReload, IconSliders, IconTag, IconTarget } from '../components/icons';
import { dateLong, loadedAgo, when } from '../format';
import { count, num, t } from '../i18n';
import { isMac, isWin, shortcuts } from '../platform';
import { laneFg, laneHalo, laneVar } from '../tokens';
import type { RepoControl } from './CommandPalette';
import { BranchName, DetailPanel, type Sel } from './DetailPanel';
import { GraphCell, RefChip, graphWidth, laneX } from './graph';
import { useRowHeight, useVirtual } from './virtual';
import { WindowControls } from './WindowControls';
import { DETAIL, PANEL_STEP, REOPEN_AT, SIDE, detailDrag, detailMax, fitPanels, sideMax } from '../layout';

/** Default widths of the Author, ID and When columns. */
const COLS_DEFAULT = { author: 132, id: 76, when: 92 };
const COL_MIN = 56;
const COL_MAX = 360;

/** What a reload keeps: the commit at the top of the graph, the selection and the focus. */
export interface ViewState {
  topId: string | null;
  topOffset: number;
  sel: Sel;
  focus: string | null;
}

interface Props {
  opened: Opened;
  /** State to restore after a reload (Reload button or a change on disk). */
  restore?: ViewState | null;
  /** Filled in by the view so the app can take a snapshot before reloading. */
  snapshot?: { current: (() => ViewState) | null };
  /** Filled in by the view for the command palette. */
  control?: { current: RepoControl | null };
  onPalette?: () => void;
  /** Copies text to the clipboard and confirms it with a toast. */
  onCopy: (text: string, message: string) => void;
  onOpenPath: (path: string) => void;
  onPick: () => void;
  onClose: () => void;
  onReload: () => void;
}

type Col = 'author' | 'id' | 'when';

function useWindowWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const f = () => setW(window.innerWidth);
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return w;
}

/**
 * The hairline between two panels, draggable: a 7 px hit strip, a 2 px accent line on hover and
 * while dragging, with the width in a chip next to it. ← / → move it by 16 px, double-click resets.
 * `sign` is +1 when the panel is left of the line (dragging right widens it), -1 when right of it.
 */
function PanelDivider(p: {
  label: string; value: number; min: number; max: number; def: number; sign: 1 | -1; onChange: (w: number) => void;
  /** The detail panel: dragging it below COLLAPSE_AT (or → at its minimum) hides it. */
  onCollapse?: () => void;
}) {
  const [drag, setDrag] = useState(false);
  const [hiding, setHiding] = useState(false);
  const set = (w: number) => p.onChange(Math.round(Math.max(p.min, Math.min(p.max, w))));
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    const startX = e.clientX;
    const start = p.value;
    el.setPointerCapture(e.pointerId);
    setDrag(true);
    let hide = false;
    const move = (ev: PointerEvent) => {
      const raw = start + p.sign * (ev.clientX - startX);
      hide = !!p.onCollapse && detailDrag(raw, p.max).hidden;
      setHiding(hide);
      set(raw);
    };
    const up = () => {
      setDrag(false);
      setHiding(false);
      // Hidden: keep the width it had before the drag for reopening.
      if (hide) { p.onChange(start); p.onCollapse!(); }
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <div class={'splitter' + (drag ? ' active' : '')} role="separator" aria-orientation="vertical" aria-label={p.label}
      aria-valuenow={p.value} aria-valuemin={p.min} aria-valuemax={p.max} tabIndex={0}
      onPointerDown={down} onDblClick={() => set(p.def)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = p.value + p.sign * (e.key === 'ArrowRight' ? PANEL_STEP : -PANEL_STEP);
        if (p.onCollapse && next < p.min && p.value <= p.min) p.onCollapse();
        else set(next);
      }}>
      {drag && <span class={'split-chip' + (p.sign < 0 ? ' left' : '')}>{hiding ? t('panel.hidden') : `${p.value} px`}</span>}
    </div>
  );
}

/**
 * While the detail panel is hidden: a 7 px strip on the window's right edge. Dragging it left past
 * REOPEN_AT brings the panel back at the dragged width (at least its minimum); double-click or ← reopens it at its last width.
 */
function EdgeReopen(p: { last: number; max: number; onOpen: (w: number) => void }) {
  const [x, setX] = useState<number | null>(null);
  const [w, setW] = useState(0);
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    const right = el.parentElement!.getBoundingClientRect().right;
    el.setPointerCapture(e.pointerId);
    let raw = 0;
    const move = (ev: PointerEvent) => { raw = right - ev.clientX; setX(ev.clientX); setW(raw); };
    const up = () => {
      setX(null);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const d = detailDrag(raw, p.max, REOPEN_AT);
      if (!d.hidden) p.onOpen(d.width);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const d = detailDrag(w, p.max, REOPEN_AT);
  return (
    <>
      <div class={'edge-reopen' + (x !== null ? ' active' : '')} role="separator" aria-orientation="vertical" aria-label={t('panel.reopen')}
        aria-valuenow={0} aria-valuemin={0} aria-valuemax={p.max} tabIndex={0}
        onPointerDown={down} onDblClick={() => p.onOpen(p.last)}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); p.onOpen(p.last); } }} />
      {x !== null && (
        <div class="edge-guide" style={{ left: `${x}px` }}>
          <span class="split-chip left">{d.hidden ? t('panel.hidden') : `${d.width} px`}</span>
        </div>
      )}
    </>
  );
}

/** A foldable sidebar section header: chevron, name and the number of items. */
function SectionHead({ label, count, folded, onToggle }: { label: string; count: number; folded: boolean; onToggle: () => void }) {
  return (
    <button type="button" class="side-label side-toggle row-hover" aria-expanded={!folded} onClick={onToggle}>
      <IconChevron size={12} class="side-chev" />
      <span style={{ flex: 1 }}>{label}</span>
      <span class="side-count">{num(count)}</span>
    </button>
  );
}

export function RepoView({ opened, restore, snapshot, control, onPalette, onCopy, onOpenPath, onPick, onClose, onReload }: Props) {
  const { refs, generation } = opened;
  const cfg = useConfig();
  const rowH = useRowHeight();
  const winW = useWindowWidth();

  // ------------------------------------------------------------ history
  const rowsRef = useRef<GraphRow[]>([]);
  const indexById = useRef(new Map<string, number>());
  const laneColors = useRef(new Map<number, number>());
  const [, setVersion] = useState(0);
  const [done, setDone] = useState(false);
  const [loadingMore, setLoadingMore] = useState(true);
  const [progress, setProgress] = useState(0);
  const [firstDone, setFirstDone] = useState(false);
  const [showOverlay, setShowOverlay] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [dirty, setDirty] = useState<number | null>(null);
  const [relations, setRelations] = useState(new Map<string, BranchRelation>());
  const [loadedAt] = useState(Date.now());
  const [, setTick] = useState(0);
  const pendingTarget = useRef<{ id: string; select: boolean } | null>(null);

  const colorOf = useCallback((lane: number) => laneColors.current.get(lane) ?? 4 + (lane % 4), []);

  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 30000);
    // Show the overlay only for slow loads; avoid a brief flash.
    const ov = setTimeout(() => setShowOverlay(true), 250);
    const uns: Promise<() => void>[] = [
      listen<{ generation: number; page: HistoryPage; cancelled: boolean }>('history-page', (e) => {
        if (e.payload.generation !== generation) return;
        const { page } = e.payload;
        for (const [lane, color] of page.laneColors) laneColors.current.set(lane, color);
        for (const r of page.rows) {
          indexById.current.set(r.id, r.index);
          rowsRef.current.push(r);
        }
        setDone(page.done);
        setLoadingMore(false);
        setFirstDone(true);
        setVersion((v) => v + 1);
      }),
      listen<{ generation: number; loaded: number }>('history-progress', (e) => {
        if (e.payload.generation === generation) setProgress(e.payload.loaded);
      }),
      listen<{ generation: number; message: string }>('history-error', (e) => {
        if (e.payload.generation !== generation) return;
        setLoadingMore(false);
        setFirstDone(true);
        setDone(true);
      }),
      listen<InfoEvent>('repo-info', (e) => {
        const p = e.payload;
        if (p.generation !== generation) return;
        if (p.kind === 'dirty') setDirty(p.count);
        else if (p.kind === 'total') setTotal(p.count);
        else if (p.kind === 'relations') setRelations(new Map(p.relations.map((r) => [r.name, r])));
      }),
    ];
    // Start loading only once the listeners are ready (otherwise the first page could be missed).
    Promise.all(uns).then(() => api.startLoading(generation));
    return () => {
      clearInterval(id);
      clearTimeout(ov);
      uns.forEach((u) => u.then((f) => f()));
    };
  }, [generation]);

  const rows = rowsRef.current;
  const requestMore = useCallback(() => {
    if (done || loadingMore) return;
    setLoadingMore(true);
    api.loadMore(generation);
  }, [done, loadingMore, generation]);

  // ------------------------------------------------------------ HEAD and the working copy
  const headTarget = refs.head.target;
  const headBranch = refs.branches.find((b) => b.isHead) ?? null;
  const headName = refs.head.kind === 'branch' ? refs.head.name : t('wc.detached');
  // The working copy is the first node of the graph (when there is a HEAD commit).
  const off = headTarget ? 1 : 0;

  // ------------------------------------------------------------ panel widths (saved for every repository)
  const [sideW, setSideW] = useState(cfg?.sidebarWidth ?? opened.prefs.sideWidth ?? SIDE.def);
  const [detailW, setDetailW] = useState(cfg?.detailWidth ?? DETAIL.def);
  const collapsed = !!cfg?.detailCollapsed;
  const setCollapsed = (v: boolean) => api.setConfig({ detailCollapsed: v }).catch(() => {});
  const fit = fitPanels(winW, sideW, detailW, collapsed);
  // Too narrow to dock the detail panel: it opens over the graph.
  const narrow = fit.overlay;
  const savePanels = useRef<number>();
  const firstPanels = useRef(true);
  useEffect(() => {
    if (firstPanels.current) { firstPanels.current = false; return; }
    clearTimeout(savePanels.current);
    savePanels.current = window.setTimeout(() => api.setConfig({ sidebarWidth: sideW, detailWidth: detailW }).catch(() => {}), 400);
  }, [sideW, detailW]);

  // ------------------------------------------------------------ column widths (saved per repository)
  const [cols, setCols] = useState<Record<Col, number>>({
    author: opened.prefs.authorWidth ?? COLS_DEFAULT.author,
    id: opened.prefs.idWidth ?? COLS_DEFAULT.id,
    when: opened.prefs.dateWidth ?? COLS_DEFAULT.when,
  });
  // Folded sidebar sections, saved per repository together with the column widths.
  const [fold, setFold] = useState({ branches: !!opened.prefs.branchesCollapsed, tags: !!opened.prefs.tagsCollapsed });
  const savePrefs = useRef<number>();
  useEffect(() => {
    clearTimeout(savePrefs.current);
    savePrefs.current = window.setTimeout(
      () => api.setRepoPrefs(refs.root, {
        authorWidth: cols.author, idWidth: cols.id, dateWidth: cols.when,
        branchesCollapsed: fold.branches, tagsCollapsed: fold.tags,
      }),
      400,
    );
  }, [cols, fold]);

  // ------------------------------------------------------------ selection and branch focus (nothing is persisted)
  const [sel, setSel] = useState<Sel>(restore?.sel ?? null);
  const [focus, setFocus] = useState<string | null>(restore?.focus && refs.branches.some((b) => b.name === restore.focus) ? restore.focus : null);
  const [focusInfo, setFocusInfo] = useState<BranchInfo | null>(null);
  useEffect(() => {
    setFocusInfo(null);
    if (!focus) return;
    let live = true;
    api.branchInfo(focus).then((i) => live && setFocusInfo(i)).catch(() => {});
    return () => {
      live = false;
    };
  }, [focus]);
  const focusTip = focus ? refs.branches.find((b) => b.name === focus)?.tip ?? null : null;
  // Commits the focused branch reaches: rows come newest first (topological), so one pass is enough.
  const reach = useMemo(() => {
    const s = new Set<string>();
    if (!focusTip) return s;
    s.add(focusTip);
    for (const r of rows) if (s.has(r.id)) for (const p of r.parents) s.add(p);
    return s;
  }, [focusTip, rows.length]);
  const own = useMemo(() => new Set(focusInfo?.name === focus ? focusInfo?.uniqueIds ?? [] : []), [focusInfo, focus]);
  const forkPoint = focusInfo?.name === focus && focusInfo?.base ? focusInfo.forkPoint : null;

  const graphRef = useRef<HTMLDivElement>(null);
  const gv = useVirtual(graphRef, rows.length + off, rowH, 10);

  // Load the next page at the end of the history.
  useEffect(() => {
    if (firstDone && !done && gv.last >= rows.length + off - 20) requestMore();
  }, [gv.last, rows.length, firstDone, done]);

  /** Graph position of the selection: 0 is the working copy (when shown), then the commits. */
  const selPos = sel?.kind === 'wc' && off ? 0 : sel?.kind === 'commit' ? (indexById.current.get(sel.id) ?? -1 - off) + off : -1;

  const selectPos = (p: number) => {
    const n = rows.length + off;
    if (!n) return;
    p = Math.max(0, Math.min(n - 1, p));
    if (off && p === 0) setSel({ kind: 'wc' });
    else setSel({ kind: 'commit', id: rows[p - off].id });
    if (p === 0 && graphRef.current) graphRef.current.scrollTop = 0;
    else gv.scrollTo(p);
    if (p >= n - 5) requestMore();
  };

  /** Scrolls the graph to a commit (and selects it); loads more pages if it isn't loaded yet. */
  const revealInGraph = useCallback(
    (id: string, select: boolean) => {
      const i = indexById.current.get(id);
      if (i !== undefined) {
        pendingTarget.current = null;
        if (select) setSel({ kind: 'commit', id });
        gv.scrollTo(i + off, true);
      } else {
        if (select) setSel({ kind: 'commit', id });
        if (!done) {
          pendingTarget.current = { id, select };
          requestMore();
        }
      }
    },
    [gv.scrollTo, off, done, requestMore],
  );
  useEffect(() => {
    const p = pendingTarget.current;
    if (p) revealInGraph(p.id, p.select);
  }, [rows.length]);

  const focusBranch = (name: string, toggle: boolean) => {
    if (toggle && focus === name) {
      clearFocus();
      return;
    }
    setFocus(name);
    setSel({ kind: 'branch', name });
    const b = refs.branches.find((x) => x.name === name);
    const i = b ? indexById.current.get(b.tip) : undefined;
    if (i !== undefined) gv.scrollTo(i + off);
  };
  const clearFocus = () => {
    if (focus && sel?.kind === 'branch' && sel.name === focus) setSel(null);
    setFocus(null);
  };

  // After a reload, scroll back to the commit that was at the top.
  const initialReveal = useRef(false);
  useEffect(() => {
    if (firstDone && !initialReveal.current) {
      initialReveal.current = true;
      const keep = restore?.topId ? indexById.current.get(restore.topId) : undefined;
      if (keep !== undefined && graphRef.current) graphRef.current.scrollTop = (keep + off) * rowH + (restore?.topOffset ?? 0);
    }
  }, [firstDone]);

  if (snapshot) {
    snapshot.current = () => {
      const el = graphRef.current;
      const top = el ? el.scrollTop : 0;
      return { topId: rows[Math.floor(top / rowH) - off]?.id ?? null, topOffset: top % rowH, sel, focus };
    };
  }

  // ------------------------------------------------------------ repository menu, branch context menu
  const [repoMenu, setRepoMenu] = useState(false);
  const [branchMenu, setBranchMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const moveToTip = (name: string) => {
    const b = refs.branches.find((x) => x.name === name);
    if (b) revealInGraph(b.tip, false);
    graphRef.current?.focus();
  };
  const copyBranch = (name: string) => onCopy(name, t('toast.branchCopied'));
  const copyId = (id: string) => onCopy(id, t('toast.copied'));

  if (control) {
    control.current = {
      branches: refs.branches,
      tags: refs.tags,
      rows: () => rowsRef.current,
      done: () => done,
      current: () => (sel?.kind === 'commit' ? sel.id : null),
      branchTarget: () => focus ?? headBranch?.name ?? null,
      focused: () => focus,
      focusBranch: (name) => focusBranch(name, false),
      clearFocus,
      moveToTip,
      openCommit: (id) => {
        setRepoMenu(false);
        revealInGraph(id, true);
      },
      goHead: () => {
        if (headTarget) revealInGraph(headTarget, true);
        graphRef.current?.focus();
      },
      openSwitcher: () => setRepoMenu(true),
      copyBranch,
    };
  }
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  useEffect(() => {
    if (repoMenu) api.listRecent().then(setRecent);
  }, [repoMenu]);

  // ------------------------------------------------------------ keyboard
  const overlayOpen = narrow && !collapsed && (sel?.kind === 'commit' || sel?.kind === 'wc');
  const keyGraph = (e: KeyboardEvent) => {
    // Selecting doesn't reopen a hidden detail panel; Enter (or a double-click) does.
    if (e.key === 'Enter' && collapsed && selPos >= 0) { e.preventDefault(); setCollapsed(false); return; }
    if (e.key === 'Escape') {
      if (overlayOpen) setSel(null);
      else if (focus) clearFocus();
      else return;
      e.preventDefault();
      return;
    }
    const n = rows.length + off;
    if (!n) return;
    const page = Math.max(1, Math.floor(gv.height / rowH) - 1);
    let p = selPos;
    if (e.key === 'ArrowDown') p = p < 0 ? 0 : p + 1;
    else if (e.key === 'ArrowUp') p = p < 0 ? 0 : p - 1;
    else if (e.key === 'PageDown') p = Math.max(0, p) + page;
    else if (e.key === 'PageUp') p = Math.max(0, p) - page;
    else if (e.key === 'Home') p = 0;
    else if (e.key === 'End') p = n - 1;
    else return;
    e.preventDefault();
    selectPos(p);
  };
  // Esc anywhere else: close the floating detail, then clear the focus.
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.palette, .menu')) return;
      if (overlayOpen) setSel(null);
      else if (focus) clearFocus();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });

  // Keys on a branch in the sidebar: context menu (Menu key, Shift+F10).
  const keyBranch = (b: Branch) => (e: KeyboardEvent) => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setBranchMenu({ name: b.name, x: r.left + 24, y: r.bottom - 4 });
    }
  };

  // ------------------------------------------------------------ derived values
  const ago = loadedAgo(loadedAt);
  const graphW = useMemo(() => {
    let m = 1;
    for (let i = Math.max(0, gv.first - off); i < Math.min(gv.last - off, rows.length); i++) m = Math.max(m, rows[i].width);
    return graphWidth(m);
  }, [gv.first, gv.last, rows.length, off]);

  const relTip = (b: Branch) => {
    const r = relations.get(b.name);
    if (!r || !r.base) return b.name;
    return t('branch.tip', { name: b.name, base: r.base, ahead: count('plural.ahead', r.ahead), behind: count('plural.ahead', r.behind) });
  };

  const branchOf = (row: GraphRow) => row.refs.find((r) => r.kind === 'branch')?.name;
  const loadingOverlay = !firstDone && showOverlay;
  const progressTotal = total ? Math.min(total, cfg?.pageSize ?? 2000) : null;
  const pct = progressTotal ? Math.min(100, Math.round((progress / progressTotal) * 100)) : null;

  // HEAD lane for the working-copy node and its dashed link: the column of the HEAD commit once it is loaded.
  const headIndex = headTarget ? indexById.current.get(headTarget) : undefined;
  const headRow = headIndex !== undefined ? rows[headIndex] : undefined;
  const headColumn = headRow?.column ?? 0;
  const headColor = headRow ? colorOf(headRow.lane) : headBranch?.color ?? 0;
  const changes = dirty === null ? '…' : dirty ? count('plural.change', dirty) : t('wc.clean');
  const uncommitted = dirty === null ? '…' : dirty ? count('plural.uncommitted', dirty) : t('wc.clean');
  /** Right side of a branch row: ↑ahead ↓behind against its base, "base" for a base branch, "merged" when nothing is its own. */
  const relLabel = (name: string) => {
    const r = relations.get(name);
    if (!r) return '';
    if (!r.base) return [...relations.values()].some((x) => x.base === name) ? t('side.base') : '';
    if (r.ahead === 0) return r.behind > 0 ? t('side.merged') : '';
    return `↑${num(r.ahead)}${r.behind > 0 ? ` ↓${num(r.behind)}` : ''}`;
  };

  const synced = firstDone ? t('repo.synced', { ago: ago.short }) : t('ago.loading');
  const syncedTitle = firstDone ? t('repo.syncedAt', { time: dateLong(Math.floor(loadedAt / 1000)) }) : t('agoLong.loading');
  const colorOfCommit = (id: string) => {
    const i = indexById.current.get(id);
    return i !== undefined ? colorOf(rows[i].lane) : headBranch?.color ?? 0;
  };

  // ------------------------------------------------------------ splitter and column resizing
  const dragWidth = (get: () => number, set: (w: number) => void, sign: 1 | -1, min: number, max: number) => (e: PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = get();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.classList.add('active');
    const move = (ev: PointerEvent) => set(Math.max(min, Math.min(max, start + sign * (ev.clientX - startX))));
    const up = () => {
      el.classList.remove('active');
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const setCol = (c: Col) => (w: number) => setCols((old) => ({ ...old, [c]: w }));
  // A column handle sits on the left edge of its column: dragging left widens it.
  const colHandle = (c: Col, label: string) => (
    <span class="col-handle" role="separator" aria-orientation="vertical" aria-label={t('history.resize', { col: label })}
      aria-valuenow={cols[c]} aria-valuemin={COL_MIN} aria-valuemax={COL_MAX} tabIndex={0}
      onPointerDown={dragWidth(() => cols[c], setCol(c), -1, COL_MIN, COL_MAX)}
      onDblClick={() => setCol(c)(COLS_DEFAULT[c])}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 32 : 8;
        if (e.key === 'ArrowLeft') { e.preventDefault(); setCol(c)(Math.min(COL_MAX, cols[c] + step)); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); setCol(c)(Math.max(COL_MIN, cols[c] - step)); }
      }} />
  );

  const n = rows.length + off;
  const panel = (overlay: boolean) => (
    <DetailPanel sel={sel} refs={refs} overlay={overlay} width={fit.detail} underControls={isWin} branchInfo={focusInfo} relations={relations}
      labelsOf={(id) => rows.find((r) => r.id === id)?.refs ?? []}
      dirty={dirty} total={total} colorOfCommit={colorOfCommit}
      canStep={{ prev: selPos > 0, next: selPos >= 0 && (selPos < n - 1 || !done) }}
      onStep={(d) => selPos >= 0 && selectPos(selPos + d)}
      onSelectCommit={(id) => revealInGraph(id, true)}
      onCopyId={copyId}
      onClose={() => { setSel(null); graphRef.current?.focus(); }} />
  );
  const focusBranchObj = focus ? refs.branches.find((b) => b.name === focus) : null;

  return (
    <div class={'main' + (narrow ? ' narrow' : '')}>
      {isWin && <WindowControls />}
      <div class="cols">
        {/* ---------------------------------------------- 1. repository, working copy, branches and tags */}
        <nav aria-label={t('side.label')} class="side" style={{ width: `${fit.side}px` }}>
          <div class="side-head" data-tauri-drag-region>
            {isMac && <div class="side-top-mac" data-tauri-drag-region />}
            <div class="repo-card">
              <button type="button" class="repo-btn row-hover" title={refs.root} aria-haspopup="menu" aria-expanded={repoMenu} onClick={() => setRepoMenu(!repoMenu)}>
                <span class="repo-icon"><IconFolder size={15} color="var(--accent)" width={1.9} /></span>
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
                  <span class="head ellipsis" style={{ fontSize: '13.5px', fontWeight: 700 }}>{refs.name}</span>
                  <span class="muted ellipsis" style={{ fontSize: '11px' }} title={syncedTitle} role="status">{synced}</span>
                </span>
              </button>
              <button type="button" class="icon-btn flat row-hover repo-reload" aria-label={t('repo.reload', { shortcut: shortcuts.reload })}
                title={t('repo.reload', { shortcut: shortcuts.reload })} onClick={onReload}>
                <IconReload size={14} />
              </button>
            </div>
            {repoMenu && (
              <RepoMenu recent={recent} current={refs.root} onClose={() => setRepoMenu(false)}
                onOpen={(p) => { setRepoMenu(false); if (p !== refs.root) onOpenPath(p); }}
                onPick={() => { setRepoMenu(false); onPick(); }}
                onCloseRepo={() => { setRepoMenu(false); onClose(); }} />
            )}
            {off === 1 && (
              <>
                <div class="side-label">{t('side.workingCopy')}</div>
                <button type="button" class={'wc-row row-hover' + (sel?.kind === 'wc' ? ' on' : '')} aria-pressed={sel?.kind === 'wc'}
                  aria-label={t('wc.rowLabel', { branch: headName, changes })} title={t('wc.rowLabel', { branch: headName, changes })}
                  onClick={() => { setSel({ kind: 'wc' }); if (graphRef.current) graphRef.current.scrollTop = 0; }}>
                  <span class="wc-ring" style={{ borderColor: laneVar(headColor) }} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.3 }}>
                    <span class="ellipsis wc-branch"><BranchName name={headName} /></span>
                    <span class="ellipsis muted wc-sub">{uncommitted}</span>
                  </span>
                  <span class="head-chip">HEAD</span>
                </button>
              </>
            )}
          </div>
          <div class="side-scroll">
            <div class="side-sec">
            <SectionHead label={t('side.branches')} count={refs.branches.length} folded={fold.branches}
              onToggle={() => setFold((f) => ({ ...f, branches: !f.branches }))} />
            {!fold.branches && refs.branches.length === 0 && <div class="muted side-empty">{t('side.noBranches')}</div>}
            {!fold.branches && refs.branches.map((b) => {
              const on = focus === b.name;
              return (
                <button type="button" key={b.name} data-branch={b.name}
                  class={'sb-row branch row-hover' + (b.isHead || on ? ' strong' : '') + (on ? ' on' : '') + (branchMenu?.name === b.name ? ' ctx' : '')}
                  title={relTip(b)} aria-pressed={on} aria-haspopup="menu" aria-keyshortcuts="Shift+F10"
                  onClick={() => focusBranch(b.name, true)}
                  onKeyDown={keyBranch(b)}
                  onContextMenu={(e) => { e.preventDefault(); setBranchMenu({ name: b.name, x: e.clientX, y: e.clientY }); }}>
                  <span class="dot8" style={{ background: laneVar(b.color) }} />
                  <span class="ellipsis sb-name"><BranchName name={b.name} /></span>
                  <span class="sb-right" aria-hidden="true">{relLabel(b.name)}</span>
                </button>
              );
            })}
            </div>
            <div class="side-sec">
            <SectionHead label={t('side.tags')} count={refs.tags.length} folded={fold.tags}
              onToggle={() => setFold((f) => ({ ...f, tags: !f.tags }))} />
            {!fold.tags && refs.tags.length === 0 && <div class="muted side-empty">{t('side.noTags')}</div>}
            {!fold.tags && refs.tags.map((g) => (
              <button type="button" key={g.name} class={'sb-row tag-row row-hover' + (sel?.kind === 'commit' && sel.id === g.target ? ' picked' : '')}
                onClick={() => revealInGraph(g.target, true)} title={g.name}>
                <IconTag size={14} color="var(--muted)" />
                <span class="ellipsis sb-name">{g.name}</span>
                <span class="mono sb-right">{g.target.slice(0, 7)}</span>
              </button>
            ))}
            </div>
          </div>
          <div class="side-foot">
            <button type="button" class="side-settings row-hover" title={t('side.settingsTitle', { shortcut: shortcuts.settings })} onClick={() => api.openSettings()}>
              <IconSliders size={14} />
              <span style={{ flex: 1 }}>{t('side.settings')}</span>
              <span class="muted" style={{ fontSize: '11.5px', fontWeight: 400 }}>{shortcuts.settings}</span>
            </button>
          </div>
        </nav>
        <PanelDivider label={t('panel.resizeSide')} value={fit.side} min={SIDE.min} max={sideMax(winW, fit)} def={SIDE.def} sign={1} onChange={setSideW} />

        {/* ---------------------------------------------- 2. history graph */}
        <section aria-label={t('history.title')} class="hist"
          style={{ ['--col-author' as string]: `${cols.author}px`, ['--col-id' as string]: `${cols.id}px`, ['--col-when' as string]: `${cols.when}px` }}>
          <div class={'hist-head' + ((narrow || collapsed) && isWin ? ' under-controls' : '')} data-tauri-drag-region>
            <h2 data-tauri-drag-region>{t('history.title')}</h2>
            {focusBranchObj && (
              <span class="focus-chip" title={t('focus.chipTitle', { name: focusBranchObj.name })}
                style={{ borderColor: laneVar(focusBranchObj.color), background: laneHalo(focusBranchObj.color), color: laneFg(focusBranchObj.color) }}>
                <span class="dot7" style={{ background: laneVar(focusBranchObj.color) }} />
                <span class="ellipsis"><BranchName name={focusBranchObj.name} /></span>
                <button type="button" aria-label={t('focus.clear', { name: focusBranchObj.name })} title={t('focus.clear', { name: focusBranchObj.name })}
                  onClick={() => { clearFocus(); graphRef.current?.focus(); }}>
                  <IconClose size={11} />
                </button>
              </span>
            )}
            {focusBranchObj && <span class="focus-note muted">{t('focus.dimmed')}</span>}
            <span class="drag-fill" data-tauri-drag-region />
            <button type="button" class="palette-btn hov" aria-label={t('palette.label')} title={t('palette.buttonTitle', { shortcut: shortcuts.palette })}
              onClick={onPalette}>
              <IconCmdKey size={15} />
              <span class="kbd-chip">{shortcuts.palette}</span>
            </button>
          </div>
          <div class="ghead" role="presentation">
            <span class="gh-msg" style={{ paddingLeft: `${graphW + 8}px` }}>{t('history.colMessage')}</span>
            <span class="gh-col" style={{ width: 'var(--col-author)' }}>{colHandle('author', t('history.colAuthor'))}{t('history.colAuthor')}</span>
            <span class="gh-col" style={{ width: 'var(--col-id)' }}>{colHandle('id', t('history.colId'))}{t('history.colId')}</span>
            <span class="gh-col right" style={{ width: 'var(--col-when)' }}>{colHandle('when', t('history.colWhen'))}{t('history.colWhen')}</span>
          </div>
          <div ref={graphRef} class="vscroll" tabIndex={0} role="listbox" aria-label={t('history.title')} onKeyDown={keyGraph}
            aria-activedescendant={selPos >= 0 ? `g-${selPos - off}` : undefined}>
            <div style={{ height: `${n * rowH + 8 + (loadingMore && firstDone ? 36 : 0)}px` }} />
            {off === 1 && gv.first === 0 && (
              <div id={`g--1`} class={'grow wc' + (sel?.kind === 'wc' ? ' sel' : '')} role="option" aria-selected={sel?.kind === 'wc'}
                aria-label={t('wc.rowLabel', { branch: headName, changes })} style={{ top: '0px' }}
                onClick={() => setSel({ kind: 'wc' })}>
                <WcCell width={graphW} height={rowH} column={headColumn} color={headColor} joins={headIndex !== undefined} />
                <span class="gsubj" style={{ flex: 1 }}><span class="wc-title">{t('side.workingCopy')}</span><span class="muted"> · {uncommitted}</span></span>
                <span class="gcol" style={{ width: 'var(--col-author)' }} />
                <span class="gcol" style={{ width: 'var(--col-id)' }} />
                <span class="gcol right" style={{ width: 'var(--col-when)' }}>{t('when.now')}</span>
              </div>
            )}
            {rows.slice(Math.max(0, gv.first - off), Math.max(0, gv.last - off)).map((row) => {
              const isSel = sel?.kind === 'commit' && sel.id === row.id;
              const br = branchOf(row);
              const dim = !!focus && !reach.has(row.id);
              const mine = own.has(row.id);
              const wc = headIndex !== undefined && row.index <= headIndex ? { column: headColumn, color: headColor, end: row.index === headIndex } : undefined;
              return (
                <div id={`g-${row.index}`} key={row.id} role="option" aria-selected={isSel}
                  aria-label={br ? t('history.rowLabel', { short: row.short, branch: br, subject: row.subject }) : t('history.rowLabelNoBranch', { short: row.short, subject: row.subject })}
                  class={'grow' + (isSel ? ' sel' : '') + (dim ? ' dim' : '') + (mine ? ' own' : '')}
                  title={`${row.subject}\n${row.author} · ${dateLong(row.time)}`}
                  style={{ top: `${(row.index + off) * rowH}px` }}
                  onClick={() => setSel({ kind: 'commit', id: row.id })}
                  onDblClick={() => collapsed && setCollapsed(false)}>
                  <GraphCell row={row} colorOf={colorOf} width={graphW} height={rowH} isHead={row.id === headTarget} wc={wc} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {row.refs.map((r) => <RefChip key={r.kind + r.name} r={r} />)}
                    {forkPoint === row.id && <span class="ref fork-chip">{t('focus.forked', { base: focusInfo!.base! })}</span>}
                    <span class="gsubj" style={{ color: row.parents.length > 1 ? 'var(--muted)' : 'var(--text)' }}>{row.subject}</span>
                  </span>
                  <span class="gcol" style={{ width: 'var(--col-author)' }}>{row.author}</span>
                  <span class="gcol mono gid" style={{ width: 'var(--col-id)' }}>{row.short}</span>
                  <span class="gcol right" style={{ width: 'var(--col-when)' }}>{when(row.time)}</span>
                </div>
              );
            })}
            {loadingMore && firstDone && <div class="more" style={{ top: `${n * rowH}px` }}>{t('history.loadingMore')}</div>}
            {firstDone && rows.length === 0 && <div class="muted" style={{ position: 'absolute', inset: '32px 16px auto', textAlign: 'center' }}>{t('history.empty')}</div>}
          </div>
        </section>

        {/* ---------------------------------------------- 3. detail panel (floats over the graph in a narrow window) */}
        {!narrow && fit.detail > 0 && (
          <>
            <PanelDivider label={t('panel.resizeDetail')} value={fit.detail} min={DETAIL.min} max={detailMax(winW, fit)} def={DETAIL.def} sign={-1} onChange={setDetailW}
              onCollapse={() => setCollapsed(true)} />
            {panel(false)}
          </>
        )}
        {collapsed && !narrow && (
          <EdgeReopen last={Math.min(detailW, detailMax(winW, fitPanels(winW, sideW, detailW, false)))}
            max={detailMax(winW, fitPanels(winW, sideW, detailW, false))}
            onOpen={(w) => { setDetailW(w); setCollapsed(false); }} />
        )}
        {overlayOpen && (
          <>
            <div class="dp-backdrop" style={{ left: `${fit.side}px` }} onMouseDown={() => setSel(null)} />
            {panel(true)}
          </>
        )}

        {/* ---------------------------------------------- loading a large repository: covers only the graph */}
        {loadingOverlay && (
          <div class="scrim" role="status" style={{ left: `${fit.side + 1}px`, right: narrow || !fit.detail ? '0px' : `${fit.detail + 1}px` }}>
            <div class="loading-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" class="spin">
                  <circle cx="12" cy="12" r="9" stroke="var(--track)" />
                  <path d="M12 3a9 9 0 0 1 9 9" stroke="var(--accent)" />
                </svg>
                <span class="head" style={{ fontWeight: 700, fontSize: '15px' }}>{t('loading.title')}</span>
              </div>
              <div class={'progress' + (pct === null ? ' indeterminate' : '')}><div style={pct !== null ? { width: `${pct}%` } : undefined} /></div>
              <div class="muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px' }}>
                <span>{progressTotal ? t('loading.of', { loaded: num(progress), total: count('plural.commit', progressTotal) }) : t('loading.count', { loaded: count('plural.commit', progress) })}</span>
                <span>{pct !== null ? `${pct} %` : ''}</span>
              </div>
              <button type="button" class="btn hov" style={{ alignSelf: 'flex-end' }} onClick={() => { api.cancelLoading(); if (!rows.length) onClose(); }}>{t('loading.cancel')}</button>
            </div>
          </div>
        )}
      </div>

      {branchMenu && (
        <BranchMenu name={branchMenu.name} x={branchMenu.x} y={branchMenu.y}
          onClose={(refocus) => {
            const name = branchMenu.name;
            setBranchMenu(null);
            if (refocus) (document.querySelector(`[data-branch="${CSS.escape(name)}"]`) as HTMLElement | null)?.focus();
          }}
          onTip={() => moveToTip(branchMenu.name)}
          onCopy={() => copyBranch(branchMenu.name)} />
      )}
    </div>
  );
}

/** The working copy: a dashed hollow dot on the HEAD lane, dashed down to the HEAD commit. */
function WcCell({ width, height, column, color, joins }: { width: number; height: number; column: number; color: number; joins: boolean }) {
  const mid = height / 2;
  const cx = laneX(column);
  const c = laneVar(color);
  return (
    <svg width={width} height={height} style={{ flex: `0 0 ${width}px`, overflow: 'visible' }} aria-hidden="true">
      {joins && <path d={`M${cx} ${mid + 5}V${height}`} stroke={c} stroke-width="2" stroke-dasharray="3 3" fill="none" opacity=".8" />}
      <circle cx={cx} cy={mid} r="4" fill="var(--hist)" stroke={c} stroke-width="2" stroke-dasharray="2.4 1.8" />
    </svg>
  );
}

/** Context menu of a branch: right-click, Menu key or Shift+F10. */
function BranchMenu({ name, x, y, onClose, onTip, onCopy }: {
  name: string; x: number; y: number; onClose: (refocus: boolean) => void; onTip: () => void; onCopy: () => void;
}) {
  const items = [
    { id: 'branchTip', label: t('branchMenu.tip'), icon: <IconTarget size={16} />, run: onTip },
    { id: 'copyBranch', label: t('branchMenu.copy'), icon: <IconCopy size={16} />, run: onCopy },
  ];
  const [focus, setFocus] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Keep the menu inside the window.
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - w - 8)), top: Math.max(8, Math.min(y, window.innerHeight - h - 8)) });
    el.focus();
  }, [x, y]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose(false);
    };
    const blur = () => onClose(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const act = (i: number) => {
    // Moving the graph focuses it; copying gives focus back to the branch.
    onClose(items[i].id !== 'branchTip');
    items[i].run();
  };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); setFocus((f) => (f + 1) % items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFocus((f) => (f - 1 + items.length) % items.length); }
    else if (e.key === 'Home') { e.preventDefault(); setFocus(0); }
    else if (e.key === 'End') { e.preventDefault(); setFocus(items.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(focus); }
    else if (e.key === 'Escape' || e.key === 'Tab' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); onClose(true); }
  };
  return (
    <div ref={ref} class="menu ctx-menu" role="menu" aria-label={t('branchMenu.label', { name })} tabIndex={-1} onKeyDown={onKey}
      aria-activedescendant={`bm-${focus}`} style={{ left: `${pos.left}px`, top: `${pos.top}px` }}>
      <div class="section-label ellipsis" style={{ padding: '6px 10px 4px' }}>{name}</div>
      {items.map((it, i) => (
        <div id={`bm-${i}`} key={it.id} role="menuitem" class={'menu-item' + (focus === i ? ' focus' : '')}
          onMouseEnter={() => setFocus(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => act(i)}>
          <span style={{ color: 'var(--muted)', display: 'grid' }}>{it.icon}</span>
          <span style={{ flex: 1 }}>{it.label}</span>
        </div>
      ))}
    </div>
  );
}

function RepoMenu({ recent, current, onOpen, onPick, onCloseRepo, onClose }: {
  recent: RecentEntry[]; current: string; onOpen: (p: string) => void; onPick: () => void; onCloseRepo: () => void; onClose: () => void;
}) {
  const items = recent.filter((r) => r.exists);
  const count = items.length + 2;
  const [focus, setFocus] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const close = (e: MouseEvent) => {
      const btn = ref.current?.parentElement?.querySelector('.repo-btn');
      if (!ref.current?.contains(e.target as Node) && !btn?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);
  const act = (i: number) => {
    if (i < items.length) onOpen(items[i].path);
    else if (i === items.length) onPick();
    else onCloseRepo();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setFocus((f) => (f + 1) % count); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFocus((f) => (f - 1 + count) % count); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(focus); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); (ref.current?.parentElement?.querySelector('.repo-btn') as HTMLElement)?.focus(); }
  };
  return (
    <div ref={ref} class="menu" role="menu" aria-label={t('repo.recent')} tabIndex={-1} onKeyDown={onKey}>
      <div class="section-label" style={{ padding: '6px 10px 4px' }}>{t('repo.recent')}</div>
      {items.map((r, i) => {
        const cur = r.path === current;
        return (
          <button type="button" key={r.path} role="menuitem" class={'menu-item' + (cur ? ' current' : '') + (focus === i ? ' focus' : '')}
            style={{ minHeight: '44px' }} onMouseEnter={() => setFocus(i)} onClick={() => act(i)} title={r.path}>
            <IconFolder size={16} />
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.3 }}>
              <span style={{ fontWeight: 600 }}>{r.name}</span>
              <span class="sub ellipsis" style={{ fontSize: '11.5px', color: cur ? undefined : 'var(--muted)' }}>{r.path}</span>
            </span>
            {cur && <span role="img" aria-label={t('repo.current')}><IconCheck size={16} /></span>}
          </button>
        );
      })}
      <div class="menu-sep" />
      <button type="button" role="menuitem" class={'menu-item' + (focus === items.length ? ' focus' : '')} onMouseEnter={() => setFocus(items.length)} onClick={() => act(items.length)}>
        <IconFolderPlus size={16} color="var(--accent)" />
        <span style={{ flex: 1 }}>{t('repo.openOther')}</span>
        <span class="muted" style={{ fontSize: '11.5px' }}>{shortcuts.open}</span>
      </button>
      <button type="button" role="menuitem" class={'menu-item' + (focus === items.length + 1 ? ' focus' : '')} onMouseEnter={() => setFocus(items.length + 1)} onClick={() => act(items.length + 1)}>
        <IconClose size={16} color="var(--muted)" width={1.8} />
        <span style={{ flex: 1 }}>{t('repo.close')}</span>
        <span class="muted" style={{ fontSize: '11.5px' }}>{shortcuts.close}</span>
      </button>
    </div>
  );
}
