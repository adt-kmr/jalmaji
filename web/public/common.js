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
export const IC = {
  arrow: L('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>'),
  drop: L('<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>'),
  satellite: L('<path d="M13 7 9 3 5 7l4 4"/><path d="m17 11 4 4-4 4-4-4"/><path d="m8 12 4 4 6-6-4-4Z"/><path d="m16 8 3-3"/><path d="M9 21a6 6 0 0 0-6-6"/>'),
  cloud: L('<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M16 14v6M8 14v6M12 16v6"/>'),
  brain: L('<path d="M12 5a3 3 0 1 0-6 .1 4 4 0 0 0-2.5 5.8 4 4 0 0 0 .6 6.6A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 6 .1 4 4 0 0 1 2.5 5.8 4 4 0 0 1-.6 6.6A4 4 0 1 1 12 18Z"/><path d="M12 5v13"/>'),
  flask: L('<path d="M9 3h6"/><path d="M10 9V3h4v6l5 9a2 2 0 0 1-1.7 3H6.7A2 2 0 0 1 5 18z"/><path d="M7 15h10"/>'),
  bell: L('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>'),
  phone: L('<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>'),
  monitor: L('<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  shield: L('<path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>'),
  users: L('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>'),
  scale: L('<path d="m16 16 3-8 3 8c-.9.6-1.9 1-3 1s-2.1-.4-3-1Z"/><path d="m2 16 3-8 3 8c-.9.6-1.9 1-3 1s-2.1-.4-3-1Z"/><path d="M7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>'),
  wifi: L('<path d="M12 20h.01"/><path d="M2 8.8a15 15 0 0 1 20 0"/><path d="M5 12.9a10 10 0 0 1 14 0"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/>'),
  lock: L('<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  chart: L('<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>'),
  map: L('<path d="M14.1 6 9.9 4a2 2 0 0 0-1.8 0L3.6 6.3A1 1 0 0 0 3 7.2v12.2a1 1 0 0 0 1.4.9l3.7-1.9a2 2 0 0 1 1.8 0l4.2 2.1a2 2 0 0 0 1.8 0l4.5-2.2a1 1 0 0 0 .6-.9V5.2a1 1 0 0 0-1.4-.9l-3.7 1.9a2 2 0 0 1-1.8 0z"/><path d="M15 6v15M9 3v15"/>'),
  sms: L('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M8 12h.01M12 12h.01M16 12h.01"/>'),
  fire: L('<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3.3.6 1.4 1.5 2.8 2.5 2.8"/>'),
  check: L('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  x: L('<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>'),
  alert: L('<path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4M12 17h.01"/>'),
  nose: L('<path d="M12 3c-1 4-3 7-3 11a3 3 0 0 0 6 0"/><path d="M7 17c-1 0-2 .5-2 1.5S6 20 7 20M17 17c1 0 2 .5 2 1.5S18 20 17 20"/>'),
  palette: L('<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2a10 10 0 0 0 0 20c.9 0 1.7-.8 1.7-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1a1.6 1.6 0 0 1 1.6-1.7h2A5.6 5.6 0 0 0 22 11c0-5-4.5-9-10-9z"/>'),
  stethoscope: L('<path d="M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 6 6 6 6 0 0 0 6-6V4a2 2 0 0 0-2-2h-1a.2.2 0 1 0 .3.3"/><path d="M8 15v1a6 6 0 0 0 6 6 6 6 0 0 0 6-6v-4"/><circle cx="20" cy="10" r="2"/>'),
  wrench: L('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8z"/>'),
  sun: L('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: L('<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/>'),
  filter: L('<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>'),
  pot: L('<path d="M2 12h20M4 12v6a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-6"/><path d="M8 8c0-1.5 1-1.5 1-3M12 8c0-1.5 1-1.5 1-3M16 8c0-1.5 1-1.5 1-3"/>'),
  jar: L('<path d="M8 2h8M9 2v3l-3 4v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9l-3-4V2"/><path d="M6 13h12"/>'),
  tablet: L('<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M12 8v8"/>'),
  hands: L('<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.3l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>'),
  stone: L('<path d="M3 20h18M5 20l2-6 4-2 3 3 3-1 2 6"/>'),
};
export const icon = (k) => IC[k] || IC.drop;
export const LOGO = `<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2C16 2 5 14.5 5 21a11 11 0 0 0 22 0C27 14.5 16 2 16 2z" fill="var(--primary)"/><path d="M8.5 21.5c2.2-1.6 4.3-1.6 6.5 0s4.3 1.6 6.5 0" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="20.5" cy="14" r="2.6" fill="var(--sun)"/></svg>`;

export const levelName = (l) => ({ safe: t('Safe'), caution: t('Caution'), boil: t('Boil first'), unsafe: t('Unsafe'), unknown: t('Unknown') }[l] || l);
export const levelBadge = (l) => `<span class="lvl lvl-${esc(l)}">${esc(levelName(l))}</span>`;
export const sourceName = (s) => ({ river: t('River'), spring: t('Spring'), reservoir: t('Reservoir'), lake: t('Lake'), piped: t('Piped') }[s] || s);

export async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, headers: {} };
  if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let r; try { r = await fetch(path, opts); } catch { throw Object.assign(new Error(t('Cannot reach the server. Check the connection and retry.')), { offline: true }); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(t(d.error || 'Request failed')), { status: r.status });
  return d;
}

function drawToggles() {
  const lb = $('#lang-toggle'); if (lb) { lb.innerHTML = `<span${LANG === 'en' ? ' class="on"' : ''}>English</span> / <span${LANG === 'fr' ? ' class="on"' : ''}>Français</span>`; lb.setAttribute('aria-label', LANG === 'fr' ? 'Switch to English' : 'Passer en français'); }
