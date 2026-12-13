// Diff window: one non-modal window per commit showing one of its files. The main window opens
// it (or switches it to another file) through the open_diff command. Alt+↑/↓ (⌥↑/⌥↓) move
// between the commit's files, Esc closes the window. The header switches between unified and
// side-by-side, and between the changes only and the whole file; both choices are remembered.
import './platform';
import './styles.css';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, type CommitDetail, type DiffTarget } from './api';
import { initAppearance, useConfig } from './appearance';
import { DiffView, KindLetter, PathName, type DiffMode } from './components/DiffView';
import { IconArrowDown, IconArrowUp, IconChangesOnly, IconCopy, IconSplit, IconUnified, IconWholeFile } from './components/icons';
import { when } from './format';
import { num, t } from './i18n';
import { isMac, isWin } from './platform';
import { laneVar } from './tokens';
import { WindowControls } from './views/WindowControls';

const MODE_KEY = 'fork.diffMode';
const FULL_KEY = 'fork.diffFull';
const alt = isMac ? '⌥' : 'Alt+';

function DiffApp() {
  useConfig();
  const [target, setTarget] = useState<DiffTarget | null>(null);
  const [commit, setCommit] = useState<CommitDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setModeState] = useState<DiffMode>(localStorage.getItem(MODE_KEY) === 'split' ? 'split' : 'unified');
  const [copied, setCopied] = useState(false);
  const setMode = (m: DiffMode) => { setModeState(m); localStorage.setItem(MODE_KEY, m); };
  const [full, setFullState] = useState(localStorage.getItem(FULL_KEY) === '1');
  const setFull = (f: boolean) => { setFullState(f); localStorage.setItem(FULL_KEY, f ? '1' : '0'); };

  useEffect(() => {
    api.diffTarget().then(setTarget);
    const un = listen<DiffTarget>('diff-show', (e) => setTarget(e.payload));
    getCurrentWindow().show();
    return () => {
      un.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (!target || commit?.id === target.commit) return;
    let live = true;
    setErr(null);
    api.commitDetail(target.commit).then((d) => live && setCommit(d)).catch((e) => live && setErr(String(e)));
    return () => {
      live = false;
    };
  }, [target?.commit]);

  const shown = commit && target && commit.id === target.commit ? commit : null;
  const index = shown ? shown.files.findIndex((f) => f.path === target!.path) : -1;
  const file = index >= 0 ? shown!.files[index] : null;
  const step = (delta: number) => {
    const next = shown && index >= 0 ? shown.files[index + delta] : undefined;
    if (next) setTarget({ ...target!, path: next.path });
  };
  const copyPath = async () => {
    if (!file) return;
    await writeText(file.path);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); getCurrentWindow().close(); }
      else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
      else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div class="vc diffwin">
      {isWin && <WindowControls />}
      <header class={'dw-head' + (isWin ? ' under-controls' : '') + (isMac ? ' mac' : '')} data-tauri-drag-region>
        {file ? (
          <>
            <span class="kind-chip"><KindLetter kind={file.kind} /></span>
            <span class="mono ellipsis dw-path selectable" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
              {file.oldPath && <span class="muted">{file.oldPath} → </span>}<PathName path={file.path} strong />
            </span>
            <button type="button" class="dp-copy" aria-label={t('diff.copyPath')} title={copied ? t('detail.copied') : t('diff.copyPath')} onClick={copyPath}>
              <IconCopy size={13} />
            </button>
            {!file.binary && (
              <span class="mono dw-sum"><span style={{ color: 'var(--add)' }}>+{num(file.additions)}</span> <span style={{ color: 'var(--del)' }}>−{num(file.deletions)}</span></span>
            )}
          </>
        ) : (
          <span class="muted dw-path">{err ?? t('diff.loading')}</span>
        )}
        <span class="drag-fill" data-tauri-drag-region />
        <div class="seg seg-icons" role="radiogroup" aria-label={t('diff.extent')}>
          {([false, true] as const).map((f) => {
            const label = t(f ? 'diff.wholeFile' : 'diff.changesOnly');
            return (
              <button type="button" key={String(f)} role="radio" aria-checked={full === f} aria-label={label} title={label}
                class={full === f ? 'on' : undefined} onClick={() => setFull(f)}>
                {f ? <IconWholeFile size={16} /> : <IconChangesOnly size={16} />}
              </button>
            );
          })}
        </div>
        <div class="seg seg-icons" role="radiogroup" aria-label={t('diff.mode')}>
          {(['unified', 'split'] as const).map((m) => {
            const label = t(m === 'unified' ? 'diff.unified' : 'diff.split');
            return (
              <button type="button" key={m} role="radio" aria-checked={mode === m} aria-label={label} title={label}
                class={mode === m ? 'on' : undefined} onClick={() => setMode(m)}>
                {m === 'unified' ? <IconUnified size={16} /> : <IconSplit size={16} />}
              </button>
            );
          })}
        </div>
        <div class="dw-nav">
          <button type="button" class="dp-nav" aria-label={t('diff.prevFile', { key: `${alt}↑` })} title={t('diff.prevFile', { key: `${alt}↑` })}
            disabled={index <= 0} onClick={() => step(-1)}>
            <IconArrowUp size={14} />
          </button>
          {shown && index >= 0 && <span class="muted dw-count">{t('diff.fileOf', { n: num(index + 1), total: num(shown.files.length) })}</span>}
          <button type="button" class="dp-nav" aria-label={t('diff.nextFile', { key: `${alt}↓` })} title={t('diff.nextFile', { key: `${alt}↓` })}
            disabled={!shown || index < 0 || index >= shown.files.length - 1} onClick={() => step(1)}>
            <IconArrowDown size={14} />
          </button>
        </div>
      </header>
      {shown && (
        <div class="dw-commit" data-tauri-drag-region>
          <span class="dot7" style={{ background: laneVar(target!.color) }} />
          <span class="mono">{shown.short}</span>
          <span class="ellipsis dw-subject">{shown.subject}</span>
          <span class="muted dw-by">{shown.author.name} · {when(shown.author.time)}</span>
        </div>
      )}
      <main class="dw-body">{shown && file && <DiffView key={shown.id + file.path} commit={shown.id} file={file} mode={mode} full={full} />}</main>
    </div>
  );
}

initAppearance().then(() => render(<DiffApp />, document.getElementById('app')!));
