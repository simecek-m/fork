/**
 * Side-by-side rows of a diff hunk: context lines on both sides, a run of deletions paired
 * line by line with the additions that follow it, blanks where one side has fewer lines.
 * Pure, so scripts/check.ts can test it.
 */
import type { DiffLine } from './api';

export interface SplitRow { left: DiffLine | null; right: DiffLine | null }

export function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };
  for (const l of lines) {
    if (l.kind === '-') {
      if (adds.length) flush();
      dels.push(l);
    } else if (l.kind === '+') adds.push(l);
    else {
      flush();
      // "\ No newline at end of file" belongs to the side of the line before it
      if (l.kind === '\\') {
        const prev = rows[rows.length - 1];
        rows.push(prev && !prev.right ? { left: l, right: null } : prev && !prev.left ? { left: null, right: l } : { left: l, right: l });
      } else rows.push({ left: l, right: l });
    }
  }
  flush();
  return rows;
}
