import cs, { type Dict } from './cs';
import en from './en';

export type Lang = 'cs' | 'en';
type Key = { [K in keyof Dict]: Dict[K] extends string ? K : never }[keyof Dict];
type PluralKey = { [K in keyof Dict]: Dict[K] extends string[] ? K : never }[keyof Dict];

const dicts: Record<Lang, Dict> = { cs, en };
let lang: Lang = 'cs';

export function setLang(l: string) {
  lang = l === 'en' ? 'en' : 'cs';
  document.documentElement.lang = lang;
}
export const getLang = () => lang;

/** Text from the resource file with {parameters} substituted. */
export function t(key: Key, params: Record<string, string | number> = {}): string {
  const s = (dicts[lang][key] ?? cs[key] ?? key) as string;
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in params ? String(params[k]) : `{${k}}`));
}

/** Plural form by number: cs [1, 2–4, other], en [1, other]. */
export function plural(key: PluralKey, n: number): string {
  const forms = dicts[lang][key] as string[];
  if (lang === 'cs') {
    if (n === 1) return forms[0];
    if (n >= 2 && n <= 4) return forms[1];
    return forms[2];
  }
  return n === 1 ? forms[0] : forms[1];
}

/** Number with thousands separators (cs "13 240", en "13,240"). */
export function num(n: number): string {
  return new Intl.NumberFormat(lang === 'cs' ? 'cs-CZ' : 'en-US').format(n);
}

/** "15 commits", "2 uncommitted changes"… */
export function count(key: PluralKey, n: number): string {
  return `${num(n)} ${plural(key, n)}`;
}
