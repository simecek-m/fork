/**
 * Splits a commit message body into blocks for the detail panel: paragraphs (git's hard wraps
 * joined), bullet or numbered lists, and a final block of trailers such as "Refs: …".
 * Pure, so scripts/check-message.ts can test it without a browser.
 */

/** A run of text; `code` is a `backtick` span. */
export interface Span { text: string; code: boolean }
export interface ListItem { marker: string; spans: Span[] }
export type Block =
  | { kind: 'para'; spans: Span[] }
  | { kind: 'list'; ordered: boolean; items: ListItem[] }
  | { kind: 'trailers'; items: { key: string; value: string }[] };

const MARKER = /^\s*([-*•]|\d+[.)])\s+(.*)$/;
const TRAILER = /^([A-Za-z][\w-]*):\s+(\S.*)$/;

/** Splits text into plain and `code` spans; an unpaired backtick stays plain text. */
export function spans(text: string): Span[] {
  const out: Span[] = [];
  const re = /`([^`]+)`/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), code: false });
    out.push({ text: m[1], code: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), code: false });
  return out;
}

const join = (lines: string[]) => lines.map((l) => l.trim()).filter(Boolean).join(' ');

export function parseMessage(body: string): Block[] {
  const paras = body.replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n/).map((p) => p.split('\n')).filter((p) => p.some((l) => l.trim()));
  const blocks: Block[] = [];
  paras.forEach((lines, pi) => {
    if (pi === paras.length - 1 && paras.length > 0 && lines.every((l) => TRAILER.test(l.trim()))) {
      blocks.push({ kind: 'trailers', items: lines.map((l) => { const m = TRAILER.exec(l.trim())!; return { key: m[1], value: m[2] }; }) });
      return;
    }
    const first = lines.findIndex((l) => MARKER.test(l));
    if (first < 0) {
      blocks.push({ kind: 'para', spans: spans(join(lines)) });
      return;
    }
    if (first > 0) blocks.push({ kind: 'para', spans: spans(join(lines.slice(0, first))) });
    const raw: { marker: string; lines: string[] }[] = [];
    for (const l of lines.slice(first)) {
      const m = MARKER.exec(l);
      if (m) raw.push({ marker: m[1], lines: [m[2]] });
      else raw[raw.length - 1].lines.push(l);
    }
    const ordered = /^\d/.test(raw[0].marker);
    blocks.push({ kind: 'list', ordered, items: raw.map((r) => ({ marker: r.marker, spans: spans(join(r.lines)) })) });
  });
  return blocks;
}
