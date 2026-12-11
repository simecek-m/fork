// Main window: branches and tags | history graph | commits of the selected branch.
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  api, type Branch, type BranchRelation, type GraphRow, type HistoryPage, type InfoEvent, type ListCommit, type Opened, type RecentEntry,
} from '../api';
import { useConfig } from '../appearance';
import { IconCheck, IconChevron, IconClose, IconFolder, IconFolderPlus, IconReload, IconSearch, IconSliders, IconTag } from '../components/icons';
import { dateLong, dateShort, loadedAgo } from '../format';
import { count, num, t } from '../i18n';
import { isMac, shortcuts } from '../platform';
import { laneFg, laneHalo, laneVar } from '../tokens';
import { CommitDialog } from './CommitDialog';
import type { RepoControl } from './CommandPalette';
import { GraphCell, RefChip, graphWidth } from './graph';
import { useRowHeight, useVirtual } from './virtual';

const SIDE_DEFAULT = 248;
const LIST_DEFAULT = 456;
const LIST_PAGE = 500;

/** What a reload keeps: the commit at the top of the graph, the selected branch and the open detail. */
export interface ViewState {
  topId: string | null;
  topOffset: number;
  selected: string | null;
  detail: { id: string; source: DetailSource } | null;
  listScroll: number;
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
  onOpenPath: (path: string) => void;
  onPick: () => void;
  onClose: () => void;
  onReload: () => void;
}

type DetailSource = 'graph' | 'list';

export function RepoView({ opened, restore, snapshot, control, onPalette, onOpenPath, onPick, onClose, onReload }: Props) {
  const { refs, generation } = opened;
  const cfg = useConfig();
  const rowH = useRowHeight();

  // ------------------------------------------------------------ historie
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

  // ------------------------------------------------------------ branch selection
  const headName = refs.head.kind === 'branch' ? refs.head.name : null;
  const headTarget = refs.head.kind === 'branch' ? refs.head.target : refs.head.target;
  const initialSel = (() => {
    const pref = restore?.selected ?? opened.prefs.selected;
    if (pref && refs.branches.some((b) => b.name === pref)) return pref;
    if (headName && refs.branches.some((b) => b.name === headName)) return headName;
    return refs.branches[0]?.name ?? null;
  })();
  const [selected, setSelected] = useState<string | null>(initialSel);
  const selBranch = refs.branches.find((b) => b.name === selected) ?? null;

  // ------------------------------------------------------------ column widths (saved per repository)
  const [sideW, setSideW] = useState(opened.prefs.sideWidth ?? SIDE_DEFAULT);
  const [listW, setListW] = useState(opened.prefs.listWidth ?? LIST_DEFAULT);
  const savePrefs = useRef<number>();
  useEffect(() => {
    clearTimeout(savePrefs.current);
    savePrefs.current = window.setTimeout(
      () => api.setRepoPrefs(refs.root, { sideWidth: sideW, listWidth: listW, selected }),
      400,
    );
  }, [sideW, listW, selected]);

  // ------------------------------------------------------------ commits of the selected branch
  const [list, setList] = useState<ListCommit[]>([]);
  const [listDone, setListDone] = useState(false);
  const listLoading = useRef(false);
  const listReq = useRef(0);
  const loadList = useCallback(
    (reset: boolean) => {
      if (!selBranch) {
        setList([]);
        setListDone(true);
        return;
      }
      if (listLoading.current && !reset) return;
      const req = ++listReq.current;
      listLoading.current = true;
      const skip = reset ? 0 : list.length;
      api
        .branchCommits(selBranch.tip, skip, LIST_PAGE)
        .then((items) => {
          if (req !== listReq.current) return;
          setList((old) => (reset ? items : old.concat(items)));
          setListDone(items.length < LIST_PAGE);
        })
        .catch(() => setListDone(true))
        .finally(() => {
          if (req === listReq.current) listLoading.current = false;
        });
    },
    [selBranch?.tip, list.length],
  );
  useEffect(() => {
    setList([]);
    setListDone(false);
    loadList(true);
  }, [selBranch?.tip]);

  // ------------------------------------------------------------ fokus, detail
  const [focusGraph, setFocusGraph] = useState<number>(-1);
  const [focusList, setFocusList] = useState<number>(-1);
  const [detail, setDetail] = useState<{ id: string; source: DetailSource } | null>(restore?.detail ?? null);
  const graphRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const gv = useVirtual(graphRef, rows.length, rowH, 10);
  const lv = useVirtual(listRef, list.length, rowH, 10);

  // Load the next page at the end of the history.
  useEffect(() => {
    if (firstDone && !done && gv.last >= rows.length - 20) requestMore();
  }, [gv.last, rows.length, firstDone, done]);
  useEffect(() => {
    if (!listDone && list.length > 0 && lv.last >= list.length - 20) loadList(false);
  }, [lv.last, list.length, listDone]);

  /** Scrolls the graph to a commit; loads more pages if it isn't loaded yet. */
  const revealInGraph = useCallback(
    (id: string) => {
      const i = indexById.current.get(id);
      if (i !== undefined) {
        pendingTarget.current = null;
        setFocusGraph(i);
        gv.scrollTo(i, true);
      } else if (!done) {
        pendingTarget.current = id;
        requestMore();
      }
    },
    [gv.scrollTo, done, requestMore],
  );
  useEffect(() => {
    if (pendingTarget.current) revealInGraph(pendingTarget.current);
  }, [rows.length]);

  const pickBranch = (b: Branch) => {
    // Switching branches while loading cancels the running load.
    if (loadingMore && firstDone) api.cancelLoading();
    setSelected(b.name);
    setFocusList(-1);
    listRef.current && (listRef.current.scrollTop = 0);
    revealInGraph(b.tip);
  };

  // On first load, scroll the graph to the tip of the selected branch,
  // or after a reload back to the commit that was at the top.
  const initialReveal = useRef(false);
  useEffect(() => {
    if (firstDone && !initialReveal.current) {
      initialReveal.current = true;
      const keep = restore?.topId ? indexById.current.get(restore.topId) : undefined;
      if (keep !== undefined && graphRef.current) {
        graphRef.current.scrollTop = keep * rowH + (restore?.topOffset ?? 0);
        if (restore?.detail?.source === 'graph') setFocusGraph(indexById.current.get(restore.detail.id) ?? -1);
      } else if (selBranch) {
        const i = indexById.current.get(selBranch.tip);
        if (i !== undefined && i > 0) gv.scrollTo(i, true);
      }
    }
  }, [firstDone]);

  const openDetail = (id: string, source: DetailSource) => {
    setRepoMenu(false);
    setDetail({ id, source });
  };

  const stepDetail = (delta: number) => {
    if (!detail) return;
    if (detail.source === 'list') {
      const i = list.findIndex((c) => c.id === detail.id);
      const n = i + delta;
      if (i >= 0 && n >= 0 && n < list.length) {
        setDetail({ id: list[n].id, source: 'list' });
        setFocusList(n);
        lv.scrollTo(n);
      }
    } else {
      const i = indexById.current.get(detail.id) ?? -1;
      const n = i + delta;
      if (i >= 0 && n >= 0 && n < rows.length) {
        setDetail({ id: rows[n].id, source: 'graph' });
        setFocusGraph(n);
        gv.scrollTo(n);
        if (n >= rows.length - 5) requestMore();
      }
    }
  };

  // After a reload, put the branch list back where it was once its first page is in.
  const listRestored = useRef(!restore);
  useEffect(() => {
    if (!listRestored.current && list.length && listRef.current) {
      listRestored.current = true;
      listRef.current.scrollTop = restore?.listScroll ?? 0;
    }
  }, [list.length]);

  if (snapshot) {
    snapshot.current = () => {
      const el = graphRef.current;
      const top = el ? el.scrollTop : 0;
      return {
        topId: rows[Math.floor(top / rowH)]?.id ?? null,
        topOffset: top % rowH,
        selected,
        detail,
        listScroll: listRef.current?.scrollTop ?? 0,
      };
    };
  }

  // ------------------------------------------------------------ repository menu
  const [repoMenu, setRepoMenu] = useState(false);

  if (control) {
    control.current = {
      branches: refs.branches,
      tags: refs.tags,
      rows: () => rowsRef.current,
      done: () => done,
      current: () => detail?.id ?? (focusGraph >= 0 ? rows[focusGraph]?.id : focusList >= 0 ? list[focusList]?.id : null) ?? null,
      selectBranch: (name) => {
        const b = refs.branches.find((x) => x.name === name);
        if (b) pickBranch(b);
        graphRef.current?.focus();
      },
      openCommit: (id) => {
        openDetail(id, 'graph');
        revealInGraph(id);
      },
      goHead: () => {
        const b = headName ? refs.branches.find((x) => x.name === headName) : undefined;
        if (b) pickBranch(b);
        else if (headTarget) revealInGraph(headTarget);
        graphRef.current?.focus();
      },
      openSwitcher: () => setRepoMenu(true),
    };
  }
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  useEffect(() => {
    if (repoMenu) api.listRecent().then(setRecent);
  }, [repoMenu]);

  // ------------------------------------------------------------ derived texts
  const ago = loadedAgo(loadedAt);
  const totalShown = total ?? (done ? rows.length : null);
  const graphW = useMemo(() => {
    let m = 1;
    for (let i = gv.first; i < Math.min(gv.last, rows.length); i++) m = Math.max(m, rows[i].width);
    return graphWidth(m);
  }, [gv.first, gv.last, rows.length]);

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

  // ------------------------------------------------------------ column splitters
  const drag = (which: 'side' | 'list') => (e: PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = which === 'side' ? sideW : listW;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.classList.add('active');
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (which === 'side') setSideW(Math.max(200, Math.min(420, start + dx)));
      else setListW(Math.max(300, Math.min(760, start - dx)));
    };
    const up = () => {
      el.classList.remove('active');
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const inspector = cfg?.detailMode === 'inspector';
  const detailView = detail && (
    <CommitDialog id={detail.id} mode={inspector ? 'inspector' : 'dialog'} colorOf={(id) => {
      const i = indexById.current.get(id);
      return i !== undefined ? colorOf(rows[i].lane) : selBranch?.color ?? 0;
    }}
      branchColor={(name) => refs.branches.find((b) => b.name === name)?.color ?? 0}
      onClose={() => {
        setDetail(null);
        (detail.source === 'graph' ? graphRef : listRef).current?.focus();
      }}
      onOpen={(id) => { setDetail({ id, source: 'graph' }); revealInGraph(id); }}
      onStep={stepDetail} />
  );

  // ------------------------------------------------------------ keyboard navigation in lists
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
    else if (e.key === 'Enter' && focusGraph >= 0) { openDetail(rows[focusGraph].id, 'graph'); return; }
    else return;
    e.preventDefault();
    i = Math.max(0, Math.min(rows.length - 1, i));
    setFocusGraph(i);
    gv.scrollTo(i);
    // The inspector follows the focused commit.
    if (inspector && detail) setDetail({ id: rows[i].id, source: 'graph' });
  };
  const keyList = (e: KeyboardEvent) => {
    if (!list.length) return;
    let i = focusList < 0 ? 0 : focusList;
    const page = Math.max(1, Math.floor(lv.height / rowH) - 1);
    if (e.key === 'ArrowDown') i++;
    else if (e.key === 'ArrowUp') i--;
    else if (e.key === 'PageDown') i += page;
    else if (e.key === 'PageUp') i -= page;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = list.length - 1;
    else if (e.key === 'Enter' && focusList >= 0) { openDetail(list[focusList].id, 'list'); return; }
    else return;
    e.preventDefault();
    i = Math.max(0, Math.min(list.length - 1, i));
    setFocusList(i);
    lv.scrollTo(i);
    if (inspector && detail) setDetail({ id: list[i].id, source: 'list' });
  };

  const selColor = selBranch ? laneFg(selBranch.color) : 'var(--text)';
  const dirtyNote = selected && selected === headName ? t('dirty.sinceCommit') : headName ? t('dirty.onBranch', { branch: headName }) : t('dirty.onHead');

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
                const on = b.name === selected;
                const c = counts.get(b.name);
                return (
                  <button type="button" key={b.name} class={'branch row-hover' + (on ? ' on' : '')} title={relTip(b)} aria-pressed={on} onClick={() => pickBranch(b)}>
                    <span class="dot8" style={{ background: laneVar(b.color), boxShadow: `0 0 0 3px ${laneHalo(b.color)}` }} />
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1px' }}>
                      <span class="ellipsis" style={{ fontWeight: on || b.isHead ? 700 : 600 }}>{b.name}</span>
                      <span class="muted ellipsis" style={{ fontSize: '11.5px', minHeight: '1em' }}>{relText(b)}</span>
                    </span>
                    {b.isHead && <span class="badge-head">HEAD</span>}
                    <span class="muted" style={{ minWidth: '16px', textAlign: 'right', fontSize: '11.5px' }}>{c !== undefined ? num(c) : ''}</span>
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
        </nav>
        <div class="splitter" role="separator" aria-orientation="vertical" onPointerDown={drag('side')} />

        {/* ---------------------------------------------- 2. graf historie */}
        <section aria-label={t('history.title')} class="hist">
          <div class="hist-head drag" data-tauri-drag-region={isMac ? true : undefined}>
            <h2>{t('history.title')}</h2>
            <span class="muted ellipsis" style={{ fontSize: '12.5px' }}>{totalShown !== null ? t('history.meta', { count: count('plural.commit', totalShown) }) : ''}</span>
            <div style={{ marginLeft: 'auto', alignSelf: 'flex-start', marginTop: '-4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button type="button" class="reload palette-btn hov" aria-label={t('palette.label')} title={t('palette.buttonTitle', { shortcut: shortcuts.palette })}
                onClick={onPalette}>
                <IconSearch size={14} />
                <span>{t('palette.button')}</span>
                <kbd class="kbdk">{shortcuts.palette}</kbd>
              </button>
              <button type="button" class="reload hov" aria-label={t('history.reloadLabel')} onClick={onReload}
                title={t('history.reloadTitle', { shortcut: shortcuts.reload, loaded: firstDone ? ago.long : t('agoLong.loading') })}>
                <IconReload size={14} />
                <span>{t('history.reload')}</span>
                <span class="muted" style={{ fontSize: '11.5px', fontWeight: 400, whiteSpace: 'nowrap' }}>{firstDone ? ago.short : t('ago.loading')}</span>
              </button>
              <button type="button" class="icon-btn hov" aria-label={t('history.settings')} title={t('history.settingsTitle', { shortcut: shortcuts.settings })}
                onClick={() => api.openSettings()}>
                <IconSliders size={14} />
              </button>
            </div>
          </div>
          <div ref={graphRef} class="vscroll" tabIndex={0} role="listbox" aria-label={t('history.title')} onKeyDown={keyGraph}
            aria-activedescendant={focusGraph >= 0 ? `g-${focusGraph}` : undefined}>
            <div style={{ height: `${rows.length * rowH + 8 + (loadingMore && firstDone ? 36 : 0)}px` }} />
            {rows.slice(gv.first, gv.last).map((row) => {
              const sel = detail?.id === row.id;
              const br = branchOf(row);
              return (
                <div id={`g-${row.index}`} key={row.id} role="option" aria-selected={sel}
                  aria-label={br ? t('history.rowLabel', { short: row.short, branch: br, subject: row.subject }) : t('history.rowLabelNoBranch', { short: row.short, subject: row.subject })}
                  class={'grow' + (sel ? ' sel' : '') + (row.index === focusGraph ? ' focus' : '')}
                  style={{ top: `${row.index * rowH}px` }}
                  onClick={() => { setFocusGraph(row.index); openDetail(row.id, 'graph'); }}>
                  <GraphCell row={row} colorOf={colorOf} width={graphW} height={rowH} isHead={row.id === headTarget} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '6px' }} title={row.subject}>
                    {row.refs.map((r) => <RefChip key={r.kind + r.name} r={r} />)}
                    <span class="gsubj" style={{ color: row.parents.length > 1 ? 'var(--muted)' : 'var(--text)' }}>{row.subject}</span>
                  </span>
                  <span class="gauthor">{row.author}</span>
                  <span class="gdate">{dateShort(row.time)}</span>
                </div>
              );
            })}
            {loadingMore && firstDone && <div class="more" style={{ top: `${rows.length * rowH}px` }}>{t('history.loadingMore')}</div>}
            {firstDone && rows.length === 0 && <div class="muted" style={{ position: 'absolute', inset: '32px 16px auto', textAlign: 'center' }}>{t('history.empty')}</div>}
          </div>
        </section>
        <div class="splitter" role="separator" aria-orientation="vertical" onPointerDown={drag('list')} />

        {/* ---------------------------------------------- 3. commits of the selected branch */}
        <section aria-label={t('list.title')} class="list" style={{ width: `${listW}px`, ['--list-cols' as string]: '30% 17% 53%' }}>
          <div class="list-head drag" data-tauri-drag-region={isMac ? true : undefined}>
            <h2>{t('list.title')}</h2>
            <span class="ellipsis" style={{ fontWeight: 700, color: selColor, minWidth: 0 }}>{selected ?? t('list.detached')}</span>
            <span class="muted" style={{ marginLeft: 'auto', fontSize: '12.5px', whiteSpace: 'nowrap' }}>
              {selected && counts.has(selected) ? count('plural.commit', counts.get(selected)!) : ''}
            </span>
          </div>
          {dirty !== null && (
            <div class="dirty" title={t('dirty.title')}>
              <span style={{ flex: '0 0 8px', width: '8px', height: '8px', borderRadius: '50%', background: dirty ? 'var(--dirty)' : 'var(--muted)' }} />
              <span style={{ fontWeight: 600 }}>{dirty ? count('plural.dirty', dirty) : t('dirty.none')}</span>
              {dirty > 0 && <span class="muted" style={{ marginLeft: 'auto', fontSize: '12px', whiteSpace: 'nowrap' }}>{dirtyNote}</span>}
            </div>
          )}
          <div class="lhead" style={{ margin: '0 8px' }} role="presentation">
            <span style={{ paddingLeft: '12px' }}>{t('list.date')}</span>
            <span style={{ paddingLeft: '8px' }}>{t('list.id')}</span>
            <span style={{ paddingLeft: '8px' }}>{t('list.message')}</span>
          </div>
          <div ref={listRef} class="vscroll" tabIndex={0} role="listbox" aria-label={t('list.title')} onKeyDown={keyList}
            aria-activedescendant={focusList >= 0 ? `l-${focusList}` : undefined}>
            <div style={{ height: `${list.length * rowH + 8}px` }} />
            {list.slice(lv.first, lv.last).map((c, k) => {
              const i = lv.first + k;
              const gi = indexById.current.get(c.id);
              const color = gi !== undefined ? laneFg(colorOf(rows[gi].lane)) : selColor;
              const sel = detail?.id === c.id;
              return (
                <div id={`l-${i}`} key={c.id} role="option" aria-selected={sel} class={'lrow' + (sel ? ' sel' : '') + (i === focusList ? ' focus' : '')}
                  style={{ top: `${i * rowH}px` }} onClick={() => { setFocusList(i); openDetail(c.id, 'list'); }}>
                  <span>{dateLong(c.time)}</span>
                  <span style={{ color }}>{c.short}</span>
                  <span title={c.subject}>{c.subject}</span>
                </div>
              );
            })}
            {listDone && list.length === 0 && selBranch && <div class="muted" style={{ position: 'absolute', inset: '32px 16px auto', textAlign: 'center' }}>{t('list.empty')}</div>}
          </div>
        </section>

        {inspector && detailView}

        {/* ---------------------------------------------- loading a large repository: covers only the graph and the list */}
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

      {!inspector && detailView}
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
