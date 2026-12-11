// Case- and diacritics-insensitive matching for the command palette.

/** Folds one character: lower case without diacritics ("Č" → "c"). */
const foldChar = (ch: string) => ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Folds a string character by character, so indexes stay aligned with the original. */
export function fold(s: string): string[] {
  return Array.from(s, (ch) => {
    const f = foldChar(ch);
    return f.length === 1 ? f : ch.toLowerCase();
  });
}

export interface Match {
  score: number;
  /** Indexes (in characters of the original text) that matched. */
  hits: number[];
}

const isWordStart = (chars: string[], i: number) => i === 0 || /[\s/_\-.:@#(]/.test(chars[i - 1]);

/**
 * Matches `query` against `text`: a substring scores highest (earlier and at a word start is better),
 * otherwise the query characters must appear in order (fuzzy), with bonuses for runs and word starts.
 */
export function match(query: string, text: string): Match | null {
  const q = fold(query.trim()).filter((c) => c !== ' ');
  if (!q.length) return { score: 0, hits: [] };
  const t = fold(text);
  const qs = q.join('');
  const ts = t.join('');
  const at = ts.indexOf(qs);
  if (at >= 0) {
    const hits = Array.from({ length: q.length }, (_, i) => at + i);
    return { score: 1000 - at + (isWordStart(t, at) ? 200 : 0) - t.length * 0.1, hits };
  }
  const hits: number[] = [];
  let score = 0;
  let ti = 0;
  for (const qc of q) {
    let found = -1;
    // Prefer a word start ahead; otherwise the next occurrence.
    for (let j = ti; j < t.length; j++) {
      if (t[j] === qc && isWordStart(t, j)) { found = j; break; }
    }
    if (found < 0) found = t.indexOf(qc, ti);
    if (found < 0) return null;
    score += 10;
    if (hits.length && found === hits[hits.length - 1] + 1) score += 15;
    if (isWordStart(t, found)) score += 20;
    score -= Math.min(found - ti, 10);
    hits.push(found);
    ti = found + 1;
  }
  return { score: score - t.length * 0.1, hits };
}
