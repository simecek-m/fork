// Branch window: the commits of one branch, opened from the branch context menu
// (Alt+Enter / ⌥↵). Commits only this branch has come first, then the ones it shares
// with its base. One window per branch; it refreshes with the main window and closes
// when the repository closes or another one opens.
import './platform';
import './styles.css';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { render } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api, type BranchView, type ListCommit } from './api';
import { initAppearance, useConfig } from './appearance';
import { IconPin, IconSearch } from './components/icons';
import { dateLong } from './format';
import { fold } from './fuzzy';
import { count, num, t } from './i18n';
import { isMac, mod } from './platform';
import { laneFg, laneHalo, laneVar } from './tokens';
import { useRowHeight, useVirtual } from './views/virtual';

const PAGE = 500;
/** Set by the native side when it opens the window (open_branch_window). */
const name: string = (window as unknown as { __FORK_BRANCH__?: string }).__FORK_BRANCH__ ?? '';

type Row = { kind: 'commit'; c: ListCommit; unique: boolean } | { kind: 'divider'; base: string };

const folded = (c: ListCommit) => fold(`${c.subject}\u0000${c.id}\u0000${c.author}`).join('');

function BranchWindow() {
  const cfg = useConfig();
  const rowH = useRowHeight();
  const [view, setView] = useState<BranchView | null>(null);
  const [shared, setShared] = useState<ListCommit[]>([]);
  const [done, setDone] = useState(false);
  const [gone, setGone] = useState(false);
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState(-1);
  const [pinned, setPinned] = useState(false);
  const loading = useRef(false);
  const req = useRef(0);
  const rootRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const focusedId = useRef<string | null>(null);

  const load = useCallback((reset: boolean, skip: number) => {
    if (loading.current && !reset) return;
    const me = ++req.current;
    loading.current = true;
    api
      .branchView(name, skip, PAGE)
      .then((v) => {
        if (me !== req.current) return;
        rootRef.current = v.root;
        setGone(false);
        if (reset) {
          setView(v);
          setShared(v.log.shared);
        } else {
          setShared((old) => old.concat(v.log.shared));
        }
        setDone(v.log.done);
      })
      .catch(() => {
        if (me !== req.current) return;
        setGone(true);
        setDone(true);
      })
      .finally(() => {
        if (me === req.current) loading.current = false;
        getCurrentWindow().show();
      });
  }, []);

  useEffect(() => {
    load(true, 0);
    // The main window reloaded (Reload, or a change on disk) or opened/closed a repository.
    const un = listen<string>('repo-changed', (e) => {
      if (!e.payload || (rootRef.current && e.payload !== rootRef.current)) getCurrentWindow().close();
      else load(true, 0);
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  // ------------------------------------------------------------ rows: unique, divider, shared
  const q = fold(query.trim()).join('');
  const rows = useMemo((): Row[] => {
    if (!view) return [];
    const ok = (c: ListCommit) => !q || folded(c).includes(q);
    const unique = view.log.unique.filter(ok).map((c): Row => ({ kind: 'commit', c, unique: true }));
    const rest = shared.filter(ok).map((c): Row => ({ kind: 'commit', c, unique: false }));
    if (!view.base) return rest.map((r) => ({ ...r, unique: false }));
    return rest.length ? [...unique, { kind: 'divider', base: view.base }, ...rest] : unique;
  }, [view, shared, q]);

  const lv = useVirtual(listRef, rows.length, rowH, 10);
  // Load more shared commits near the end, and all of them while a filter is on.
  useEffect(() => {
    if (view && !done && !loading.current && (q || lv.last >= rows.length - 20)) load(false, shared.length);
  }, [lv.last, rows.length, done, q, view, shared.length]);

  // Keep the focused commit when the rows change (filter, reload).
  useEffect(() => {
    const id = focusedId.current;
    const i = id ? rows.findIndex((r) => r.kind === 'commit' && r.c.id === id) : -1;
    setFocus(i);
  }, [rows]);

  const setFocusAt = (i: number) => {
    setFocus(i);
    const r = rows[i];
    focusedId.current = r && r.kind === 'commit' ? r.c.id : null;
  };
  const openAt = (i: number) => {
    const r = rows[i];
    if (r && r.kind === 'commit') api.showCommit(r.c.id);
  };

  const keyList = (e: KeyboardEvent) => {
    if (!rows.length) return;
    let i = focus < 0 ? -1 : focus;
    const page = Math.max(1, Math.floor(lv.height / rowH) - 1);
    let dir = 1;
    if (e.key === 'ArrowDown') i++;
    else if (e.key === 'ArrowUp') { i--; dir = -1; }
    else if (e.key === 'PageDown') i += page;
    else if (e.key === 'PageUp') { i -= page; dir = -1; }
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') { i = rows.length - 1; dir = -1; }
    else if (e.key === 'Enter' && focus >= 0) { e.preventDefault(); openAt(focus); return; }
    else return;
    e.preventDefault();
    i = Math.max(0, Math.min(rows.length - 1, i));
    // The divider is not a commit: step over it.
    if (rows[i]?.kind === 'divider') i = Math.max(0, Math.min(rows.length - 1, i + dir));
    if (rows[i]?.kind === 'divider') i -= dir;
    setFocusAt(i);
    lv.scrollTo(i);
  };

  // Window keys: Ctrl+W / ⌘W closes, Ctrl+F / ⌘F filters.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (mod(e) && k === 'w') { e.preventDefault(); getCurrentWindow().close(); }
      else if (mod(e) && k === 'f') { e.preventDefault(); filterRef.current?.focus(); filterRef.current?.select(); }
    };
    const menu = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.selectable, input')) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('contextmenu', menu);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', menu);
    };
  }, []);

  const togglePin = () => {
    const v = !pinned;
    setPinned(v);
    getCurrentWindow().setAlwaysOnTop(v).catch(() => setPinned(!v));
  };

  if (!cfg) return null;
  const sub = !view
    ? t('bw.loading')
    : !view.base
      ? (view.name === 'main' || view.name === 'master' ? t('bw.main', { count: count('plural.commit', view.total) }) : t('bw.alone', { count: count('plural.commit', view.total) }))
      : view.ahead
        ? t('bw.from', { base: view.base, ahead: num(view.ahead), behind: num(view.behind), count: count('plural.commit', view.total) })
        : t('bw.merged', { base: view.base, count: count('plural.commit', view.total) });
  const color = view?.color ?? 0;

  return (
    <div class="bw">
      <header class="bw-head" data-tauri-drag-region={isMac ? true : undefined}>
        <span class="dot8" style={{ background: laneVar(color), boxShadow: `0 0 0 3px ${laneHalo(color)}` }} />
        <div class="bw-title">
          <h2 class="selectable">{name}{view?.isHead && <span class="badge-head" style={{ marginLeft: '8px', verticalAlign: '2px' }}>HEAD</span>}</h2>
          <span class="bw-sub">{gone ? t('bw.gone', { name }) : sub}</span>
        </div>
        <label class="bw-filter">
          <IconSearch size={14} color="var(--muted)" />
          <input ref={filterRef} value={query} placeholder={t('bw.filter')} aria-label={t('bw.filterLabel')} spellcheck={false} autocomplete="off"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); }
              else if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); listRef.current?.focus(); if (focus < 0 && rows.length) setFocusAt(rows[0].kind === 'divider' ? 1 : 0); }
            }} />
        </label>
        <button type="button" class="icon-btn hov" aria-pressed={pinned} aria-label={t('bw.pin')} title={t('bw.pin')} onClick={togglePin}>
          <IconPin size={15} />
        </button>
      </header>
      <section class="bw-card" aria-label={t('bw.list', { name })}
        style={{ ['--list-cols' as string]: '132px 84px minmax(0, 1fr) 150px', ['--lane-c' as string]: laneFg(color) }}>
        <div class="lhead" style={{ margin: '4px 8px 0' }} role="presentation">
          <span style={{ paddingLeft: '12px' }}>{t('history.colDate')}</span>
          <span style={{ paddingLeft: '8px' }}>{t('history.colId')}</span>
          <span style={{ paddingLeft: '8px' }}>{t('history.colMessage')}</span>
          <span style={{ paddingLeft: '8px' }}>{t('history.colAuthor')}</span>
        </div>
        <div ref={listRef} class="vscroll" tabIndex={0} role="listbox" aria-label={t('bw.list', { name })} aria-description={t('bw.open')}
          onKeyDown={keyList} aria-activedescendant={focus >= 0 ? `b-${focus}` : undefined}
          onFocus={() => { if (focus < 0 && rows.length) setFocusAt(rows[0].kind === 'divider' ? Math.min(1, rows.length - 1) : 0); }}>
          <div style={{ height: `${rows.length * rowH + 8}px` }} />
          {rows.slice(lv.first, lv.last).map((r, k) => {
            const i = lv.first + k;
            if (r.kind === 'divider') {
              return <div key="divider" class="ldiv" role="presentation" style={{ top: `${i * rowH}px` }}>{t('bw.shared', { base: r.base })}</div>;
            }
            const c = r.c;
            return (
              <div id={`b-${i}`} key={c.id} role="option" aria-selected={i === focus}
                aria-label={`${c.short} ${c.subject}, ${c.author}${r.unique ? ', ' + t('bw.unique') : ''}`}
                class={'lrow' + (r.unique ? ' unique' : view?.base ? ' shared' : '') + (i === focus ? ' sel focus' : '')}
                style={{ top: `${i * rowH}px` }}
                onClick={() => setFocusAt(i)} onDblClick={() => openAt(i)}>
                <span>{dateLong(c.time)}</span>
                <span>{c.short}</span>
                <span title={c.subject}>{c.subject}</span>
                <span title={c.author}>{c.author}</span>
              </div>
            );
          })}
          {view && rows.length === 0 && done && (
            <div class="muted" style={{ position: 'absolute', inset: '32px 16px auto', textAlign: 'center' }}>{q ? t('bw.noMatch') : ''}</div>
          )}
        </div>
      </section>
    </div>
  );
}

document.title = 'Fork';
initAppearance().then(() => render(<BranchWindow />, document.getElementById('app')!));
