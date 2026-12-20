// Interface languages. This file is the same in every mco.dev app; the text is in languages/.
//
// To add a language: copy languages/en.js, translate it, add it below and to sw.js, then
// run `node build/check-i18n.mjs`.
import en from './languages/en.js';
import fr from './languages/fr.js';
import es from './languages/es.js';
import de from './languages/de.js';

export const LANGUAGES = [en, fr, es, de];
const find = (tag) => LANGUAGES.find((l) => l.code === String(tag ?? '').toLowerCase().split('-')[0]);
const preferred = () => globalThis.navigator?.languages ?? [];

let current = en;
export const language = () => current.code;

let storageKey = null;
const saved = () => { try { return localStorage.getItem(storageKey)?.replaceAll('"', ''); } catch { return null; } };
const remember = (code) => { try { localStorage.setItem(storageKey, code); } catch {} };

/** A link such as ?lang=fr counts as choosing French. It's taken out of the address, so that
    reloading doesn't undo a later choice in Settings. */
function linkLanguage() {
  const url = new URL(location.href), asked = url.searchParams.get('lang');
  if (asked === null) return;
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
  if (find(asked)) remember(find(asked).code);
}

/** Use the language saved under `key`, else the browser's, else English (or the fallback). */
export function startLanguage(key, { guess = true, fallback = 'en' } = {}) {
  storageKey = key;
  linkLanguage();
  current = find(saved()) ?? (guess ? preferred().map(find).find(Boolean) : null) ?? find(fallback);
  applyLanguage();
}
export function setLanguage(code) {
  current = find(code) ?? current;
  applyLanguage();
}

/** Interface text, with its {placeholders} filled in. */
export function t(key, vars = {}) {
  const text = current.strings[key] ?? en.strings[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (all, name) => vars[name] ?? all);
}
/** Text that depends on a count: picks key.one or key.other, and fills in {n}. */
export const tn = (key, n, vars = {}) =>
  t(`${key}.${new Intl.PluralRules(current.code).select(n) === 'one' ? 'one' : 'other'}`, { n: num(n), ...vars });

/** For dates and times: the reader's own regional version of the language, such as en-GB. */
export const locale = () => preferred().find((tag) => find(tag) === current) ?? current.code;
export const num = (n, options) => new Intl.NumberFormat(locale(), options).format(n);

/** Translate everything marked in the HTML:
      data-i18n              the element's text
      data-i18n-html         the same, for text with tags in it
      data-i18n-link         text around the element's link, which goes where {link} is
      data-i18n-label, -title, -placeholder, -alt    that attribute (label is aria-label) */
export function applyLanguage(root = document) {
  document.documentElement.lang = current.code;
  for (const template of root.querySelectorAll('template')) applyLanguage(template.content);
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll('[data-i18n-link]')) {
    const [before, after] = t(el.dataset.i18nLink).split('{link}');
    el.replaceChildren(before, el.querySelector('a'), after);
  }
  for (const [name, attribute] of [['label', 'aria-label'], ['title', 'title'], ['placeholder', 'placeholder'], ['alt', 'alt']]) {
    for (const el of root.querySelectorAll(`[data-i18n-${name}]`)) el.setAttribute(attribute, t(el.getAttribute(`data-i18n-${name}`)));
  }
  document.documentElement.classList.remove('translating');
}

/** Fill a <select> with the languages, each under its own name, and remember the choice. */
export function languagePicker(select, onChange) {
  select.replaceChildren(...LANGUAGES.map((l) => Object.assign(document.createElement('option'), { value: l.code, textContent: l.name, lang: l.code })));
  select.value = current.code;
  select.addEventListener('change', () => { setLanguage(select.value); remember(current.code); onChange?.(current.code); });
}
