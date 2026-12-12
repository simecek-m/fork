// Command palette: one search over commands, branches, tags and commits.
// Ctrl+Shift+P / ⇧⌘P (also Ctrl+K / ⌘K). Prefixes narrow the scope:
// ">" commands, "@" branches and tags, "#" commits. No command changes the repository.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api, type Branch, type Config, type GraphRow, type ListCommit, type Tag } from '../api';
import { COMMANDS, commandKeys, commandTitle, type CommandGroup, type CommandId } from '../commands';
import { IconCommand, IconCommit, IconSearch, IconTag } from '../components/icons';
import { dateShort } from '../format';
import { fold, match } from '../fuzzy';
import { t } from '../i18n';
import { laneHalo, laneVar } from '../tokens';

/** What the open repository offers to the palette (filled in by RepoView). */
export interface RepoControl {
  branches: Branch[];
  tags: Tag[];
  rows: () => GraphRow[];
  done: () => boolean;
  /** The selected commit (shown in the detail panel). */
  current: () => string | null;
  /** The branch the branch commands act on: the focused one, else the checked-out one. */
  branchTarget: () => string | null;
  /** The focused branch, if any. */
  focused: () => string | null;
  focusBranch: (name: string) => void;
  clearFocus: () => void;
  moveToTip: (name: string) => void;
  copyBranch: (name: string) => void;
  /** Selects a commit (detail panel) and scrolls the graph to it. */
  openCommit: (id: string) => void;
  goHead: () => void;
  openSwitcher: () => void;
}

/** App-level actions (they work on the welcome screen too). */
export interface PaletteActions {
  pick: () => void;
  closeRepo: () => void;
  reload: () => void;
  copyId: (id: string) => void;
}

interface Item {
  key: string;
  kind: 'command' | 'branch' | 'tag' | 'commit';
  title: string;
  hits: number[];
  keys?: string[];
  right?: string;
  mono?: string;
  color?: number;
  run: () => void;
}
interface Group { id: string; label: string; items: Item[] }

const GROUP_ORDER: CommandGroup[] = ['navigate', 'branch', 'commit', 'repo', 'app'];
const COMMIT_LIMIT = 5;

export function CommandPalette({ ctl, cfg, actions, onClose }: {
  ctl: RepoControl | null;
  cfg: Config;
  actions: PaletteActions;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<{ q: string; items: ListCommit[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const scope = query.startsWith('>') ? 'cmd' : query.startsWith('@') ? 'ref' : query.startsWith('#') ? 'commit' : 'all';
  const q = (scope === 'all' ? query : query.slice(1)).trim();

  // ---------------------------------------------------------------- commands
  const current = ctl?.current() ?? null;
  const branch = ctl?.branchTarget() ?? null;
  const available = (id: CommandId): boolean => {
    switch (id) {
      case 'palette': return false;
      case 'goBranch': return !!ctl && ctl.branches.length > 0;
      case 'goTag': return !!ctl && ctl.tags.length > 0;
      case 'goHead': case 'findCommit': case 'switch': case 'close': case 'reload': return !!ctl;
      case 'copyId': return !!ctl && !!current;
      case 'clearFocus': return !!ctl && !!ctl.focused();
      case 'branchTip': case 'copyBranch': return !!ctl && !!branch;
      case 'themeDark': return cfg.theme !== 'dark';
      case 'themeLight': return cfg.theme !== 'light';
      case 'themeSystem': return cfg.theme !== 'system';
      case 'toggleDetail': return !!ctl;
      case 'showDetail': return !!ctl && !!cfg.detailCollapsed;
      case 'hideDetail': return !!ctl && !cfg.detailCollapsed;
      default: return true;
    }
  };

  const remember = (id: CommandId) => {
    const recent = [id, ...(cfg.recentCommands ?? []).filter((x) => x !== id)].slice(0, 3);
    api.setConfig({ recentCommands: recent }).catch(() => {});
  };

  const runCommand = (id: CommandId) => {
    remember(id);
    // Prefix commands keep the palette open and narrow the search.
    if (id === 'goBranch' || id === 'goTag') { setQuery('@'); setActive(0); input.current?.focus(); return; }
    if (id === 'findCommit') { setQuery('#'); setActive(0); input.current?.focus(); return; }
    onClose();
    switch (id) {
      case 'goHead': ctl?.goHead(); break;
      case 'clearFocus': ctl?.clearFocus(); break;
      case 'branchTip': if (branch) ctl?.moveToTip(branch); break;
      case 'copyBranch': if (branch) ctl?.copyBranch(branch); break;
      case 'copyId': if (current) actions.copyId(current); break;
      case 'open': actions.pick(); break;
      case 'switch': ctl?.openSwitcher(); break;
      case 'close': actions.closeRepo(); break;
      case 'reload': actions.reload(); break;
      case 'themeDark': api.setConfig({ theme: 'dark' }); break;
      case 'themeLight': api.setConfig({ theme: 'light' }); break;
      case 'themeSystem': api.setConfig({ theme: 'system' }); break;
      case 'toggleDetail': api.setConfig({ detailCollapsed: !cfg.detailCollapsed }); break;
      case 'showDetail': api.setConfig({ detailCollapsed: false }); break;
      case 'hideDetail': api.setConfig({ detailCollapsed: true }); break;
      case 'density': api.setConfig({ density: cfg.density === 'compact' ? 'regular' : 'compact' }); break;
      case 'settings': api.openSettings(); break;
      case 'about': api.openSettings('about'); break;
    }
  };

  const commandItem = (id: CommandId, hits: number[] = []): Item => {
    const c = COMMANDS.find((x) => x.id === id)!;
    // Branch commands name the branch they act on.
    const right = c.group === 'branch' && branch ? (id === 'clearFocus' ? ctl?.focused() ?? undefined : branch)
      : id === 'toggleDetail' ? t(cfg.detailCollapsed ? 'panel.nowHidden' : 'panel.nowShown') : undefined;
    return { key: 'c:' + id, kind: 'command', title: commandTitle(c), hits, right, keys: commandKeys(id).slice(0, 1), run: () => runCommand(id) };
  };

  // ---------------------------------------------------------------- commits in the background
  const wantCommits = !!ctl && (scope === 'all' || scope === 'commit') && q.length >= 2;
  useEffect(() => {
    if (!wantCommits || !ctl || ctl.done()) return;
    let live = true;
    const id = setTimeout(() => {
      api.searchCommits(q, COMMIT_LIMIT).then((items) => live && setRemote({ q, items })).catch(() => {});
    }, 150);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [q, wantCommits]);

  // ---------------------------------------------------------------- results
  const groups = useMemo((): Group[] => {
    const out: Group[] = [];
    const cmds = COMMANDS.filter((c) => c.palette !== false && available(c.id));

    if ((scope === 'all' || scope === 'cmd') && !q) {
      const recent = (cfg.recentCommands ?? []).map((id) => cmds.find((c) => c.id === id)).filter((c) => !!c).slice(0, 3);
      if (recent.length) out.push({ id: 'recent', label: t('palette.group.recent'), items: recent.map((c) => commandItem(c!.id)) });
      for (const g of GROUP_ORDER) {
        const items = cmds.filter((c) => c.group === g && !recent.includes(c)).map((c) => commandItem(c.id));
        if (items.length) out.push({ id: g, label: t(`palette.group.${g}` as 'palette.group.app'), items });
      }
      return out;
    }

    if ((scope === 'all' || scope === 'cmd') && q) {
      const found = cmds
        .map((c) => ({ c, m: match(q, commandTitle(c)) }))
        .filter((x) => x.m)
        .sort((a, b) => b.m!.score - a.m!.score)
        .slice(0, scope === 'all' ? 6 : 50)
        .map((x) => commandItem(x.c.id, x.m!.hits));
      if (found.length) out.push({ id: 'commands', label: t('palette.group.commands'), items: found });
    }

    if (ctl && (scope === 'all' || scope === 'ref') && (q || scope === 'ref')) {
      const limitB = scope === 'all' ? 6 : 100;
      const limitT = scope === 'all' ? 4 : 100;
      const branches = ctl.branches
        .map((b) => ({ b, m: match(q, b.name) }))
        .filter((x) => x.m)
        .sort((a, b) => b.m!.score - a.m!.score)
        .slice(0, limitB)
        .map(({ b, m }): Item => ({
          key: 'b:' + b.name, kind: 'branch', title: b.name, hits: m!.hits, color: b.color,
          right: b.isHead ? 'HEAD' : undefined, run: () => { onClose(); ctl.focusBranch(b.name); },
        }));
      if (branches.length) out.push({ id: 'branches', label: t('palette.group.branches'), items: branches });
      const tags = ctl.tags
        .map((g) => ({ g, m: match(q, g.name) }))
        .filter((x) => x.m)
        .sort((a, b) => b.m!.score - a.m!.score)
        .slice(0, limitT)
        .map(({ g, m }): Item => ({
          key: 't:' + g.name, kind: 'tag', title: g.name, hits: m!.hits, mono: g.target.slice(0, 7),
          run: () => { onClose(); ctl.openCommit(g.target); },
        }));
      if (tags.length) out.push({ id: 'tags', label: t('palette.group.tags'), items: tags });
    }

    if (wantCommits && ctl) {
      const fq = fold(q).join('');
      const hex = /^[0-9a-f]+$/.test(fq);
      const seen = new Set<string>();
      const items: Item[] = [];
      const add = (c: { id: string; short: string; subject: string; time: number }) => {
        if (seen.has(c.id) || items.length >= COMMIT_LIMIT) return;
        const byId = hex && c.id.startsWith(fq);
        const at = fold(c.subject).join('').indexOf(fq);
        if (!byId && at < 0) return;
        seen.add(c.id);
        const hits = at >= 0 ? Array.from({ length: Array.from(q).length }, (_, i) => at + i) : [];
        items.push({
          key: 'k:' + c.id, kind: 'commit', title: c.subject, hits, mono: c.short, right: dateShort(c.time),
          run: () => { onClose(); ctl.openCommit(c.id); },
        });
      };
      for (const r of ctl.rows()) {
        if (items.length >= COMMIT_LIMIT) break;
        add(r);
      }
      if (remote && remote.q === q) remote.items.forEach(add);
      if (items.length) out.push({ id: 'commits', label: t('palette.group.commits'), items });
    }
    return out;
  }, [query, cfg, ctl, remote, current, branch]);

  const flat = groups.flatMap((g) => g.items);
  const act = Math.min(active, Math.max(0, flat.length - 1));
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`#pal-opt-${act}`)?.scrollIntoView({ block: 'nearest' });
  }, [act, flat.length]);

  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation(); // the palette owns the keyboard while open
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (flat.length) setActive((act + 1) % flat.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (flat.length) setActive((act - 1 + flat.length) % flat.length); }
    else if (e.key === 'PageDown') { e.preventDefault(); setActive(Math.min(flat.length - 1, act + 8)); }
    else if (e.key === 'PageUp') { e.preventDefault(); setActive(Math.max(0, act - 8)); }
    else if (e.key === 'Enter') { e.preventDefault(); flat[act]?.run(); }
    else if (e.key === 'Tab') e.preventDefault();
  };

  const searching = wantCommits && !!ctl && !ctl.done() && (!remote || remote.q !== q);
  let n = -1;
  return (
    <>
      <div class="pal-backdrop" onMouseDown={onClose} />
      <div class="palette" role="dialog" aria-modal="true" aria-label={t('palette.label')} onKeyDown={onKey}>
        <div class="pal-input-row">
          <IconSearch size={18} color="var(--muted)" />
          <input ref={input} class="pal-input" value={query} placeholder={t('palette.placeholder')} spellcheck={false} autocomplete="off"
            role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"
            aria-activedescendant={flat.length ? `pal-opt-${act}` : undefined}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
          {searching && <span class="muted" style={{ fontSize: '12px' }}>{t('palette.searching')}</span>}
        </div>
        <div ref={list} id="pal-list" class="pal-list" role="listbox" aria-label={t('palette.label')}>
          {groups.map((g) => (
            <div key={g.id} role="group" aria-labelledby={`pal-g-${g.id}`}>
              <div id={`pal-g-${g.id}`} class="pal-head" role="presentation">{g.label}</div>
              {g.items.map((it) => {
                n++;
                const i = n;
                return (
                  <div key={it.key} id={`pal-opt-${i}`} role="option" aria-selected={i === act} class={'pal-item' + (i === act ? ' active' : '')}
                    onMouseMove={() => i !== act && setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => it.run()}>
                    <span class="pal-ico" aria-hidden="true">
                      {it.kind === 'command' && <IconCommand size={16} />}
                      {it.kind === 'branch' && <span class="dot8" style={{ background: laneVar(it.color ?? 0), boxShadow: `0 0 0 3px ${laneHalo(it.color ?? 0)}` }} />}
                      {it.kind === 'tag' && <IconTag size={15} />}
                      {it.kind === 'commit' && <IconCommit size={16} />}
                    </span>
                    {it.kind === 'commit' && <span class="mono pal-mono">{it.mono}</span>}
                    <span class="pal-title"><Highlight text={it.title} hits={it.hits} /></span>
                    <span class="pal-right">
                      {it.kind === 'tag' && <span class="mono">{it.mono}</span>}
                      {it.right && <span>{it.right}</span>}
                      {it.keys?.map((k) => <kbd key={k} class="kbdk">{k}</kbd>)}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
          {flat.length === 0 && <div class="pal-empty" role="status">{searching ? t('palette.searching') : t('palette.empty')}</div>}
        </div>
        <div class="pal-foot" aria-hidden="true">
          <span><kbd class="kbdk">↑</kbd> <kbd class="kbdk">↓</kbd> {t('palette.navigate')}</span>
          <span><kbd class="kbdk">Enter</kbd> {t('palette.run')}</span>
          <span><kbd class="kbdk">Esc</kbd> {t('palette.close')}</span>
          <span style={{ marginLeft: 'auto' }}>{t('palette.scopes')}</span>
        </div>
      </div>
    </>
  );
}

/** Text with the matched characters emphasised. */
function Highlight({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const set = new Set(hits);
  const chars = Array.from(text);
  const parts: preact.JSX.Element[] = [];
  let i = 0;
  while (i < chars.length) {
    const on = set.has(i);
    let j = i;
    while (j < chars.length && set.has(j) === on) j++;
    const s = chars.slice(i, j).join('');
    parts.push(on ? <mark key={i} class="hit">{s}</mark> : <span key={i}>{s}</span>);
    i = j;
  }
  return <>{parts}</>;
}
