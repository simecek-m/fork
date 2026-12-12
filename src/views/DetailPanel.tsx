// Detail panel on the right of the main window: whatever is selected – a commit, a branch,
// the working copy – or an overview of the repository when nothing is.
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  api, type Branch, type BranchInfo, type BranchRelation, type ChangedFile, type CommitDetail, type FileDiff, type ListCommit,
  type RepoRefs, type WorkingStatus,
} from '../api';
import { IconArrowDown, IconArrowUp, IconChevron, IconClose, IconCopy, IconWorking } from '../components/icons';
import { parseMessage, type Span } from '../message';
import { dateLong, dateWithZone, when } from '../format';
import { count, num, t } from '../i18n';
import { laneFg, laneHalo, laneVar } from '../tokens';

export type Sel = { kind: 'commit'; id: string } | { kind: 'branch'; name: string } | { kind: 'wc' } | null;

interface Props {
  sel: Sel;
  refs: RepoRefs;
  /** The detail floats over the graph (narrow window). */
  overlay: boolean;
  /** The window buttons sit over the right end of the header (Windows, no title bar). */
  underControls: boolean;
  branchInfo: BranchInfo | null;
  relations: Map<string, BranchRelation>;
  dirty: number | null;
  total: number | null;
  colorOfCommit: (id: string) => number;
  canStep: { prev: boolean; next: boolean };
  onStep: (delta: number) => void;
  onSelectCommit: (id: string) => void;
  onCopyId: (id: string) => void;
  onClose: () => void;
}

export function DetailPanel(p: Props) {
  const { sel } = p;
  const title = !sel ? t('panel.repo') : sel.kind === 'commit' ? t('panel.commit') : sel.kind === 'branch' ? t('panel.branch') : t('panel.workingCopy');
  const stepping = sel?.kind === 'commit' || sel?.kind === 'wc';
  return (
    <aside class={'dpanel' + (p.overlay ? ' overlay-panel' : '')} aria-label={t('panel.label')}>
      <div class={'dp-head' + (p.underControls ? ' under-controls' : '')} data-tauri-drag-region>
        <div class="dp-arrows">
          <button type="button" class="icon-btn flat hov" aria-label={t('panel.prev', { key: '↑' })} title={t('panel.prev', { key: '↑' })}
            disabled={!stepping || !p.canStep.prev} onClick={() => p.onStep(-1)}>
            <IconArrowUp size={14} />
          </button>
          <button type="button" class="icon-btn flat hov" aria-label={t('panel.next', { key: '↓' })} title={t('panel.next', { key: '↓' })}
            disabled={!stepping || !p.canStep.next} onClick={() => p.onStep(1)}>
            <IconArrowDown size={14} />
          </button>
        </div>
        <h2 data-tauri-drag-region>{title}</h2>
        <span class="drag-fill" data-tauri-drag-region />
        {p.overlay && (
          <button type="button" class="icon-btn flat hov" aria-label={t('panel.close')} title={t('panel.close')} onClick={p.onClose}>
            <IconClose size={13} />
          </button>
        )}
      </div>
      <div class="dp-body" role="region" aria-live="polite" aria-label={title}>
        {!sel && <Overview {...p} />}
        {sel?.kind === 'commit' && <CommitView key={sel.id} id={sel.id} colorOf={p.colorOfCommit} branches={p.refs.branches}
          onOpen={p.onSelectCommit} onCopyId={p.onCopyId} />}
        {sel?.kind === 'branch' && <BranchView name={sel.name} {...p} />}
        {sel?.kind === 'wc' && <WorkingView {...p} />}
      </div>
    </aside>
  );
}

// ------------------------------------------------------------------ nothing selected

function Overview({ refs, dirty, total }: Props) {
  const head = refs.head.kind === 'branch' ? refs.head.name : t('wc.detached');
  return (
    <div class="dp-pad">
      <div class="dp-title">
        <h3 class="selectable">{refs.name}</h3>
      </div>
      <div class="dgrid">
        <span class="muted">{t('ov.path')}</span>
        <span class="selectable mono small" style={{ wordBreak: 'break-all' }}>{refs.root}</span>
        <span class="muted">{t('ov.head')}</span>
        <span>{head}</span>
        <span class="muted">{t('ov.branches')}</span>
        <span>{num(refs.branches.length)}</span>
        <span class="muted">{t('ov.tags')}</span>
        <span>{num(refs.tags.length)}</span>
        <span class="muted">{t('ov.commits')}</span>
        <span>{total !== null ? num(total) : '…'}</span>
        <span class="muted">{t('ov.changes')}</span>
        <span>{dirty === null ? '…' : dirty ? count('plural.change', dirty) : t('wc.clean')}</span>
      </div>
      <p class="dp-hint">{t('ov.hint')}</p>
    </div>
  );
}

// ------------------------------------------------------------------ branch

function BranchView({ name, refs, branchInfo, relations, colorOfCommit, onSelectCommit }: Props & { name: string }) {
  const b = refs.branches.find((x) => x.name === name);
  const info = branchInfo && branchInfo.name === name ? branchInfo : null;
  const rel = relations.get(name);
  if (!b) return <div class="dp-pad muted">{t('bp.loading')}</div>;
  const color = laneVar(b.color);
  return (
    <div class="dp-pad">
      <div class="dp-title">
        <span class="dot8" style={{ background: color, boxShadow: `0 0 0 3px ${laneHalo(b.color)}` }} />
        <h3 class="selectable"><BranchName name={b.name} /></h3>
      </div>
      <div class="dgrid">
        {b.kind === 'main' && !info?.base ? (
          <><span class="muted">{t('bp.base')}</span><span>{t('bp.main')}</span></>
        ) : info && !info.base ? (
          <><span class="muted">{t('bp.base')}</span><span>{t('bp.noBase')}</span></>
        ) : (
          <>
            <span class="muted">{t('bp.base')}</span>
            <span>{info?.base ?? rel?.base ?? '…'}</span>
            <span class="muted">{t('bp.relation', { base: info?.base ?? rel?.base ?? '' })}</span>
            <span class="rel">
              <span>{t('bp.ahead', { count: num(info?.ahead ?? rel?.ahead ?? 0) })}</span>
              <span class="muted">{t('bp.behind', { count: num(info?.behind ?? rel?.behind ?? 0) })}</span>
            </span>
          </>
        )}
        <span class="muted">{t('bp.tip')}</span>
        <span><CommitLink id={b.tip} colorOf={colorOfCommit} onOpen={onSelectCommit} /></span>
        {info?.forkPoint && (
          <>
            <span class="muted">{t('bp.fork')}</span>
            <span><CommitLink id={info.forkPoint} colorOf={colorOfCommit} onOpen={onSelectCommit} /></span>
          </>
        )}
      </div>
      {!info && <div class="dp-hint">{t('bp.loading')}</div>}
      {info?.base && (
        <div class="dp-section">
          <div class="section-label">{t('bp.own', { count: num(info.uniqueIds.length) })}</div>
          {info.unique.length === 0 ? (
            <p class="dp-hint">{t('bp.none', { base: info.base })}</p>
          ) : (
            <div class="well clist" role="list">
              {info.unique.map((c) => <CommitItem key={c.id} c={c} onOpen={onSelectCommit} />)}
              {info.uniqueIds.length > info.unique.length && (
                <div class="citem muted">{t('bp.ownMore', { count: num(info.uniqueIds.length - info.unique.length) })}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A branch name with its prefix (feature/, fix/…) muted. */
/** The commit message body: paragraphs, lists, `code` and trailers, rendered without innerHTML. */
function MessageBody({ body }: { body: string }) {
  const blocks = useMemo(() => parseMessage(body), [body]);
  const text = (ss: Span[]) => ss.map((s, i) => (s.code ? <code key={i}>{s.text}</code> : s.text));
  return (
    <div class="well selectable msg">
      {blocks.map((b, i) => {
        if (b.kind === 'para') return <p key={i}>{text(b.spans)}</p>;
        if (b.kind === 'trailers') {
          return (
            <div key={i} class="msg-trailers">
              {b.items.map((x, j) => <div key={j}><b>{x.key}:</b> {x.value}</div>)}
            </div>
          );
        }
        return (
          <ul key={i} class={b.ordered ? 'ordered' : undefined}>
            {b.items.map((it, j) => (
              <li key={j}><span class="msg-marker" aria-hidden="true">{b.ordered ? it.marker : '•'}</span><span>{text(it.spans)}</span></li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}

export function BranchName({ name }: { name: string }) {
  const i = name.lastIndexOf('/');
  if (i < 0) return <>{name}</>;
  return <><span class="prefix">{name.slice(0, i + 1)}</span>{name.slice(i + 1)}</>;
}

function CommitItem({ c, onOpen }: { c: ListCommit; onOpen: (id: string) => void }) {
  return (
    <button type="button" role="listitem" class="citem row-hover" onClick={() => onOpen(c.id)} title={`${c.subject}\n${c.author} · ${dateLong(c.time)}`}>
      <span class="mono muted small">{c.short}</span>
      <span class="ellipsis" style={{ flex: 1 }}>{c.subject}</span>
      <span class="muted small" style={{ whiteSpace: 'nowrap' }}>{when(c.time)}</span>
    </button>
  );
}

/** Short ID and subject of a commit, loaded on demand; a click selects it. */
function CommitLink({ id, colorOf, onOpen }: { id: string; colorOf: (id: string) => number; onOpen: (id: string) => void }) {
  const [subject, setSubject] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.commitDetail(id).then((d) => live && setSubject(d.subject)).catch(() => {});
    return () => {
      live = false;
    };
  }, [id]);
  return (
    <button type="button" class="clink hov" onClick={() => onOpen(id)} title={id}>
      <span class="mono" style={{ color: laneFg(colorOf(id)) }}>{id.slice(0, 7)}</span>
      <span class="ellipsis">{subject ?? ''}</span>
    </button>
  );
}

// ------------------------------------------------------------------ working copy

function WorkingView({ refs, dirty }: Props) {
  const [st, setSt] = useState<WorkingStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Reload whenever the count of changes moves (the .git watcher reports it).
  useEffect(() => {
    let live = true;
    api.workingStatus().then((s) => live && setSt(s)).catch((e) => live && setErr(String(e)));
    return () => {
      live = false;
    };
  }, [dirty]);
  const head = refs.head.kind === 'branch' ? refs.head.name : t('wc.detached');
  return (
    <div class="dp-pad">
      <div class="dp-title">
        <IconWorking size={16} color="var(--muted)" />
        <h3>{t('panel.workingCopy')}</h3>
      </div>
      <div class="dgrid">
        <span class="muted">{t('wcp.branch')}</span>
        <span><BranchName name={head} /></span>
      </div>
      {err && <p class="dp-hint">{err}</p>}
      {!st && !err && <p class="dp-hint">{t('wcp.loading')}</p>}
      {st && st.total === 0 && <p class="dp-hint">{t('wcp.clean')}</p>}
      {st && st.total > 0 && (
        <div class="dp-section">
          <div class="section-label">{t('wcp.files', { count: num(st.total) })}</div>
          <div class="well" role="list">
            {st.files.map((f) => (
              <div class="file-row" role="listitem" key={f.path} title={t(`kind.${f.kind}` as 'kind.M') + (f.staged ? ` · ${t('wcp.staged')}` : '')}>
                <KindLetter kind={f.kind} />
                <span class="mono ellipsis small selectable" style={{ flex: 1, minWidth: 0 }}>{f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}</span>
                {f.staged && <span class="muted small">{t('wcp.staged')}</span>}
              </div>
            ))}
            {st.total > st.files.length && <div class="file-row muted small">{t('wcp.more', { count: num(st.total - st.files.length) })}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function KindLetter({ kind }: { kind: string }) {
  const color = kind === 'A' || kind === '?' ? 'var(--add)' : kind === 'D' || kind === 'U' ? 'var(--del)' : 'var(--muted)';
  return <span class="kind" style={{ color }} aria-label={t(`kind.${kind}` as 'kind.M')}>{kind}</span>;
}

// ------------------------------------------------------------------ commit

function CommitView({ id, colorOf, branches, onOpen, onCopyId }: {
  id: string; colorOf: (id: string) => number; branches: Branch[]; onOpen: (id: string) => void; onCopyId: (id: string) => void;
}) {
  const [d, setD] = useState<CommitDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Files whose diff is expanded (key = path).
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (path: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  useEffect(() => {
    let live = true;
    api.commitDetail(id).then((x) => live && setD(x)).catch((e) => live && setErr(String(e)));
    return () => {
      live = false;
    };
  }, [id]);

  const shown = d && d.id === id ? d : null;
  const sameDate = shown && shown.author.time === shown.committer.time;
  const sameCommitter = shown && shown.author.email === shown.committer.email && shown.author.name === shown.committer.name;
  const branchColor = (name: string) => branches.find((b) => b.name === name)?.color ?? 0;

  return (
    <div class="dp-pad">
      <div class="dp-title">
        <span class="dot8" style={{ marginTop: '7px', background: laneVar(colorOf(id)) }} />
        <h3 class="selectable">{shown ? shown.subject : err ?? t('detail.loading')}</h3>
      </div>
      {shown && (
        <>
          <div class="dgrid">
            <span class="muted">{t('detail.commit')}</span>
            <span class="idline">
              <span class="mono selectable small" style={{ wordBreak: 'break-all' }}>{shown.id}</span>
              <button type="button" class="icon-btn flat hov" aria-label={t('detail.copyId')} title={t('detail.copyId')} onClick={() => onCopyId(shown.id)}>
                <IconCopy size={13} />
              </button>
            </span>
            <span class="muted">{t('detail.author')}</span>
            <span class="selectable">{shown.author.name} <span class="muted">&lt;{shown.author.email}&gt;</span></span>
            {!sameCommitter && (
              <>
                <span class="muted">{t('detail.committer')}</span>
                <span class="selectable">{shown.committer.name} <span class="muted">&lt;{shown.committer.email}&gt;</span></span>
              </>
            )}
            <span class="muted">{sameDate ? t('detail.date') : t('detail.authorDate')}</span>
            <span>{dateWithZone(shown.author.time, shown.author.offset)}</span>
            {!sameDate && (
              <>
                <span class="muted">{t('detail.commitDate')}</span>
                <span>{dateWithZone(shown.committer.time, shown.committer.offset)}</span>
              </>
            )}
            <span class="muted">{t('detail.parents')}</span>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {shown.parents.map((p) => (
                <button type="button" key={p} class="pill-btn hov" style={{ color: laneFg(colorOf(p)) }} onClick={() => onOpen(p)} title={p}>{p.slice(0, 7)}</button>
              ))}
              {shown.parents.length === 0 && <span class="muted">{t('detail.root')}</span>}
            </span>
            <span class="muted">{t('detail.branches')}</span>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {shown.branches.map((b) => {
                const c = branchColor(b);
                return <span key={b} class="ref" style={{ borderColor: laneVar(c), color: laneFg(c) }}>{b}</span>;
              })}
              {shown.tags.map((g) => <span key={g} class="ref" style={{ background: 'var(--track)', color: 'var(--text)' }}>{g}</span>)}
              {shown.branches.length === 0 && <span class="muted">{t('detail.notOnBranch')}</span>}
            </span>
          </div>
          {shown.body && <MessageBody body={shown.body} />}
          <div class="dp-section">
            <div class="section-label">
              {t('detail.files', { count: shown.fileCount })}
              {shown.fileCount > 0 && (
                <span style={{ marginLeft: '8px' }}>
                  <span style={{ color: 'var(--add)' }}>+{shown.additions}</span> <span style={{ color: 'var(--del)' }}>−{shown.deletions}</span>
                </span>
              )}
            </div>
            {shown.files.length > 0 && (
              <div class="well" style={{ overflow: 'hidden' }}>
                {shown.files.map((f) => {
                  const expanded = open.has(f.path);
                  const diffId = `diff-${f.path}`;
                  return (
                    <>
                      <button type="button" class="file-row" key={f.path + f.kind} aria-expanded={expanded} aria-controls={expanded ? diffId : undefined}
                        onClick={() => toggle(f.path)} title={(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path) + ' · ' + t(expanded ? 'detail.hideDiff' : 'detail.showDiff')}>
                        <IconChevron size={12} class="chev" />
                        <KindLetter kind={f.kind} />
                        <span class="mono ellipsis small" style={{ flex: 1, minWidth: 0 }}>{f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}</span>
                        {f.binary ? (
                          <span class="muted small">{t('detail.binary')}</span>
                        ) : (
                          <span class="mono small" style={{ whiteSpace: 'nowrap' }}>
                            <span style={{ color: 'var(--add)' }}>+{f.additions}</span> <span style={{ color: 'var(--del)' }}>−{f.deletions}</span>
                          </span>
                        )}
                      </button>
                      {expanded && <DiffView key={diffId} domId={diffId} commit={shown.id} file={f} />}
                    </>
                  );
                })}
                {shown.fileCount > shown.files.length && (
                  <div class="file-row muted">{t('detail.filesMore', { count: count('plural.file', shown.fileCount - shown.files.length) })}</div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Inline unified diff of one file: hunk headers, old/new line numbers, +/− colouring. */
function DiffView({ commit, file, domId }: { commit: string; file: ChangedFile; domId: string }) {
  const [d, setD] = useState<FileDiff | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.fileDiff(commit, file.path, file.oldPath).then((x) => live && setD(x)).catch((e) => live && setErr(String(e)));
    return () => {
      live = false;
    };
  }, [commit, file.path]);

  let body: preact.ComponentChildren;
  if (err) body = <div class="note">{err}</div>;
  else if (!d) body = <div class="note">{t('diff.loading')}</div>;
  else if (d.binary || file.binary) body = <div class="note">{t('diff.binary')}</div>;
  else if (d.tooLarge) body = <div class="note">{t('diff.tooLarge')}</div>;
  else if (!d.hunks.length) body = <div class="note">{t('diff.empty')}</div>;
  else
    body = (
      <>
        <table class="selectable">
          <tbody>
            {d.hunks.map((h, hi) => (
              <>
                <tr class="hunk" key={'h' + hi}><td class="no" /><td class="no" /><td class="sign" /><td>{h.header}</td></tr>
                {h.lines.map((l, li) => (
                  <tr key={hi + ':' + li} class={l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : l.kind === '\\' ? 'eof' : undefined}>
                    <td class="no">{l.oldNo ?? ''}</td>
                    <td class="no">{l.newNo ?? ''}</td>
                    <td class="sign">{l.kind === '\\' ? '' : l.kind === ' ' ? '' : l.kind === '-' ? '−' : '+'}</td>
                    <td>{l.kind === '\\' ? t('diff.noNewline') : l.text}</td>
                  </tr>
                ))}
              </>
            ))}
          </tbody>
        </table>
        {d.truncated && <div class="note">{t('diff.truncated', { shown: num(d.hunks.reduce((n, h) => n + h.lines.length, 0)), total: num(d.totalLines) })}</div>}
      </>
    );
  return (
    <div id={domId} class="diff" role="region" aria-label={t('diff.label', { path: file.path })} tabIndex={0}>
      {body}
    </div>
  );
}
