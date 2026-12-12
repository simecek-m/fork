// Self-checks of the pure UI helpers (commit message parser, side-by-side diff rows): `npm test`.
import { parseMessage, spans } from '../src/message.ts';

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failed++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`ok   ${name}`);
}
const p = (text: string) => ({ kind: 'para', spans: [{ text, code: false }] });

eq('hard wraps are joined', parseMessage('Fix the null token\nwhen refreshing.\n\nSecond paragraph.'), [p('Fix the null token when refreshing.'), p('Second paragraph.')]);
eq('CRLF and blank lines with spaces', parseMessage('One\r\n  \r\nTwo'), [p('One'), p('Two')]);
eq('bullets with an indented continuation', parseMessage('- first item\n  continues here\n* second\n• third'), [{
  kind: 'list', ordered: false, items: [
    { marker: '-', spans: [{ text: 'first item continues here', code: false }] },
    { marker: '*', spans: [{ text: 'second', code: false }] },
    { marker: '•', spans: [{ text: 'third', code: false }] },
  ],
}]);
eq('a lead line before the list', parseMessage('Changes:\n1. one\n2) two'), [p('Changes:'), {
  kind: 'list', ordered: true, items: [{ marker: '1.', spans: [{ text: 'one', code: false }] }, { marker: '2)', spans: [{ text: 'two', code: false }] }],
}]);
eq('code spans', spans('use `git2` not `git`!'), [
  { text: 'use ', code: false }, { text: 'git2', code: true }, { text: ' not ', code: false }, { text: 'git', code: true }, { text: '!', code: false },
]);
eq('unpaired backtick stays text', spans('a `b'), [{ text: 'a `b', code: false }]);
eq('final trailers', parseMessage('Body.\n\nRefs: #12\nCo-authored-by: A <a@b.c>'), [p('Body.'), {
  kind: 'trailers', items: [{ key: 'Refs', value: '#12' }, { key: 'Co-authored-by', value: 'A <a@b.c>' }],
}]);
eq('trailers only at the end', parseMessage('Note: this is prose.\n\nMore.'), [p('Note: this is prose.'), p('More.')]);
eq('empty body', parseMessage('  \n'), []);

if (failed) { console.error(`${failed} failed`); process.exit(1); }

// side-by-side pairing of a hunk
import { splitRows } from '../src/split.ts';
const L = (kind: ' ' | '-' | '+', n: number) => ({ kind, oldNo: kind === '+' ? null : n, newNo: kind === '-' ? null : n, text: kind + n });
const pairs = (rows: ReturnType<typeof splitRows>) => rows.map((r) => [r.left?.text ?? '', r.right?.text ?? '']);
eq('split: context on both sides, deletions paired with additions', pairs(splitRows([L(' ', 1), L('-', 2), L('-', 3), L('+', 2), L(' ', 4)])), [
  [' 1', ' 1'], ['-2', '+2'], ['-3', ''], [' 4', ' 4'],
]);
eq('split: additions only', pairs(splitRows([L('+', 1), L('+', 2)])), [['', '+1'], ['', '+2']]);
eq('split: a new run after additions starts new rows', pairs(splitRows([L('-', 1), L('+', 1), L('-', 2)])), [['-1', '+1'], ['-2', '']]);
if (failed) { console.error(`${failed} failed`); process.exit(1); }
