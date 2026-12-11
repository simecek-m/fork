// Main window: the welcome screen or an open repository. One window = one repository.
import './platform';
import './styles.css';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { api, isOpenError, type OpenError, type Opened } from './api';
import { initAppearance, useConfig } from './appearance';
import { t } from './i18n';
import { isMac, mod } from './platform';
import { CommandPalette, type RepoControl } from './views/CommandPalette';
import { RepoView, type ViewState } from './views/RepoView';
import { Welcome } from './views/Welcome';

function App({ startPath }: { startPath: string | null }) {
  const cfg = useConfig();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<OpenError | null>(null);
  const [busy, setBusy] = useState(startPath !== null);
  const [recentVersion, setRecentVersion] = useState(0);
  const openedRef = useRef<Opened | null>(null);
  openedRef.current = opened;
  // Reload keeps the view: the open view hands over a snapshot, the new one restores it.
  const snapshot = useRef<(() => ViewState) | null>(null);
  const [restore, setRestore] = useState<ViewState | null>(null);
  // Command palette: focus goes back where it was when the palette closes.
  const control = useRef<RepoControl | null>(null);
  const [palette, setPalette] = useState(false);
  const paletteRef = useRef(false);
  paletteRef.current = palette;
  const prevFocus = useRef<HTMLElement | null>(null);
  const openPalette = useCallback(() => {
    if (paletteRef.current) return;
    prevFocus.current = document.activeElement as HTMLElement | null;
    setPalette(true);
  }, []);
  const closePalette = useCallback(() => {
    setPalette(false);
    const el = prevFocus.current;
    setTimeout(() => {
      if (!document.querySelector('.palette') && el && el.isConnected && document.activeElement === document.body) el.focus();
    }, 0);
  }, []);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number>();
  const copyText = useCallback(async (text: string, message: string) => {
    await writeText(text).catch(() => navigator.clipboard?.writeText(text));
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1600);
  }, []);
  const copyId = useCallback((id: string) => copyText(id, t('toast.copied')), [copyText]);

  const openPath = useCallback(async (path: string) => {
    if (openedRef.current && openedRef.current.refs.root !== path) setRestore(null);
    setError(null); // the error disappears on the next attempt
    setBusy(true);
    try {
      const o = await api.openRepo(path);
      setOpened(o);
    } catch (e) {
      if (isOpenError(e)) {
        setError(e);
        // A failed open shows the error on the welcome screen.
        if (openedRef.current) {
          await api.closeRepo();
          setOpened(null);
        }
      } else {
        setError({ kind: 'other', path: [path, String(e)] });
      }
      setRecentVersion((v) => v + 1);
    } finally {
      setBusy(false);
    }
  }, []);

  const pick = useCallback(async () => {
    const dir = await openDialog({ directory: true, multiple: false, title: t('welcome.choose') });
    if (typeof dir === 'string') openPath(dir);
  }, [openPath]);

  const closeRepo = useCallback(async () => {
    await api.closeRepo();
    setOpened(null);
    setError(null);
    setRecentVersion((v) => v + 1);
  }, []);

  const reload = useCallback(() => {
    const o = openedRef.current;
    if (!o) return;
    setRestore(snapshot.current?.() ?? null);
    openPath(o.refs.root);
  }, [openPath]);

  // Branches, tags or HEAD changed on disk (another tool): reload in place.
  useEffect(() => {
    const un = listen<{ generation: number }>('repo-changed-on-disk', (e) => {
      if (openedRef.current?.generation === e.payload.generation) reload();
    });
    return () => {
      un.then((f) => f());
    };
  }, [reload]);

  // A commit picked in a branch window opens here (the window is already focused).
  useEffect(() => {
    const un = listen<string>('show-commit', (e) => {
      if (paletteRef.current) closePalette();
      control.current?.openCommit(e.payload);
    });
    return () => {
      un.then((f) => f());
    };
  }, [closePalette]);

  // Startup: the last repository, or the welcome screen.
  useEffect(() => {
    if (startPath) openPath(startPath).finally(() => setBusy(false));
    getCurrentWindow().show();
  }, []);

  // Shortcuts: Ctrl / ⌘ + O, W, R (F5), comma. On macOS the system menu handles them too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      // Command palette: Ctrl+Shift+P / ⇧⌘P, also Ctrl+K / ⌘K.
      if (mod(e) && ((e.shiftKey && k === 'p') || (!e.shiftKey && k === 'k'))) { e.preventDefault(); openPalette(); return; }
      if (mod(e) && e.shiftKey && k === 'c' && control.current && openedRef.current) {
        const id = control.current.current();
        if (id) { e.preventDefault(); copyId(id); }
        return;
      }
      if (document.querySelector('.overlay')) return; // the dialog handles its own keys
      // Alt+Enter / ⌥↵: commits of the checked-out branch in their own window (a focused branch handles its own).
      if (e.altKey && e.key === 'Enter' && !mod(e) && control.current && openedRef.current) {
        const b = control.current.branchTarget();
        if (b) { e.preventDefault(); control.current.openBranchWindow(b); }
        return;
      }
      if (mod(e) && k === 'o') { e.preventDefault(); pick(); }
      else if (mod(e) && k === 'w' && openedRef.current) { e.preventDefault(); closeRepo(); }
      else if ((mod(e) && k === 'r') || (!isMac && e.key === 'F5')) { e.preventDefault(); reload(); }
      else if (mod(e) && e.key === ',') { e.preventDefault(); api.openSettings(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pick, closeRepo, reload, openPalette, copyId]);

  // System menu on macOS.
  useEffect(() => {
    const un = listen<string>('menu', (e) => {
      const id = e.payload;
      if (id === 'open') pick();
      else if (id === 'close') {
        if (openedRef.current) closeRepo();
        else getCurrentWindow().close();
      } else if (id === 'reload') reload();
      else if (id === 'palette') openPalette();
      else if (id === 'copyId') {
        const c = openedRef.current && control.current?.current();
        if (c) copyId(c);
      }
      else if (id.startsWith('recent:')) {
        const i = Number(id.slice(7));
        const r = cfg?.recent[i];
        if (r) openPath(r.path);
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, [pick, closeRepo, reload, openPath, cfg, openPalette, copyId]);

  // A folder from a second launch (`fork <path>`) or from the OS opens in this window.
  useEffect(() => {
    const un = listen<string>('open-path', (e) => openPath(e.payload));
    return () => {
      un.then((f) => f());
    };
  }, [openPath]);

  // Suppress the browser context menu (the app should feel native).
  useEffect(() => {
    const f = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.selectable')) e.preventDefault();
    };
    window.addEventListener('contextmenu', f);
    return () => window.removeEventListener('contextmenu', f);
  }, []);

  if (!cfg) return null;
  const overlays = (
    <>
      {palette && (
        <CommandPalette ctl={opened ? control.current : null} cfg={cfg} onClose={closePalette}
          actions={{ pick, closeRepo, reload, copyId }} />
      )}
      {toast && <div class="toast app-toast" role="status">{toast}</div>}
    </>
  );
  if (opened) {
    return <>{overlays}<RepoView control={control} onPalette={openPalette} onCopy={copyText} key={opened.generation} opened={opened} restore={restore} snapshot={snapshot} onOpenPath={openPath} onPick={pick} onClose={closeRepo} onReload={reload} /></>;
  }
  if (busy && startPath && !error) return <div style={{ height: '100%', background: 'var(--ground)' }} />;
  return <>{overlays}<Welcome error={error} busy={busy} onOpen={openPath} onPick={pick} recentVersion={recentVersion} /></>;
}

initAppearance().then(async (cfg) => {
  // A folder given on the command line wins over the "On startup" setting.
  let startPath: string | null = await api.takeStartPath().catch(() => null);
  if (!startPath && cfg.onStartup === 'last' && cfg.recent.length) {
    const recent = await api.listRecent();
    startPath = recent.find((r) => r.exists)?.path ?? null;
  }
  render(<App startPath={startPath} />, document.getElementById('app')!);
});
