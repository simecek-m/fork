// Commit detail: a modal dialog centered in the window (Windows and macOS).
// Esc closes it; up/down arrows switch to neighbouring commits without closing.
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, type ChangedFile, type CommitDetail, type FileDiff } from '../api';
import { IconChevron, IconClose } from '../components/icons';
import { dateWithZone } from '../format';
import { count, num, t } from '../i18n';
import { laneFg, laneHalo, laneVar } from '../tokens';

export function CommitDialog({ id, mode = 'dialog', colorOf, branchColor, onClose, onOpen, onStep }: {
  id: string;
  /** "dialog": modal in the window centre; "inspector": non-modal panel on the right. */
  mode?: 'dialog' | 'inspector';
  colorOf: (id: string) => number;
  branchColor: (name: string) => number;
  onClose: () => void;
  onOpen: (id: string) => void;
  onStep: (delta: number) => void;
}) {
  const [d, setD] = useState<CommitDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Files whose diff is expanded (key = path); reset when the commit changes.
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => setOpen(new Set()), [id]);
  const toggle = (path: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setErr(null);
    api.commitDetail(id).then((x) => live && setD(x)).catch((e) => live && setErr(String(e)));
    return () => {
      live = false;
    };
  }, [id]);

  useEffect(() => {
    // The inspector does not take focus: the lists stay in control.
    if (mode === 'dialog') box.current?.focus();
  }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); onStep(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onStep(-1); }
    else if (e.key === 'Tab' && mode === 'dialog') {
      // Keep focus inside the dialog.
      const f = box.current?.querySelectorAll<HTMLElement>('button');
      if (!f || !f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };

  const copy = async () => {
    await writeText(d?.id ?? id).catch(() => navigator.clipboard?.writeText(d?.id ?? id));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const shown = d && d.id === id ? d : null;
  const color = laneVar(colorOf(id));
  const sameDate = shown && shown.author.time === shown.committer.time;
  const sameCommitter = shown && shown.author.email === shown.committer.email && shown.author.name === shown.committer.name;

  const inspector = mode === 'inspector';
  const content = (
      <div ref={box} class={'dialog' + (inspector ? ' inspector' : '')} role={inspector ? 'complementary' : 'dialog'} aria-modal={inspector ? undefined : true}
        aria-label={t(inspector ? 'detail.inspector' : 'detail.label')} tabIndex={-1} onKeyDown={onKey}>
        <div class="dscroll">
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '20px 16px 16px 24px' }}>
          <span style={{ width: '10px', height: '10px', marginTop: '8px', borderRadius: '50%', flex: '0 0 10px', background: color }} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <h2 class="selectable">{shown ? shown.subject : err ? err : t('detail.loading')}</h2>
            {shown && (shown.branches.length > 0 || shown.tags.length > 0) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }} aria-label={t('detail.branches')}>
                {shown.branches.map((b) => {
                  const c = branchColor(b);
                  return <span key={b} class="ref" style={{ borderColor: laneVar(c), color: laneFg(c), background: 'transparent' }}>{b}</span>;
                })}
                {shown.tags.map((g) => <span key={g} class="ref" style={{ background: 'var(--track)', color: 'var(--text)' }}>{g}</span>)}
              </div>
            )}
            {shown && shown.branches.length === 0 && <span class="muted" style={{ fontSize: '12px' }}>{t('detail.notOnBranch')}</span>}
          </div>
          <button type="button" class="hov" onClick={onClose} aria-label={t('detail.close')}
            style={{ width: '36px', height: '36px', border: 0, borderRadius: 'var(--r-control)', background: 'transparent', display: 'grid', placeItems: 'center' }}>
            <IconClose size={14} />
          </button>
        </div>
        {shown && (
          <>
            <div class="dgrid">
              <span class="muted">{t('detail.commit')}</span>
              <span class="mono selectable" style={{ fontSize: '12px', wordBreak: 'break-all' }}>{shown.id}</span>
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
              <span style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {shown.parents.map((p) => (
                  <button type="button" key={p} class="pill-btn hov" style={{ color: laneFg(colorOf(p)) }} onClick={() => onOpen(p)} title={p}>{p.slice(0, 7)}</button>
                ))}
                {shown.parents.length === 0 && <span class="muted">{t('detail.root')}</span>}
              </span>
            </div>
            {shown.body && (
              <div class="well selectable" style={{ margin: '0 24px 18px', padding: '12px 14px', whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>{shown.body}</div>
            )}
            <div style={{ padding: '0 24px 22px' }}>
              <div class="section-label" style={{ paddingBottom: '8px' }}>
                {t('detail.files', { count: shown.fileCount })}
                {shown.fileCount > 0 && (
                  <span style={{ fontWeight: 600, marginLeft: '8px' }}>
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
                          onClick={() => toggle(f.path)} title={t(expanded ? 'detail.hideDiff' : 'detail.showDiff')}>
                          <IconChevron size={12} class="chev" />
                          <span style={{ width: '18px', textAlign: 'center', fontSize: '11px', fontWeight: 700, color: f.kind === 'A' ? 'var(--add)' : f.kind === 'D' ? 'var(--del)' : 'var(--muted)' }}>{f.kind}</span>
                          <span class="mono ellipsis" style={{ flex: 1, minWidth: 0, fontSize: '12px' }}>
                            {f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                          </span>
                          {f.binary ? (
                            <span class="muted" style={{ fontSize: '12px' }}>{t('detail.binary')}</span>
                          ) : (
                            <>
                              <span class="mono" style={{ minWidth: '32px', textAlign: 'right', fontSize: '12px', color: 'var(--add)' }}>+{f.additions}</span>
                              <span class="mono" style={{ minWidth: '32px', textAlign: 'right', fontSize: '12px', color: 'var(--del)' }}>−{f.deletions}</span>
                            </>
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
        <div class="dfoot">
          <span class="muted" style={{ marginRight: 'auto', fontSize: '12px' }}>{t('detail.prevNext')}</span>
          <button type="button" class="btn hov" onClick={copy} style={copied ? { background: laneHalo(2) } : undefined}>{copied ? t('detail.copied') : t('detail.copyId')}</button>
          <button type="button" class="btn primary" onClick={onClose}>{t('detail.closeBtn')}</button>
        </div>
      </div>
  );
  if (inspector) return content;
  return (
    <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {content}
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
