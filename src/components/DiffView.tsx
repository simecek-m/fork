// Diff of one file of a commit: hunk headers, old/new line numbers, +/− colours and syntax
// highlighting. `full` shows the whole file (one hunk, no header) instead of the changes only.
// Used by the diff window; all colours come from tokens (add, del, well, muted, syn-*).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { api, type ChangedFile, type DiffLine, type FileDiff } from '../api';
import { splitRows } from '../split';
import { num, t } from '../i18n';

export type DiffMode = 'unified' | 'split';

type Highlighter = typeof import('../highlight');

const sign = (l: DiffLine) => (l.kind === '-' ? '−' : l.kind === '+' ? '+' : '');
const rowClass = (l: DiffLine | null) => (!l ? 'empty' : l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : l.kind === '\\' ? 'eof' : undefined);
const lineText = (l: DiffLine) => (l.kind === '\\' ? t('diff.noNewline') : l.text);

/** The text cell of a line: highlighted HTML when there is one, plain text otherwise. */
function Code({ line, html, cls }: { line: DiffLine | null; html: string | null | undefined; cls: string }) {
  if (line && html != null) return <td class={cls} dangerouslySetInnerHTML={{ __html: html }} />;
  return <td class={cls}>{line ? lineText(line) : ''}</td>;
}

export function DiffView({ commit, file, mode, full }: { commit: string; file: ChangedFile; mode: DiffMode; full: boolean }) {
  const [d, setD] = useState<FileDiff | null>(null);
  const [hl, setHl] = useState<Highlighter | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setErr(null);
    // the highlighter is loaded with the first diff, so the diff never shows up uncoloured first
    Promise.all([api.fileDiff(commit, file.path, file.oldPath, full), import('../highlight')])
      .then(([x, h]) => {
        if (!live) return;
        setHl(() => h);
        setD(x);
      })
      .catch((e) => live && setErr(String(e)));
    return () => {
      live = false;
    };
  }, [commit, file.path, full]);
  const html = useMemo(() => (d && hl ? hl.highlightHunks(file.path, d.hunks) : null), [d, hl]);

  let body: preact.ComponentChildren;
  if (err) body = <div class="note">{err}</div>;
  else if (!d) body = <div class="note">{t('diff.loading')}</div>;
  else if (d.binary || file.binary) body = <div class="note">{t('diff.binary')}</div>;
  else if (d.tooLarge) body = <div class="note">{t('diff.tooLarge')}</div>;
  else if (!d.hunks.length) body = <div class="note">{t('diff.empty')}</div>;
  else
    body = (
      <>
        <table class={'selectable ' + mode}>
          {mode === 'split' && (
            <colgroup><col class="c-no" /><col class="c-sign" /><col /><col class="c-no" /><col class="c-sign" /><col /></colgroup>
          )}
          <tbody>
            {d.hunks.map((h, hi) => {
              const lineHtml = new Map(h.lines.map((l, li) => [l, html?.[hi][li]]));
              return (
                <>
                  {!full && <tr class="hunk" key={'h' + hi}><td colSpan={mode === 'split' ? 6 : 4}>{h.header}</td></tr>}
                  {mode === 'unified'
                    ? h.lines.map((l, li) => (
                      <tr key={hi + ':' + li} class={rowClass(l)}>
                        <td class="no">{l.oldNo ?? ''}</td>
                        <td class="no">{l.newNo ?? ''}</td>
                        <td class="sign">{sign(l)}</td>
                        <Code line={l} html={lineHtml.get(l)} cls="code" />
                      </tr>
                    ))
                    : splitRows(h.lines).map((r, ri) => (
                      <tr key={hi + ':' + ri}>
                        <td class={'no ' + (rowClass(r.left) ?? '')}>{r.left?.oldNo ?? ''}</td>
                        <td class={'sign ' + (rowClass(r.left) ?? '')}>{r.left ? sign(r.left) : ''}</td>
                        <Code line={r.left} html={r.left && lineHtml.get(r.left)} cls={'code half ' + (rowClass(r.left) ?? '')} />
                        <td class={'no ' + (rowClass(r.right) ?? '')}>{r.right?.newNo ?? ''}</td>
                        <td class={'sign ' + (rowClass(r.right) ?? '')}>{r.right ? sign(r.right) : ''}</td>
                        <Code line={r.right} html={r.right && lineHtml.get(r.right)} cls={'code half ' + (rowClass(r.right) ?? '')} />
                      </tr>
                    ))}
                </>
              );
            })}
          </tbody>
        </table>
        {d.truncated && <div class="note">{t('diff.truncated', { shown: num(d.hunks.reduce((n, h) => n + h.lines.length, 0)), total: num(d.totalLines) })}</div>}
      </>
    );
  return (
    <div class="diff" role="region" aria-label={t('diff.label', { path: file.path })} tabIndex={0}>
      {body}
    </div>
  );
}

/** A path with its folder muted and the file name in full colour (bold with `strong`). */
export function PathName({ path, strong }: { path: string; strong?: boolean }) {
  const i = path.lastIndexOf('/');
  const name = strong ? <b>{path.slice(i + 1)}</b> : path.slice(i + 1);
  return i < 0 ? <>{name}</> : <><span class="muted">{path.slice(0, i + 1)}</span>{name}</>;
}

/** The kind letter of a changed file: A in the add colour, D in the delete colour, the rest muted. */
export function KindLetter({ kind }: { kind: string }) {
  const color = kind === 'A' || kind === '?' ? 'var(--add)' : kind === 'D' || kind === 'U' ? 'var(--del)' : 'var(--muted)';
  return <span class="kind" style={{ color }} title={t(`kind.${kind}` as 'kind.M')} aria-label={t(`kind.${kind}` as 'kind.M')}>{kind}</span>;
}
