// Minimal translation helper with live language switching.
import ja from './locales/ja.js';
import en from './locales/en.js';

const dicts = { ja, en };
let lang = 'ja';
const listeners = new Set();

export function setLang(l) {
  lang = dicts[l] ? l : 'ja';
  document.documentElement.lang = lang;
  for (const f of listeners) f(lang);
}
export function getLang() {
  return lang;
}
export function onLangChange(f) {
  listeners.add(f);
}

export function t(key, params = {}) {
  let s = dicts[lang][key] ?? dicts.ja[key] ?? key;
  for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

// Applies translations to elements marked with data-i18n / data-i18n-aria / data-i18n-title.
export function translateDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
}
