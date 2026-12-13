// Self-checks of the pure UI helpers (commit message parser, side-by-side diff rows, panel widths): `npm test`.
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

// panel widths of the main window
import { fitPanels, sideMax, detailMax, detailDrag, REOPEN_AT } from '../src/layout.ts';
eq('layout: wide window keeps the saved widths', fitPanels(1440, 252, 372, false), { side: 252, detail: 372, overlay: false });
eq('layout: the detail panel shrinks before the history', fitPanels(1100, 252, 500, false), { side: 252, detail: 426, overlay: false });
eq('layout: floats once the panel would go under its minimum', fitPanels(960, 252, 372, false), { side: 252, detail: 372, overlay: true });
eq('layout: collapsed gives the history everything', fitPanels(960, 252, 372, true), { side: 252, detail: 0, overlay: false });
eq('layout: saved widths out of range are clamped', fitPanels(2000, 50, 9999, false), { side: 200, detail: 560, overlay: false });
eq('layout: drag limits keep the history at 420', [sideMax(1100, fitPanels(1100, 252, 372, false)), detailMax(1100, fitPanels(1100, 252, 372, false))], [378, 426]);
eq('layout: dragging the detail divider', [detailDrag(500, 560), detailDrag(220, 560), detailDrag(219, 560), detailDrag(900, 560)], [
  { hidden: false, width: 500 }, { hidden: false, width: 300 }, { hidden: true, width: 300 }, { hidden: false, width: 560 },
]);
eq('layout: dragging the hidden panel back', [detailDrag(119, 560, REOPEN_AT), detailDrag(120, 560, REOPEN_AT)], [
  { hidden: true, width: 300 }, { hidden: false, width: 300 },
]);
eq('layout: sidebar limit without a docked panel', sideMax(960, fitPanels(960, 252, 372, true)), 400);

// syntax highlighting of diff lines
import { highlightHunks, languageOf, splitHtmlLines } from '../src/highlight.ts';
eq('highlight: language by name', ['src/a.tsx', 'Cargo.toml', 'Dockerfile', 'x/Makefile', 'README', 'notes.txt'].map(languageOf), ['typescript', 'ini', 'dockerfile', 'makefile', null, null]);
eq('highlight: open spans are closed and reopened per line', splitHtmlLines('<span class="c">/* a\nb */</span> x'), ['<span class="c">/* a</span>', '<span class="c">b */</span> x']);
const H = (kind: ' ' | '-' | '+' | '\\', text: string) => ({ kind, oldNo: null, newNo: null, text });
const hl = highlightHunks('a.ts', [{ header: '', lines: [H(' ', '/* one'), H('-', 'two */'), H('+', 'let x = 1;'), H(' ', 'done */'), H('\\', 'eof')] }])!;
eq('highlight: one entry per line, none for the newline marker', [hl[0].length, hl[0][4]], [5, null]);
eq('highlight: a comment spans lines on the old side', hl[0][1]!.startsWith('<span class="hljs-comment">'), true);
eq('highlight: the new side keeps the comment open over the added line', [hl[0][2]!.startsWith('<span class="hljs-comment">'), hl[0][3]!.includes('hljs-comment')], [true, true]);
eq('highlight: keywords', highlightHunks('a.rs', [{ header: '', lines: [H('+', 'let x = 1;')] }])![0][0]!.includes('<span class="hljs-keyword">let</span>'), true);
eq('highlight: unknown files are left plain', highlightHunks('notes.txt', []), null);
eq('highlight: text is escaped', highlightHunks('a.json', [{ header: '', lines: [H('+', '"<b>"')] }])![0][0]!.includes('&lt;b&gt;'), true);
if (failed) { console.error(`${failed} failed`); process.exit(1); }
