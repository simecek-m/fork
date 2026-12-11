// Settings window: Appearance / General / About. Changes apply immediately, no Save button.
// Windows: navigation on the left. macOS: icon tabs on top, the window height follows the content.
import './platform';
import './styles.css';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api, type Config, type RecentRepo, type VersionInfo } from './api';
import { initAppearance, useConfig } from './appearance';
import { IconAppearance, IconGeneral, IconInfo } from './components/icons';
import { LogoLarge } from './components/Logo';
import { Select } from './components/Select';
import { dateLong } from './format';
import { count, num, t } from './i18n';
import { isMac } from './platform';
import { LICENSES } from './licenses';

type Section = 'appearance' | 'general' | 'about';
const SECTIONS: { id: Section; icon: (p: { size?: number }) => preact.JSX.Element }[] = [
  { id: 'appearance', icon: IconAppearance },
  { id: 'general', icon: IconGeneral },
  { id: 'about', icon: IconInfo },
];

function Row({ label, desc, wide, children }: { label: string; desc?: string; wide?: boolean; children: preact.ComponentChildren }) {
  return (
    <div class={'srow' + (wide ? ' wide' : '')}>
      <div class="slabel">
        <span>{label}</span>
        {desc && <span class="sdesc desc-win">{desc}</span>}
      </div>
      <div class="sctrl">
        {children}
        {desc && <span class="sdesc desc-mac">{desc}</span>}
      </div>
    </div>
  );
}

const PREVIEW = {
  dark: { bg: '#211F27', side: '#18171C', bar: '#3A3644', edge: '#35323E' },
  light: { bg: '#FFFFFF', side: '#F1EFF7', bar: '#E4E1EC', edge: '#E4E1EC' },
  system: { bg: 'linear-gradient(135deg, #211F27 50%, #FFFFFF 50%)', side: 'transparent', bar: '#8E889C', edge: '#8E889C' },
};

function Appearance({ cfg, set }: { cfg: Config; set: (p: Partial<Config>) => void }) {
  return (
    <>
      <Row label={t('settings.theme')} desc={t('settings.theme.desc')} wide>
        <div role="radiogroup" aria-label={t('settings.theme')} style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
          {(['dark', 'light', 'system'] as const).map((id) => {
            const on = cfg.theme === id;
            const p = PREVIEW[id];
            return (
              <button type="button" key={id} role="radio" aria-checked={on} class={'theme-opt' + (on ? ' on' : '')} onClick={() => set({ theme: id })}>
                <span style={{ height: '64px', display: 'flex', overflow: 'hidden', borderRadius: '10px', border: `1px solid ${p.edge}`, background: p.bg }}>
                  <span style={{ width: '30%', background: p.side }} />
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', padding: '9px 8px' }}>
                    <span style={{ width: '70%', height: '6px', borderRadius: '3px', background: 'var(--accent)' }} />
                    <span style={{ width: '90%', height: '6px', borderRadius: '3px', background: p.bar }} />
                    <span style={{ width: '55%', height: '6px', borderRadius: '3px', background: p.bar }} />
                  </span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '0 2px 2px' }}>
                  <span style={{ width: '14px', height: '14px', borderRadius: '50%', border: on ? '4px solid var(--accent)' : '1.5px solid var(--muted)' }} />
                  <span>{t(`settings.theme.${id}` as 'settings.theme.dark')}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Row>
      <Row label={t('settings.textSize')} desc={t('settings.textSize.desc')}>
        <Select label={t('settings.textSize')} value={cfg.textSize} onChange={(v) => set({ textSize: v })}
          options={(['small', 'medium', 'large'] as const).map((v) => ({ value: v, label: t(`settings.textSize.${v}` as 'settings.textSize.small') }))} />
      </Row>
      <Row label={t('settings.density')} desc={t('settings.density.desc')}>
        <Select label={t('settings.density')} value={cfg.density} onChange={(v) => set({ density: v })}
          options={(['compact', 'regular'] as const).map((v) => ({ value: v, label: t(`settings.density.${v}` as 'settings.density.compact') }))} />
      </Row>
      <Row label={t('settings.detailMode')} desc={t('settings.detailMode.desc')}>
        <Select label={t('settings.detailMode')} value={cfg.detailMode ?? 'dialog'} onChange={(v) => set({ detailMode: v })}
          options={(['dialog', 'inspector'] as const).map((v) => ({ value: v, label: t(`settings.detailMode.${v}` as 'settings.detailMode.dialog') }))} />
      </Row>
    </>
  );
}

function General({ cfg, set }: { cfg: Config; set: (p: Partial<Config>) => void }) {
  const [undo, setUndo] = useState<RecentRepo[] | null>(null);
  const sample = Math.floor(Date.now() / 1000);
  const clear = async () => setUndo(await api.clearRecent());
  const restore = async () => {
    if (undo) await api.restoreRecent(undo);
    setUndo(null);
  };
  useEffect(() => {
    if (!undo) return;
    const id = setTimeout(() => setUndo(null), 15000);
    return () => clearTimeout(id);
  }, [undo]);
  const n = cfg.recent.length;
  return (
    <>
      <Row label={t('settings.language')}>
        <Select label={t('settings.language')} value={cfg.language} onChange={(v) => set({ language: v })}
          options={[{ value: 'cs', label: 'Čeština' }, { value: 'en', label: 'English' }]} />
      </Row>
      <Row label={t('settings.dateFormat')} desc={t('settings.dateFormat.desc')}>
        <Select label={t('settings.dateFormat')} value={cfg.dateFormat} onChange={(v) => set({ dateFormat: v })}
          options={[
            { value: 'system', label: t('settings.dateFormat.system', { example: dateLong(sample, 'system') }) },
            { value: 'cs', label: dateLong(sample, 'cs') },
            { value: 'iso', label: dateLong(sample, 'iso') },
            { value: 'us', label: dateLong(sample, 'us') },
          ]} />
      </Row>
      <Row label={t('settings.pageSize')} desc={t('settings.pageSize.desc')}>
        <Select label={t('settings.pageSize')} value={cfg.pageSize} onChange={(v) => set({ pageSize: v })}
          options={[1000, 2000, 5000, 10000].map((v) => ({ value: v, label: t('settings.pageSize.value', { n: num(v) }) }))} />
      </Row>
      <Row label={t('settings.onStartup')}>
        <Select label={t('settings.onStartup')} value={cfg.onStartup} onChange={(v) => set({ onStartup: v })}
          options={[{ value: 'last', label: t('settings.onStartup.last') }, { value: 'welcome', label: t('settings.onStartup.welcome') }]} />
      </Row>
      <Row label={t('settings.recent')} desc={n ? t('settings.recent.desc', { count: count('plural.repo', n) }) : t('settings.recent.empty')}>
        {undo ? (
          <span class="toast" role="status">
            {t('settings.recent.cleared')}
            <button type="button" class="btn small" onClick={restore}>{t('settings.recent.undo')}</button>
          </span>
        ) : (
          <button type="button" class="btn field" disabled={!n} onClick={clear}>{t('settings.recent.clear')}</button>
        )}
      </Row>
    </>
  );
}

function About() {
  const [v, setV] = useState<VersionInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [licenses, setLicenses] = useState(false);
  useEffect(() => {
    api.versionInfo().then(setV);
  }, []);
  const copy = async () => {
    if (!v) return;
    const text = [`Fork ${v.version}`, `${v.os} (${v.arch})`, `libgit2 ${v.libgit2}`, v.git ?? 'git: –'].join('\n');
    await writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '24px', textAlign: 'center' }}>
      <LogoLarge size={88} />
      <span class="head" style={{ fontSize: '22px', fontWeight: 800 }}>Fork</span>
      <span class="muted selectable">{t('about.version', { version: v?.version ?? '…' })}</span>
      <p class="muted" style={{ margin: '4px 0 0', maxWidth: '380px', lineHeight: 1.55 }}>{t('about.text')}</p>
      <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
        <button type="button" class="btn field" onClick={() => setLicenses(true)}>{t('about.licenses')}</button>
        <button type="button" class="btn field" onClick={copy}>{copied ? t('about.copied') : t('about.copy')}</button>
      </div>
      {licenses && (
        <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && setLicenses(false)}
          onKeyDown={(e) => e.key === 'Escape' && setLicenses(false)}>
          <div class="dialog" role="dialog" aria-modal="true" aria-label={t('about.licensesTitle')} style={{ maxWidth: '560px', textAlign: 'left' }}>
            <div style={{ padding: '20px 24px 8px' }}><h2>{t('about.licensesTitle')}</h2></div>
            <div style={{ padding: '0 24px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {LICENSES.map((l) => (
                <div key={l.name} class="well" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ fontWeight: 600 }}>{l.name}</span>
                  <span class="muted">{l.license}</span>
                </div>
              ))}
            </div>
            <div class="dfoot"><button type="button" class="btn primary" autoFocus onClick={() => setLicenses(false)}>{t('close')}</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

function SettingsApp() {
  const cfg = useConfig();
  const initial = (location.hash.slice(1) as Section) || 'appearance';
  const [section, setSection] = useState<Section>(SECTIONS.some((s) => s.id === initial) ? initial : 'appearance');
  const root = useRef<HTMLDivElement>(null);
  const set = (p: Partial<Config>) => api.setConfig(p);

  useEffect(() => {
    const un = listen<string>('settings-section', (e) => setSection(e.payload as Section));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.overlay, .listbox')) getCurrentWindow().close();
      if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'w') { e.preventDefault(); getCurrentWindow().close(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      un.then((f) => f());
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    document.title = t('settings.title');
    getCurrentWindow().setTitle(t('settings.title')).catch(() => {});
  }, [cfg?.language]);

  // macOS: the window height follows the section content.
  useLayoutEffect(() => {
    if (!cfg) return;
    const w = getCurrentWindow();
    if (isMac && root.current) {
      const head = root.current.querySelector('.smac-head') as HTMLElement;
      const main = root.current.querySelector('.smain') as HTMLElement;
      const content = Array.from(main.children).reduce((h, c) => h + (c as HTMLElement).offsetHeight, 0);
      const gaps = 10 * Math.max(0, main.children.length - 1) + 48;
      const h = section === 'about' ? 600 : Math.min(760, Math.max(360, head.offsetHeight + content + gaps));
      w.setSize(new LogicalSize(820, h)).catch(() => {});
    }
    w.show();
  }, [section, cfg?.language, !!cfg]);

  if (!cfg) return null;
  const title = t(`settings.${section}` as 'settings.appearance');
  return (
    <div class="settings" ref={root}>
      {isMac && (
        <div class="smac-head drag" data-tauri-drag-region>
          <div class="smac-title" data-tauri-drag-region>{title}</div>
          <div role="tablist" aria-label={t('settings.sections')} class="smac-tabs">
            {SECTIONS.map((s) => (
              <button type="button" role="tab" key={s.id} aria-selected={s.id === section} class={s.id === section ? 'on' : ''} onClick={() => setSection(s.id)}>
                <s.icon size={20} />
                <span style={{ fontSize: '11px' }}>{t(`settings.${s.id}` as 'settings.appearance')}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div class="settings-body">
        {!isMac && (
          <nav aria-label={t('settings.sections')} class="snav" role="tablist">
            {SECTIONS.map((s) => (
              <button type="button" role="tab" key={s.id} aria-selected={s.id === section} class={s.id === section ? 'on' : ''} onClick={() => setSection(s.id)}>
                <s.icon size={16} />
                <span>{t(`settings.${s.id}` as 'settings.appearance')}</span>
              </button>
            ))}
          </nav>
        )}
        <main class="smain" role="tabpanel" aria-label={title}>
          {!isMac && <h1 class="head" style={{ margin: '0 0 14px', fontSize: '26px', fontWeight: 800, letterSpacing: '-0.01em', lineHeight: 1.25 }}>{title}</h1>}
          {section === 'appearance' && <Appearance cfg={cfg} set={set} />}
          {section === 'general' && <General cfg={cfg} set={set} />}
          {section === 'about' && <About />}
        </main>
      </div>
    </div>
  );
}

initAppearance().then(() => render(<SettingsApp />, document.getElementById('app')!));
