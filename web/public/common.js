// Shared helpers for every page: language (English / Français — Cameroon's two official languages),
// theme, icons, API calls, and the small design-system interactions (tilt cards, peelable stickers, reveal).
import { FR } from '/i18n-fr.js';

export let LANG = document.documentElement.lang === 'fr' ? 'fr' : 'en';
const listeners = new Set();
window.__i18nMissing = new Set();
const fill = (s, v) => (v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)) : s);

/** Translate an English interface string ({name} placeholders filled from vars, already escaped). */
export function t(en, vars) {
  if (LANG === 'fr') { const fr = FR[en]; if (fr != null) return fill(fr, vars); window.__i18nMissing.add(en); }
  return fill(en, vars);
}
export const onLang = (f) => listeners.add(f);
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = (n, d = 0) => (n == null || Number.isNaN(+n) ? '–' : (+n).toLocaleString(LANG === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }));
export const day = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(LANG === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
export function announce(msg) { const l = $('#live'); if (!l) return; l.textContent = ''; setTimeout(() => { l.textContent = msg; }, 50); }

export function applyStatic(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((e) => { e.textContent = t(e.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((e) => { e.innerHTML = t(e.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-attr]').forEach((e) => { for (const p of e.dataset.i18nAttr.split(';')) { const [a, k] = p.split(':'); if (a && k) e.setAttribute(a.trim(), t(k.trim())); } });
  const ti = document.querySelector('title[data-i18n-title]'); if (ti) document.title = t(ti.dataset.i18nTitle);
}
function setLang(l) {
  LANG = l === 'fr' ? 'fr' : 'en';
  try { localStorage.setItem('jalmaji.lang', LANG); } catch { /* private mode */ }
  document.documentElement.lang = LANG;
  applyStatic(); drawToggles();
  for (const f of listeners) f();
}

const L = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
// Lucide icons (ISC licence), drawn inline.
