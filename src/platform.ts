// Platform differences: window frame, shortcuts (Ctrl / ⌘), settings layout.
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const isWin = !isMac;

export const shortcuts = isMac
  ? { open: '⌘O', close: '⌘W', reload: '⌘R', settings: '⌘,' }
  : { open: 'Ctrl+O', close: 'Ctrl+W', reload: 'F5', settings: 'Ctrl+,' };

/** Primary modifier: ⌘ on macOS, Ctrl on Windows. */
export const mod = (e: KeyboardEvent) => (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

document.documentElement.dataset.platform = isMac ? 'macos' : 'windows';
