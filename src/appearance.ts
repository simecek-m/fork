// Appearance settings apply immediately in both windows (config-changed event).
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'preact/hooks';
import { api, type Config } from './api';
import { setDateFormat } from './format';
import { setLang } from './i18n';
import { tokenCss } from './tokens';

import '@fontsource-variable/nunito-sans';
import '@fontsource-variable/manrope';
import '@fontsource-variable/jetbrains-mono';

const style = document.createElement('style');
style.textContent = tokenCss();
document.head.prepend(style);

const media = window.matchMedia('(prefers-color-scheme: dark)');
let current: Config | null = null;
const subscribers = new Set<(c: Config) => void>();

function resolvedTheme(c: Config): 'dark' | 'light' {
  if (c.theme === 'system') return media.matches ? 'dark' : 'light';
  return c.theme;
}

function apply(c: Config) {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme(c);
  const scale = c.textSize === 'small' ? 0.93 : c.textSize === 'large' ? 1.08 : 1;
  root.style.setProperty('--ts', String(scale));
  // 36 px rows; compact is the same 4:5 smaller as before (40 → 32).
  root.style.setProperty('--row-h', c.density === 'compact' ? '29px' : '36px');
  root.dataset.density = c.density;
  setLang(c.language);
  setDateFormat(c.dateFormat);
  // Native window frame (Windows title bar, macOS traffic lights) in the same theme.
  // "System" = the window follows the OS, and prefers-color-scheme with it.
  getCurrentWindow()
    .setTheme(c.theme === 'system' ? null : c.theme)
    .catch(() => {});
}

function set(c: Config) {
  current = c;
  apply(c);
  subscribers.forEach((f) => f(c));
}

media.addEventListener('change', () => current && set(current));

export async function initAppearance(): Promise<Config> {
  const c = await api.getConfig();
  set(c);
  await listen<Config>('config-changed', (e) => set(e.payload));
  getCurrentWindow()
    .onThemeChanged(() => current && current.theme === 'system' && set(current))
    .catch(() => {});
  return c;
}

export function useConfig(): Config | null {
  const [c, setC] = useState<Config | null>(current);
  useEffect(() => {
    const f = (x: Config) => setC({ ...x });
    subscribers.add(f);
    if (current) setC({ ...current });
    return () => {
      subscribers.delete(f);
    };
  }, []);
  return c;
}

export const getConfig = () => current;
