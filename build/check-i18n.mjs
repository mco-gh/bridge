// Checks the translations. This file is the same in every mco.dev app.
//
//   node build/check-i18n.mjs        exits with 1 if anything is wrong
//
// It looks for: text missing from a language, or left over in one; {placeholders}, tags or
// plurals that don't match the English; keys used in the code that don't exist, and the
// reverse; HTML text or labels that nobody marked for translation, or that differ from
// languages/en.js; spaces that French typography wants non-breaking; and language files
// missing from sw.js. It also lists text that's the same as the English, for a look by eye.
// Mark names that stay the same in every language with translate="no".
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8');
const { LANGUAGES } = await import(new URL('i18n.js', root));
const [en, ...others] = LANGUAGES;
const problems = [], problem = (where, what) => problems.push(`${where}: ${what}`);

// ---- Languages against English ----
const marks = (s) => [...s.matchAll(/\{\w+\}|<\/?[a-z0-9]+/g)].map((m) => m[0]).sort().join(' ');
for (const { code, strings } of others) {
  for (const [key, text] of Object.entries(en.strings)) {
    if (!strings[key]?.trim()) problem(code, `missing '${key}'`);
    else if (marks(strings[key]) !== marks(text)) problem(code, `'${key}' has [${marks(strings[key])}], English has [${marks(text)}]`);
  }
  for (const key of Object.keys(strings)) if (!(key in en.strings)) problem(code, `'${key}' isn't in English`);
}
for (const key of Object.keys(en.strings)) if (/\.one$/.test(key) && !(key.replace(/one$/, 'other') in en.strings)) problem('en', `'${key}' has no .other`);
for (const [key, text] of Object.entries(LANGUAGES.find((l) => l.code === 'fr')?.strings ?? {})) {
  if (/ [:;!?»]|« /.test(text) || /[\p{L}\d)][;!?»]|«\S/u.test(text.replace(/«[\u00a0\u202f]|&\w+;/g, ''))) problem('fr', `'${key}' needs a non-breaking space: ${text}`);
}

// ---- HTML ----
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, '');
const decode = (s) => s.replace(/&(amp|lt|gt|quot|nbsp|middot|copy);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', middot: '·', copy: '©' })[n]);
const tidy = (s) => decode(s).replace(/[ \n\t]+/g, ' ').trim();
const letters = /\p{L}{2}/u;
const used = new Set();
const same = (key, text, where) => {
  used.add(key);
  if (!(key in en.strings)) problem('index.html', `'${key}' isn't in languages/en.js`);
  else if (text !== null && tidy(text) && tidy(en.strings[key]) !== tidy(text)) problem('index.html', `${where} '${key}' says “${tidy(text)}”, languages/en.js says “${en.strings[key]}”`);
};
const title = html.match(/<title data-i18n="([^"]+)">([^<]*)/);
if (title) same(title[1], title[2], 'text of');
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|path|rect|circle)$/;
const body = html.slice(html.indexOf('<body')), stack = [];
let at = 0;
for (const tag of body.matchAll(/<(\/?)([a-z][a-z0-9-]*)((?:\s+[^\s=>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*\/?>/gi)) {
  const text = body.slice(at, tag.index), covered = stack.some((el) => el.covered);
  if (!covered && letters.test(tidy(text).replace(/&\w+;/g, ''))) problem('index.html', `“${tidy(text)}” isn't marked for translation`);
  at = tag.index + tag[0].length;
  const [, closing, name, source] = tag;
  if (closing) {
    while (stack.length) {
      const el = stack.pop();
      if (el.key) same(el.key, el.link ? body.slice(el.from, tag.index).replace(/<a\b[\s\S]*<\/a>/, '{link}') : body.slice(el.from, tag.index), 'text of');
      if (el.name === name) break;
    }
    continue;
  }
  const attributes = Object.fromEntries([...source.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g)].map((m) => [m[1], m[2] ?? m[3] ?? m[4] ?? '']));
  const fixed = attributes.translate === 'no' || stack.some((el) => el.fixed);
  for (const [short, attribute] of [['label', 'aria-label'], ['title', 'title'], ['placeholder', 'placeholder'], ['alt', 'alt']]) {
    const key = attributes[`data-i18n-${short}`], value = attributes[attribute];
    if (key) same(key, value ?? null, attribute);
    else if (value && letters.test(value) && !fixed) problem('index.html', `${attribute}="${value}" isn't marked for translation`);
  }
  if (VOID.test(name)) continue;
  const key = attributes['data-i18n'] ?? attributes['data-i18n-html'] ?? attributes['data-i18n-link'];
  stack.push({ name, key, link: 'data-i18n-link' in attributes, from: at, fixed, covered: fixed || !!key });
}

// ---- Keys used in the code ----
const scripts = [];
(function find(dir) {
  for (const entry of readdirSync(new URL(dir || '.', root), { withFileTypes: true })) {
    if (/^(\.|node_modules|vendor|build|test|languages|data)/.test(entry.name)) continue;
    if (entry.isDirectory()) find(`${dir}${entry.name}/`); else if (/\.m?js$/.test(entry.name)) scripts.push(dir + entry.name);
  }
})('');
const prefixes = [];
for (const file of scripts) {
  const code = read(file);
  // t('key'), tn('key'), and t(test ? 'key' : 'other.key')
  for (const [, n, args] of code.matchAll(/\bt(n?)\(([^()`]*(?:\([^()]*\)[^()`]*)*)/g)) {
    const first = args.split(/,\s*(?![^(]*\))/)[0];
    const keys = first.includes('?') ? first.slice(first.indexOf('?')) : first;
    for (const [, key] of keys.replace(/[=!]== '[^']*'/g, '').matchAll(/'([^']+)'/g)) for (const k of n ? [`${key}.one`, `${key}.other`] : [key]) {
      used.add(k);
      if (!(k in en.strings)) problem(file, `'${k}' isn't in languages/en.js`);
    }
  }
  for (const [, start] of code.matchAll(/\btn?\(`([^`$]*)\$\{/g)) prefixes.push(start);
}
for (const key of Object.keys(en.strings)) if (!used.has(key) && !prefixes.some((p) => p && key.startsWith(p))) problem('en', `'${key}' is never used`);

// ---- Offline ----
if (existsSync(new URL('sw.js', root))) {
  const sw = read('sw.js');
  for (const file of ['i18n.js', ...LANGUAGES.map((l) => `languages/${l.code}.js`)]) if (!sw.includes(file)) problem('sw.js', `${file} isn't in the list of files to save`);
}

for (const { code, strings } of others) {
  const echoes = Object.keys(strings).filter((k) => strings[k] === en.strings[k] && letters.test(strings[k]));
  console.log(`${code}: ${Object.keys(strings).length} texts. Same as English: ${echoes.map((k) => `${k} (${strings[k]})`).join(', ') || 'none'}`);
}
console.log(problems.length ? `\n${problems.length} problems:\n  ${problems.join('\n  ')}` : '\nNo problems.');
process.exitCode = problems.length ? 1 : 0;
