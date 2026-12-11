import { getLang, t, plural } from './i18n';

export type DateFormat = 'system' | 'cs' | 'iso' | 'us';
let fmt: DateFormat = 'system';
export const setDateFormat = (f: string) => {
  fmt = (['system', 'cs', 'iso', 'us'].includes(f) ? f : 'system') as DateFormat;
};

const pad = (n: number) => String(n).padStart(2, '0');

function parts(secs: number) {
  const d = new Date(secs * 1000);
  return { d, y: d.getFullYear(), m: d.getMonth() + 1, day: d.getDate(), h: d.getHours(), min: d.getMinutes() };
}

function usTime(h: number, min: number) {
  const ap = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${pad(min)} ${ap}`;
}

/** Long date for the commit list and detail, e.g. "11. 12. 2026 09:42". */
export function dateLong(secs: number, f: DateFormat = fmt): string {
  const p = parts(secs);
  switch (f) {
    case 'cs':
      return `${p.day}. ${p.m}. ${p.y} ${pad(p.h)}:${pad(p.min)}`;
    case 'iso':
      return `${p.y}-${pad(p.m)}-${pad(p.day)} ${pad(p.h)}:${pad(p.min)}`;
    case 'us':
      return `${p.m}/${p.day}/${p.y} ${usTime(p.h, p.min)}`;
    default:
      return new Intl.DateTimeFormat(navigator.language || undefined, {
        year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
      }).format(p.d);
  }
}

/** Short date for the graph, e.g. "11. 12. 09:42". */
export function dateShort(secs: number, f: DateFormat = fmt): string {
  const p = parts(secs);
  switch (f) {
    case 'cs':
      return `${p.day}. ${p.m}. ${pad(p.h)}:${pad(p.min)}`;
    case 'iso':
      return `${pad(p.m)}-${pad(p.day)} ${pad(p.h)}:${pad(p.min)}`;
    case 'us':
      return `${p.m}/${p.day} ${usTime(p.h, p.min)}`;
    default:
      return new Intl.DateTimeFormat(navigator.language || undefined, {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
      }).format(p.d);
  }
}

/** Date without the time, in the chosen format; the year only when it is not this year. */
function dateOnly(secs: number, f: DateFormat): string {
  const p = parts(secs);
  const thisYear = p.y === new Date().getFullYear();
  switch (f) {
    case 'cs':
      return thisYear ? `${p.day}. ${p.m}.` : `${p.day}. ${p.m}. ${p.y}`;
    case 'iso':
      return `${p.y}-${pad(p.m)}-${pad(p.day)}`;
    case 'us':
      return thisYear ? `${p.m}/${p.day}` : `${p.m}/${p.day}/${p.y}`;
    default:
      return new Intl.DateTimeFormat(navigator.language || undefined, {
        year: thisYear ? undefined : 'numeric', month: 'numeric', day: 'numeric',
      }).format(p.d);
  }
}

function timeOnly(secs: number, f: DateFormat): string {
  const p = parts(secs);
  if (f === 'us') return usTime(p.h, p.min);
  if (f === 'system') return new Intl.DateTimeFormat(navigator.language || undefined, { hour: '2-digit', minute: '2-digit' }).format(p.d);
  return `${pad(p.h)}:${pad(p.min)}`;
}

/** The "When" column: "today 09:42", "yesterday 16:05", older ones the date only. */
export function when(secs: number, now = new Date(), f: DateFormat = fmt): string {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  if (secs >= startToday && secs < startToday + 86400) return t('when.today', { time: timeOnly(secs, f) });
  if (secs >= startToday - 86400 && secs < startToday) return t('when.yesterday', { time: timeOnly(secs, f) });
  return dateOnly(secs, f);
}

/** Date with the author's time zone (commit detail). */
export function dateWithZone(secs: number, offsetMin: number): string {
  const s = dateLong(secs);
  const localOffset = -new Date(secs * 1000).getTimezoneOffset();
  if (localOffset === offsetMin) return s;
  const sign = offsetMin >= 0 ? '+' : '−';
  const a = Math.abs(offsetMin);
  return `${s} (UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)})`;
}

/** "today 9:42", "yesterday", "3. 12." for recent repositories. */
export function whenOpened(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= startToday) return t('welcome.today', { time: `${d.getHours()}:${pad(d.getMinutes())}` });
  if (ms >= startToday - 86400000) return t('welcome.yesterday');
  if (getLang() === 'cs') return d.getFullYear() === now.getFullYear() ? `${d.getDate()}. ${d.getMonth() + 1}.` : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(d);
}

/** "2 min ago" plus the full wording for the tooltip. */
export function loadedAgo(ms: number, now = Date.now()): { short: string; long: string } {
  const mins = Math.floor((now - ms) / 60000);
  if (mins < 1) return { short: t('ago.now'), long: t('agoLong.now') };
  if (mins < 60) return { short: t('ago.min', { n: mins }), long: t('agoLong.min', { n: mins, minutes: plural('plural.minute', mins) }) };
  const h = Math.floor(mins / 60);
  return { short: t('ago.hour', { n: h }), long: t('agoLong.hour', { n: h, hours: plural('plural.hour', h) }) };
}
