// Unified diff of one file of a commit: hunk headers, old/new line numbers, +/− colours.
// Used by the diff window; all colours come from tokens (add, del, add-bg, del-bg, well, muted).
import { useEffect, useState } from 'preact/hooks';
import { api, type ChangedFile, type DiffLine, type FileDiff } from '../api';
import { splitRows } from '../split';
import { num, t } from '../i18n';

export type DiffMode = 'unified' | 'split';

const sign = (l: DiffLine) => (l.kind === '-' ? '−' : l.kind === '+' ? '+' : '');
const rowClass = (l: DiffLine | null) => (!l ? 'empty' : l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : l.kind === '\\' ? 'eof' : undefined);
const lineText = (l: DiffLine) => (l.kind === '\\' ? t('diff.noNewline') : l.text);

export function DiffView({ commit, file, mode }: { commit: string; file: ChangedFile; mode: DiffMode }) {
  const [d, setD] = useState<FileDiff | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    setErr(null);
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
        <table class={'selectable ' + mode}>
          {mode === 'split' && (
            <colgroup><col class="c-no" /><col class="c-sign" /><col /><col class="c-no" /><col class="c-sign" /><col /></colgroup>
          )}
          <tbody>
            {d.hunks.map((h, hi) => (
              <>
                <tr class="hunk" key={'h' + hi}><td colSpan={mode === 'split' ? 6 : 4}>{h.header}</td></tr>
                {mode === 'unified'
                  ? h.lines.map((l, li) => (
                    <tr key={hi + ':' + li} class={rowClass(l)}>
                      <td class="no">{l.oldNo ?? ''}</td>
                      <td class="no">{l.newNo ?? ''}</td>
                      <td class="sign">{sign(l)}</td>
                      <td class="code">{lineText(l)}</td>
                    </tr>
                  ))
                  : splitRows(h.lines).map((r, ri) => (
                    <tr key={hi + ':' + ri}>
                      <td class={'no ' + (rowClass(r.left) ?? '')}>{r.left?.oldNo ?? ''}</td>
                      <td class={'sign ' + (rowClass(r.left) ?? '')}>{r.left ? sign(r.left) : ''}</td>
                      <td class={'code half ' + (rowClass(r.left) ?? '')}>{r.left ? lineText(r.left) : ''}</td>
                      <td class={'no ' + (rowClass(r.right) ?? '')}>{r.right?.newNo ?? ''}</td>
                      <td class={'sign ' + (rowClass(r.right) ?? '')}>{r.right ? sign(r.right) : ''}</td>
                      <td class={'code half ' + (rowClass(r.right) ?? '')}>{r.right ? lineText(r.right) : ''}</td>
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
