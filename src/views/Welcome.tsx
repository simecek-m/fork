// Welcome screen: shown when no repository is open.
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect, useState } from 'preact/hooks';
import { api, errorPath, type OpenError, type RecentEntry } from '../api';
import { IconBranch, IconClock, IconFolder, IconWarn } from '../components/icons';
import { LogoLarge, LogoSmall } from '../components/Logo';
import { whenOpened } from '../format';
import { t } from '../i18n';
import { isMac, isWin, shortcuts } from '../platform';
import { WindowControls } from './WindowControls';

export function ErrorAlert({ error }: { error: OpenError }) {
  const { path, message } = errorPath(error);
  const k = error.kind;
  return (
    <div role="alert" class="alert">
      <IconWarn size={18} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
        <strong>{t(`error.${k}` as 'error.other')}</strong>
        {path && <span class="mono selectable" style={{ fontSize: '12px', wordBreak: 'break-all' }}>{path}</span>}
        <span>{t(`error.${k}.hint` as 'error.other.hint', { message })}</span>
      </div>
    </div>
  );
}

export function MacTitle() {
  return (
    <div class="titlebar-mac drag" data-tauri-drag-region>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', pointerEvents: 'none' }}>
        <LogoSmall />
        {t('appName')}
      </span>
    </div>
  );
}

export function Welcome({ error, busy, onOpen, onPick, recentVersion }: {
  error: OpenError | null;
  busy: boolean;
  onOpen: (path: string) => void;
  onPick: () => void;
  recentVersion: number;
}) {
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const refresh = () => api.listRecent().then(setRecent).catch(() => setRecent([]));
  useEffect(() => {
    refresh();
  }, [recentVersion]);

  // Dropping a folder onto the window (Tauri provides full paths).
  useEffect(() => {
    let un: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === 'over' || p.type === 'enter') setDragOver(true);
        else if (p.type === 'leave') setDragOver(false);
        else if (p.type === 'drop') {
          setDragOver(false);
          if (p.paths.length) onOpen(p.paths[0]);
        }
      })
      .then((f) => (un = f));
    return () => un?.();
  }, [onOpen]);

  const remove = async (path: string) => {
    await api.removeRecent(path);
    refresh();
  };

  return (
    <div class="welcome">
      {isMac && <MacTitle />}
      {/* Windows: no native title bar – a drag strip and the window buttons over the top edge */}
      {isWin && <div class="welcome-drag" data-tauri-drag-region />}
      {isWin && <WindowControls />}
      <main>
        <div class="cols-w">
          <section aria-labelledby="open-title" class="open-card">
            <LogoLarge size={64} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <h1 id="open-title">{t('welcome.title')}</h1>
              <p>{t('welcome.lead')}</p>
            </div>
            {error && <ErrorAlert error={error} />}
            <div class={'drop' + (dragOver ? ' active' : '')}>
              <IconFolder size={32} color="var(--muted)" width={1.6} />
              <span style={{ fontSize: '15px', fontWeight: 700 }}>{dragOver ? t('welcome.dropActive') : t('welcome.drop')}</span>
              <span class="muted" style={{ fontSize: '12px' }}>{t('welcome.or')}</span>
              <button type="button" class="choose" onClick={onPick} disabled={busy}>
                {busy ? t('welcome.opening') : t('welcome.choose')}
                <span class="kbd">{shortcuts.open}</span>
              </button>
            </div>
          </section>

          <section aria-labelledby="recent-title" class="recent-card">
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', padding: '20px 20px 12px' }}>
              <h2 id="recent-title">{t('welcome.recent')}</h2>
              {recent && recent.length > 0 && <span class="muted" style={{ fontSize: '12px' }}>{recent.length}</span>}
            </div>
            {recent && recent.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', padding: '0 8px 8px', overflowY: 'auto' }}>
                {recent.map((r) =>
                  r.exists ? (
                    <button type="button" key={r.path} class="recent-item" onClick={() => onOpen(r.path)} title={r.path}>
                      <IconFolder size={20} color="var(--accent)" />
                      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span style={{ fontWeight: 600 }}>{r.name}</span>
                        <span class="muted ellipsis" style={{ fontSize: '11.5px' }}>{r.path}</span>
                      </span>
                      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                        {r.branch && (
                          <span class="chip">
                            <IconBranch size={10} />
                            {r.branch}
                          </span>
                        )}
                        <span class="muted" style={{ fontSize: '11px' }}>{whenOpened(r.opened)}</span>
                      </span>
                    </button>
                  ) : (
                    <div key={r.path} style={{ display: 'flex', alignItems: 'center', gap: '12px', minHeight: '60px', padding: '8px 12px', borderRadius: 'var(--r-control)' }} title={r.path}>
                      <IconFolder size={20} color="var(--muted)" dashed />
                      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span class="muted" style={{ fontWeight: 600 }}>{r.name}</span>
                        <span style={{ fontSize: '11.5px', color: 'var(--err-text)' }}>{t('welcome.missing')}</span>
                      </span>
                      <button type="button" class="btn small" onClick={() => remove(r.path)}>{t('welcome.remove')}</button>
                    </div>
                  ),
                )}
              </div>
            )}
            {recent && recent.length === 0 && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '32px 28px 40px', textAlign: 'center' }}>
                <IconClock size={28} color="var(--muted)" />
                <span style={{ fontWeight: 500 }}>{t('welcome.emptyTitle')}</span>
                <span class="muted" style={{ maxWidth: '260px', fontSize: '12.5px', lineHeight: 1.5 }}>{t('welcome.emptyText')}</span>
              </div>
            )}
          </section>
        </div>
        <p class="muted" style={{ margin: 0, maxWidth: '960px', fontSize: '12px', textAlign: 'center' }}>{t('welcome.readonly')}</p>
      </main>
    </div>
  );
}
