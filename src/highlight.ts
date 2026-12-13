/**
 * Syntax highlighting of diff lines (highlight.js with a fixed set of languages). Each side of a
 * hunk (old = context + deleted lines, new = context + added lines) is highlighted as one text,
 * so strings and comments that span lines keep their colour, and then split back into lines.
 * Loaded on demand by the diff window only. Pure, so scripts/check.ts can test it.
 */
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import less from 'highlight.js/lib/languages/less';
import lua from 'highlight.js/lib/languages/lua';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import type { DiffLine, Hunk } from './api';

const LANGUAGES = {
  bash, c, cpp, csharp, css, dart, dockerfile, go, ini, java, javascript, json, kotlin, less, lua, makefile, markdown,
  php, powershell, python, ruby, rust, scss, sql, swift, typescript, xml, yaml,
};
for (const [name, def] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, def);

type Language = keyof typeof LANGUAGES;

const BY_EXTENSION: Record<string, Language> = {
  sh: 'bash', bash: 'bash', zsh: 'bash',
  c: 'c', h: 'c',
  cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp',
  cs: 'csharp',
  css: 'css',
  dart: 'dart',
  go: 'go',
  ini: 'ini', toml: 'ini', cfg: 'ini', conf: 'ini', editorconfig: 'ini', properties: 'ini',
  java: 'java',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  json: 'json', jsonc: 'json', json5: 'json',
  kt: 'kotlin', kts: 'kotlin',
  less: 'less',
  lua: 'lua',
  mk: 'makefile',
  md: 'markdown', markdown: 'markdown',
  php: 'php',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
  py: 'python', pyw: 'python',
  rb: 'ruby',
  rs: 'rust',
  scss: 'scss',
  sql: 'sql',
  swift: 'swift',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', xaml: 'xml', csproj: 'xml', props: 'xml', plist: 'xml', vue: 'xml',
  yml: 'yaml', yaml: 'yaml',
};
const BY_NAME: Record<string, Language> = {
  dockerfile: 'dockerfile', makefile: 'makefile', gnumakefile: 'makefile', gemfile: 'ruby', rakefile: 'ruby',
};

/** The language of a file by its name, or null when it is not highlighted. */
export function languageOf(path: string): Language | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith('dockerfile.')) return 'dockerfile';
  const dot = name.lastIndexOf('.');
  return dot < 0 ? null : (BY_EXTENSION[name.slice(dot + 1)] ?? null);
}

/** highlight.js HTML of several lines, split into one self-contained HTML string per line. */
export function splitHtmlLines(html: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  let line = '';
  let last = 0;
  for (const m of html.matchAll(/<span[^>]*>|<\/span>|\n/g)) {
    line += html.slice(last, m.index);
    last = m.index! + m[0].length;
    if (m[0] === '\n') {
      out.push(line + '</span>'.repeat(open.length));
      line = open.join('');
    } else {
      if (m[0] === '</span>') open.pop();
      else open.push(m[0]);
      line += m[0];
    }
  }
  out.push(line + html.slice(last));
  return out;
}

function highlightText(lines: string[], language: Language): string[] {
  if (!lines.length) return [];
  const html = hljs.highlight(lines.join('\n'), { language, ignoreIllegals: true }).value;
  const split = splitHtmlLines(html);
  return split.length === lines.length ? split : lines.map((l) => hljs.highlight(l, { language, ignoreIllegals: true }).value);
}

/**
 * Highlighted HTML for every line of the hunks, in the same order (`null` for the
 * "no newline at end of file" marker), or null when the file's language is not known.
 */
export function highlightHunks(path: string, hunks: Hunk[]): (string | null)[][] | null {
  const language = languageOf(path);
  if (!language) return null;
  return hunks.map((h) => {
    const side = (keep: DiffLine['kind']) => highlightText(h.lines.filter((l) => l.kind === ' ' || l.kind === keep).map((l) => l.text), language);
    const oldSide = side('-');
    const newSide = side('+');
    let o = 0;
    let n = 0;
    return h.lines.map((l) => {
      if (l.kind === '-') return oldSide[o++];
      if (l.kind === '+') return newSide[n++];
      if (l.kind === ' ') {
        o++;
        return newSide[n++];
      }
      return null;
    });
  });
}
