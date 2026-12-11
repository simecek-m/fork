// Main window: branches and tags | history graph (Message, Author, ID, Date).
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  api, type Branch, type BranchRelation, type GraphRow, type HistoryPage, type InfoEvent, type Opened, type RecentEntry,
} from '../api';
import { useConfig } from '../appearance';
import { key } from '../commands';
import { IconCheck, IconChevron, IconClose, IconCopy, IconFolder, IconFolderPlus, IconReload, IconSearch, IconSliders, IconTag, IconTarget, IconWindow } from '../components/icons';
import { dateLong, dateShort, loadedAgo } from '../format';
import { count, num, t } from '../i18n';
import { isMac, shortcuts } from '../platform';
import { laneHalo, laneVar } from '../tokens';
import { CommitDialog } from './CommitDialog';
import type { RepoControl } from './CommandPalette';
import { GraphCell, RefChip, graphWidth, laneX } from './graph';
import { useRowHeight, useVirtual } from './virtual';

const SIDE_DEFAULT = 248;
/** Default widths of the Author, ID and Date columns. */
const COLS_DEFAULT = { author: 140, id: 84, date: 124 };
const COL_MIN = 56;
const COL_MAX = 360;

/** What a reload keeps: the commit at the top of the graph and the open detail. */
export interface ViewState {
  topId: string | null;
  topOffset: number;
  detail: { id: string } | null;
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

type Col = 'author' | 'id' | 'date';

export function RepoView({ opened, restore, snapshot, control, onPalette, onCopy, onOpenPath, onPick, onClose, onReload }: Props) {
  const { refs, generation } = opened;
  const cfg = useConfig();
  const rowH = useRowHeight();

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
  const [counts, setCounts] = useState(new Map<string, number>());
  const [loadedAt] = useState(Date.now());
  const [, setTick] = useState(0);
  const pendingTarget = useRef<string | null>(null);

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
        else if (p.kind === 'count') setCounts((m) => new Map(m).set(p.name, p.count));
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

  // ------------------------------------------------------------ HEAD
  // There is no branch selection: the sidebar highlights only the checked-out branch.
  const headTarget = refs.head.target;
  const headBranch = refs.branches.find((b) => b.isHead) ?? null;

  // ------------------------------------------------------------ column widths (saved per repository)
  const [sideW, setSideW] = useState(opened.prefs.sideWidth ?? SIDE_DEFAULT);
  const [cols, setCols] = useState<Record<Col, number>>({
    author: opened.prefs.authorWidth ?? COLS_DEFAULT.author,
    id: opened.prefs.idWidth ?? COLS_DEFAULT.id,
    date: opened.prefs.dateWidth ?? COLS_DEFAULT.date,
  });
  const savePrefs = useRef<number>();
  useEffect(() => {
    clearTimeout(savePrefs.current);
    savePrefs.current = window.setTimeout(
      () => api.setRepoPrefs(refs.root, { sideWidth: sideW, authorWidth: cols.author, idWidth: cols.id, dateWidth: cols.date }),
      400,
    );
  }, [sideW, cols]);

  // ------------------------------------------------------------ focus, detail
  // Uncommitted changes take the first row of the graph; commits follow.
  const off = dirty ? 1 : 0;
  const [focusGraph, setFocusGraph] = useState<number>(-1);
  const [detail, setDetail] = useState<{ id: string } | null>(restore?.detail ?? null);
  const graphRef = useRef<HTMLDivElement>(null);
  const gv = useVirtual(graphRef, rows.length + off, rowH, 10);
  const scrollToRow = useCallback((i: number, center = false) => gv.scrollTo(i + off, center), [gv.scrollTo, off]);

  // Load the next page at the end of the history.
  useEffect(() => {
    if (firstDone && !done && gv.last >= rows.length + off - 20) requestMore();
  }, [gv.last, rows.length, firstDone, done]);

  /** Scrolls the graph to a commit; loads more pages if it isn't loaded yet. */
  const revealInGraph = useCallback(
    (id: string) => {
      const i = indexById.current.get(id);
      if (i !== undefined) {
        pendingTarget.current = null;
        setFocusGraph(i);
        scrollToRow(i, true);
      } else if (!done) {
        pendingTarget.current = id;
        requestMore();
      }
    },
    [scrollToRow, done, requestMore],
  );
  useEffect(() => {
    if (pendingTarget.current) revealInGraph(pendingTarget.current);
  }, [rows.length]);


  // The dirty row arrives after the first rows: keep the same commits in view.
  const prevOff = useRef(off);
  useLayoutEffect(() => {
    const el = graphRef.current;
    if (el && prevOff.current !== off && el.scrollTop > 0) el.scrollTop += (off - prevOff.current) * rowH;
    prevOff.current = off;
  }, [off]);

  // After a reload, scroll back to the commit that was at the top.
  const initialReveal = useRef(false);
  useEffect(() => {
    if (firstDone && !initialReveal.current) {
      initialReveal.current = true;
      const keep = restore?.topId ? indexById.current.get(restore.topId) : undefined;
      if (keep !== undefined && graphRef.current) {
        graphRef.current.scrollTop = (keep + off) * rowH + (restore?.topOffset ?? 0);
        if (restore?.detail) setFocusGraph(indexById.current.get(restore.detail.id) ?? -1);
      }
    }
  }, [firstDone]);

  const openDetail = (id: string) => {
    setRepoMenu(false);
    setDetail({ id });
  };

  const stepDetail = (delta: number) => {
    if (!detail) return;
    const i = indexById.current.get(detail.id) ?? -1;
    const n = i + delta;
    if (i >= 0 && n >= 0 && n < rows.length) {
      setDetail({ id: rows[n].id });
      setFocusGraph(n);
      scrollToRow(n);
      if (n >= rows.length - 5) requestMore();
    }
  };

  if (snapshot) {
    snapshot.current = () => {
      const el = graphRef.current;
      const top = el ? el.scrollTop : 0;
      return {
        topId: rows[Math.floor(top / rowH) - off]?.id ?? null,
        topOffset: top % rowH,
        detail,
      };
    };
  }

  // ------------------------------------------------------------ repository menu, branch context menu
  const [repoMenu, setRepoMenu] = useState(false);
  const [branchMenu, setBranchMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const openBranchWindow = (name: string) => {
    api.openBranchWindow(name).catch(() => {});
  };
  const moveToTip = (name: string) => {
    const b = refs.branches.find((x) => x.name === name);
    if (b) revealInGraph(b.tip);
    graphRef.current?.focus();
  };
  const copyBranch = (name: string) => onCopy(name, t('toast.branchCopied'));

  if (control) {
    control.current = {
      branches: refs.branches,
      tags: refs.tags,
      rows: () => rowsRef.current,
      done: () => done,
      current: () => detail?.id ?? (focusGraph >= 0 ? rows[focusGraph]?.id : null) ?? null,
      branchTarget: () => headBranch?.name ?? null,
      selectBranch: (name) => moveToTip(name),
      openCommit: (id) => {
        openDetail(id);
        revealInGraph(id);
      },
      goHead: () => {
        if (headTarget) revealInGraph(headTarget);
        graphRef.current?.focus();
      },
      openSwitcher: () => setRepoMenu(true),
      openBranchWindow,
      copyBranch,
    };
  }
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  useEffect(() => {
    if (repoMenu) api.listRecent().then(setRecent);
  }, [repoMenu]);

  // ------------------------------------------------------------ derived texts
  const ago = loadedAgo(loadedAt);
  const graphW = useMemo(() => {
    let m = 1;
    for (let i = Math.max(0, gv.first - off); i < Math.min(gv.last - off, rows.length); i++) m = Math.max(m, rows[i].width);
    return graphWidth(m);
  }, [gv.first, gv.last, rows.length, off]);

  const relText = (b: Branch) => {
    if (b.kind === 'main') return t('branch.main');
    const r = relations.get(b.name);
    if (!r) return '';
    if (!r.base) return t('branch.unknown');
    return r.ahead ? t('branch.rel', { base: r.base, ahead: num(r.ahead), behind: num(r.behind) }) : t('branch.merged', { base: r.base });
  };
  const relTip = (b: Branch) => {
    const r = relations.get(b.name);
    if (!r || !r.base) return b.name;
    return t('branch.tip', { name: b.name, base: r.base, ahead: count('plural.ahead', r.ahead), behind: count('plural.ahead', r.behind) });
  };

  const branchOf = (row: GraphRow) => row.refs.find((r) => r.kind === 'branch')?.name;
  const loadingOverlay = !firstDone && showOverlay;
  const progressTotal = total ? Math.min(total, cfg?.pageSize ?? 2000) : null;
  const pct = progressTotal ? Math.min(100, Math.round((progress / progressTotal) * 100)) : null;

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

  const inspector = cfg?.detailMode === 'inspector';
  const detailView = detail && (
    <CommitDialog id={detail.id} mode={inspector ? 'inspector' : 'dialog'} colorOf={(id) => {
      const i = indexById.current.get(id);
      return i !== undefined ? colorOf(rows[i].lane) : headBranch?.color ?? 0;
    }}
      branchColor={(name) => refs.branches.find((b) => b.name === name)?.color ?? 0}
      onClose={() => {
        setDetail(null);
        graphRef.current?.focus();
      }}
      onOpen={(id) => { setDetail({ id }); revealInGraph(id); }}
      onStep={stepDetail} />
  );

  // ------------------------------------------------------------ keyboard navigation in the graph
  const keyGraph = (e: KeyboardEvent) => {
    if (!rows.length) return;
    let i = focusGraph < 0 ? 0 : focusGraph;
    const page = Math.max(1, Math.floor(gv.height / rowH) - 1);
    if (e.key === 'ArrowDown') i++;
    else if (e.key === 'ArrowUp') i--;
    else if (e.key === 'PageDown') i += page;
    else if (e.key === 'PageUp') i -= page;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = rows.length - 1;
    else if (e.key === 'Enter' && focusGraph >= 0 && !e.altKey) { openDetail(rows[focusGraph].id); return; }
    else return;
    e.preventDefault();
    i = Math.max(0, Math.min(rows.length - 1, i));
    setFocusGraph(i);
    // Home also shows the uncommitted-changes row above the first commit.
    if (i === 0 && graphRef.current) graphRef.current.scrollTop = 0;
    else scrollToRow(i);
    // The inspector follows the focused commit.
    if (inspector && detail) setDetail({ id: rows[i].id });
  };

  // Keys on a branch in the sidebar: context menu (Menu key, Shift+F10), new window (Alt+Enter / ⌥↵).
  const keyBranch = (b: Branch) => (e: KeyboardEvent) => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setBranchMenu({ name: b.name, x: r.left + 24, y: r.bottom - 4 });
    } else if (e.altKey && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      openBranchWindow(b.name);
    }
  };

  // HEAD lane for the uncommitted-changes row: the column of the HEAD commit when it is loaded.
  const headIndex = headTarget ? indexById.current.get(headTarget) : undefined;
  const headRow = headIndex !== undefined ? rows[headIndex] : undefined;
  const headColumn = headRow?.column ?? 0;
  const headColor = headRow ? colorOf(headRow.lane) : refs.branches.find((b) => b.isHead)?.color ?? 0;

  const refreshed = firstDone ? t('history.refreshed', { ago: ago.short }) : t('ago.loading');
  const refreshedTitle = firstDone ? t('history.refreshedAt', { time: dateLong(Math.floor(loadedAt / 1000)) }) : t('agoLong.loading');

  return (
    <div class="main">
      <div class="cols">
        {/* ---------------------------------------------- 1. branches and tags */}
        <nav aria-label={t('side.label')} class="side" style={{ width: `${sideW}px` }}>
          {isMac && <div class="side-top-mac drag" data-tauri-drag-region />}
          <div style={{ flex: '0 0 auto', position: 'relative', padding: isMac ? '0 8px 10px' : '8px 8px 10px' }}>
            <button type="button" class="repo-btn hov" aria-haspopup="menu" aria-expanded={repoMenu} title={t('repo.switch')}
              onClick={() => setRepoMenu(!repoMenu)}>
              <span class="repo-icon"><IconFolder size={16} color="var(--accent)" width={1.9} /></span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                <span class="head ellipsis" style={{ fontSize: '13.5px', fontWeight: 700 }}>{refs.name}</span>
                <span class="muted ellipsis" style={{ fontSize: '11px' }}>{refs.root}</span>
              </span>
              <IconChevron size={14} color="var(--muted)" />
            </button>
            {repoMenu && (
              <RepoMenu recent={recent} current={refs.root} onClose={() => setRepoMenu(false)}
                onOpen={(p) => { setRepoMenu(false); if (p !== refs.root) onOpenPath(p); }}
                onPick={() => { setRepoMenu(false); onPick(); }}
                onCloseRepo={() => { setRepoMenu(false); onClose(); }} />
            )}
          </div>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '0 8px 12px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div class="section-label" style={{ display: 'flex', alignItems: 'center', height: '36px', padding: '0 10px' }}>{t('side.branches')}</div>
              {refs.branches.length === 0 && <div class="muted" style={{ padding: '0 10px', fontSize: '12.5px' }}>{t('side.noBranches')}</div>}
              {refs.branches.map((b) => {
                const c = counts.get(b.name);
                // A plain click does nothing (no selection, no checkout); actions are in the context menu.
                return (
                  <button type="button" key={b.name} data-branch={b.name} class={'branch' + (b.isHead ? ' head' : ' row-hover') + (branchMenu?.name === b.name ? ' ctx' : '')}
                    style={b.isHead ? { ['--bar' as string]: laneVar(b.color) } : undefined}
                    title={relTip(b)} aria-current={b.isHead ? 'true' : undefined} aria-haspopup="menu" aria-keyshortcuts="Shift+F10 Alt+Enter"
                    onKeyDown={keyBranch(b)}
                    onContextMenu={(e) => { e.preventDefault(); setBranchMenu({ name: b.name, x: e.clientX, y: e.clientY }); }}>
                    <span class="dot8" style={{ background: laneVar(b.color), boxShadow: `0 0 0 3px ${laneHalo(b.color)}` }} />
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1px' }}>
                      <span class="ellipsis" style={{ fontWeight: 600 }}>{b.name}</span>
                      <span class="sub ellipsis" style={{ fontSize: '11.5px', minHeight: '1em' }}>{relText(b)}</span>
                    </span>
                    <span class="sub" style={{ minWidth: '16px', textAlign: 'right', fontSize: '11.5px' }}>{c !== undefined ? num(c) : ''}</span>
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div class="section-label" style={{ padding: '0 10px 8px' }}>{t('side.tags')}</div>
              {refs.tags.length === 0 && <div class="muted" style={{ padding: '0 10px', fontSize: '12.5px' }}>{t('side.noTags')}</div>}
              {refs.tags.map((g) => (
                <button type="button" key={g.name} class="tag-row row-hover" onClick={() => revealInGraph(g.target)} title={g.name}>
                  <IconTag size={14} color="var(--muted)" />
                  <span class="ellipsis" style={{ flex: 1 }}>{g.name}</span>
                  <span class="mono muted" style={{ fontSize: '11.5px' }}>{g.target.slice(0, 7)}</span>
                </button>
              ))}
            </div>
          </div>
          <div class="side-foot">
            <button type="button" class="side-settings row-hover" title={t('side.settingsTitle', { shortcut: shortcuts.settings })} onClick={() => api.openSettings()}>
              <IconSliders size={15} />
              <span style={{ flex: 1 }}>{t('side.settings')}</span>
              <span class="muted" style={{ fontSize: '11.5px', fontWeight: 400 }}>{shortcuts.settings}</span>
            </button>
          </div>
        </nav>
        <div class="splitter" role="separator" aria-orientation="vertical"
          onPointerDown={dragWidth(() => sideW, setSideW, 1, 200, 420)} />

        {/* ---------------------------------------------- 2. history graph */}
        <section aria-label={t('history.title')} class="hist"
          style={{ ['--col-author' as string]: `${cols.author}px`, ['--col-id' as string]: `${cols.id}px`, ['--col-date' as string]: `${cols.date}px` }}>
          <div class="hist-head drag" data-tauri-drag-region={isMac ? true : undefined}>
            <h2>{t('history.title')}</h2>
            <span class="muted ellipsis" style={{ fontSize: '12.5px' }} title={refreshedTitle} role="status">{refreshed}</span>
            <div class="hist-actions">
              <button type="button" class="icon-btn hov" aria-label={t('history.reloadLabel')} onClick={onReload}
                title={t('history.reloadTitle', { shortcut: shortcuts.reload, loaded: firstDone ? ago.long : t('agoLong.loading') })}>
                <IconReload size={14} />
              </button>
              <button type="button" class="reload palette-btn hov" aria-label={t('palette.label')} title={t('palette.buttonTitle', { shortcut: shortcuts.palette })}
                onClick={onPalette}>
                <IconSearch size={14} />
                <span>{t('palette.button')}</span>
                <kbd class="kbdk">{shortcuts.palette}</kbd>
              </button>
            </div>
          </div>
          <div class="ghead" role="presentation">
            <span class="gh-msg" style={{ paddingLeft: `${graphW + 8}px` }}>{t('history.colMessage')}</span>
            <span class="gh-col" style={{ width: 'var(--col-author)' }}>{colHandle('author', t('history.colAuthor'))}{t('history.colAuthor')}</span>
            <span class="gh-col" style={{ width: 'var(--col-id)' }}>{colHandle('id', t('history.colId'))}{t('history.colId')}</span>
            <span class="gh-col right" style={{ width: 'var(--col-date)' }}>{colHandle('date', t('history.colDate'))}{t('history.colDate')}</span>
          </div>
          <div ref={graphRef} class="vscroll" tabIndex={0} role="listbox" aria-label={t('history.title')} onKeyDown={keyGraph}
            aria-activedescendant={focusGraph >= 0 ? `g-${focusGraph}` : undefined}>
            <div style={{ height: `${(rows.length + off) * rowH + 8 + (loadingMore && firstDone ? 36 : 0)}px` }} />
            {off === 1 && gv.first === 0 && (
              <div class="grow dirty-row" role="option" aria-disabled="true" aria-selected={false} title={t('dirty.title')}
                style={{ top: '0px' }}>
                <DirtyCell width={graphW} height={rowH} column={headColumn} color={headColor} joins={headIndex === 0} />
                <span class="gsubj">{t('dirty.row', { files: count('plural.file', dirty!) })}</span>
                <span class="gcol" />
                <span class="gcol" />
                <span class="gcol" />
              </div>
            )}
            {rows.slice(Math.max(0, gv.first - off), Math.max(0, gv.last - off)).map((row) => {
              const sel = detail?.id === row.id;
              const br = branchOf(row);
              return (
                <div id={`g-${row.index}`} key={row.id} role="option" aria-selected={sel}
                  aria-label={br ? t('history.rowLabel', { short: row.short, branch: br, subject: row.subject }) : t('history.rowLabelNoBranch', { short: row.short, subject: row.subject })}
                  class={'grow' + (sel ? ' sel' : '') + (row.index === focusGraph ? ' focus' : '')}
                  style={{ top: `${(row.index + off) * rowH}px` }}
                  onClick={() => { setFocusGraph(row.index); openDetail(row.id); }}>
                  <GraphCell row={row} colorOf={colorOf} width={graphW} height={rowH} isHead={row.id === headTarget} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '6px' }} title={row.subject}>
                    {row.refs.map((r) => <RefChip key={r.kind + r.name} r={r} />)}
                    <span class="gsubj" style={{ color: row.parents.length > 1 ? 'var(--muted)' : 'var(--text)' }}>{row.subject}</span>
                  </span>
                  <span class="gcol" style={{ width: 'var(--col-author)' }} title={row.author}>{row.author}</span>
                  <span class="gcol mono gid" style={{ width: 'var(--col-id)' }}>{row.short}</span>
                  <span class="gcol right" style={{ width: 'var(--col-date)' }} title={dateLong(row.time)}>{dateShort(row.time)}</span>
                </div>
              );
            })}
            {loadingMore && firstDone && <div class="more" style={{ top: `${(rows.length + off) * rowH}px` }}>{t('history.loadingMore')}</div>}
            {firstDone && rows.length === 0 && <div class="muted" style={{ position: 'absolute', inset: '32px 16px auto', textAlign: 'center' }}>{t('history.empty')}</div>}
          </div>
        </section>

        {inspector && detailView}

        {/* ---------------------------------------------- loading a large repository: covers only the graph */}
        {loadingOverlay && (
          <div class="scrim" role="status" style={{ left: `${sideW}px` }}>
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
          onWindow={() => openBranchWindow(branchMenu.name)}
          onTip={() => moveToTip(branchMenu.name)}
          onCopy={() => copyBranch(branchMenu.name)} />
      )}

      {!inspector && detailView}
    </div>
  );
}

/** Uncommitted changes: a dashed hollow dot on the HEAD lane, joined to HEAD when it is the next row. */
function DirtyCell({ width, height, column, color, joins }: { width: number; height: number; column: number; color: number; joins: boolean }) {
  const mid = height / 2;
  const cx = laneX(column);
  const c = laneVar(color);
  return (
    <svg width={width} height={height} style={{ flex: `0 0 ${width}px`, overflow: 'visible' }} aria-hidden="true">
      {joins && <path d={`M${cx} ${mid + 5}V${height}`} stroke={c} stroke-width="2" stroke-dasharray="3 3" fill="none" />}
      <circle cx={cx} cy={mid} r="4.5" fill="var(--panel)" stroke={c} stroke-width="2" stroke-dasharray="2.6 2" />
    </svg>
  );
}

/** Context menu of a branch: right-click, Menu key or Shift+F10. */
function BranchMenu({ name, x, y, onClose, onWindow, onTip, onCopy }: {
  name: string; x: number; y: number; onClose: (refocus: boolean) => void; onWindow: () => void; onTip: () => void; onCopy: () => void;
}) {
  const items = [
    { id: 'branchWindow', label: t('branchMenu.window'), icon: <IconWindow size={16} />, keys: key('branchWindow'), run: onWindow },
    { id: 'branchTip', label: t('branchMenu.tip'), icon: <IconTarget size={16} />, keys: '', run: onTip },
    { id: 'copyBranch', label: t('branchMenu.copy'), icon: <IconCopy size={16} />, keys: '', run: onCopy },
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
    // Moving the graph focuses it; the other actions give focus back to the branch.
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
          {it.keys && <kbd class="kbdk">{it.keys}</kbd>}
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
