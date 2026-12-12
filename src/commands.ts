// Shared command table (src/commands.json): titles, shortcuts and menu labels.
// The palette, tooltips and the macOS menu all read the same entries.
import table from './commands.json';
import { getLang } from './i18n';
import { isMac } from './platform';

export type CommandId =
  | 'palette' | 'goBranch' | 'goTag' | 'goHead' | 'clearFocus' | 'branchTip' | 'copyBranch' | 'findCommit' | 'copyId'
  | 'open' | 'switch' | 'close' | 'reload' | 'themeDark' | 'themeLight' | 'themeSystem' | 'toggleDetail' | 'showDetail' | 'hideDetail' | 'density' | 'settings' | 'about';
export type CommandGroup = 'navigate' | 'branch' | 'commit' | 'repo' | 'app';

export interface Command {
  id: CommandId;
  group: CommandGroup;
  palette?: boolean;
  title: { cs: string; en: string };
  keys?: { win: string[]; mac: string[] };
  accel?: string;
}

export const COMMANDS = table.commands as Command[];
const byId = new Map(COMMANDS.map((c) => [c.id, c]));

export const command = (id: CommandId) => byId.get(id)!;
export const commandTitle = (c: Command) => (getLang() === 'en' ? c.title.en : c.title.cs);
/** Shortcuts of a command on this platform (first = primary). */
export const commandKeys = (id: CommandId): string[] => (isMac ? byId.get(id)?.keys?.mac : byId.get(id)?.keys?.win) ?? [];
/** Primary shortcut, or '' when there is none. */
export const key = (id: CommandId) => commandKeys(id)[0] ?? '';
