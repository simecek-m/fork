// Windows: the main window has no title bar, so the page draws minimize, maximize
// and close at the top right. Resizing, snapping and the shadow stay native; the
// top row of the panels is the drag region (double-click maximizes).
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n';

const Glyph = ({ d }: { d: string }) => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true" shape-rendering="crispEdges">
    <path d={d} />
  </svg>
);

export function WindowControls() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    const w = getCurrentWindow();
    const check = () => w.isMaximized().then(setMax).catch(() => {});
    check();
    const un = w.onResized(check);
    return () => {
      un.then((f) => f());
    };
  }, []);
  const w = getCurrentWindow();
  return (
    <div class="winctl" role="group" aria-label="Fork">
      <button type="button" tabIndex={-1} aria-label={t('win.minimize')} title={t('win.minimize')} onClick={() => w.minimize()}>
        <Glyph d="M0 5.5h10" />
      </button>
      <button type="button" tabIndex={-1} aria-label={t(max ? 'win.restore' : 'win.maximize')} title={t(max ? 'win.restore' : 'win.maximize')}
        onClick={() => w.toggleMaximize()}>
        {max ? <Glyph d="M2.5 2.5V0.5h7v7h-2M0.5 2.5h7v7h-7z" /> : <Glyph d="M0.5 0.5h9v9h-9z" />}
      </button>
      <button type="button" tabIndex={-1} class="close" aria-label={t('win.close')} title={t('win.close')} onClick={() => w.close()}>
        <Glyph d="M0 0l10 10M10 0L0 10" />
      </button>
    </div>
  );
}
