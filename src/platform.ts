// Platform differences: window frame, shortcuts (Ctrl / ⌘), settings layout.
import table from './commands.json';
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const isWin = !isMac;

// Primary shortcuts from the shared command table (src/commands.json).
const primary = (id: string) => {
  const c = table.commands.find((x) => x.id === id) as { keys?: { win: string[]; mac: string[] } } | undefined;
  return (isMac ? c?.keys?.mac[0] : c?.keys?.win[0]) ?? '';
};
export const shortcuts = {
  open: primary('open'),
  close: primary('close'),
  reload: primary('reload'),
  settings: primary('settings'),
  palette: primary('palette'),
};

/** Primary modifier: ⌘ on macOS, Ctrl on Windows. */
export const mod = (e: KeyboardEvent) => (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

document.documentElement.dataset.platform = isMac ? 'macos' : 'windows';
