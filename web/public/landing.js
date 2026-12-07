import { $, $$, LANG, api, esc, icon, initPage, levelBadge, levelName, num, onLang, t } from '/common.js';
import { animate, stagger } from '/vendor/anime.js';
import { scene } from '/scenes.js';

initPage();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const drawIcons = () => $$('[data-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
$('#seal-drop').dataset.icon = 'drop';
drawIcons();

// ---------- header: transparent over the river, solid once you scroll ----------
const top = $('header.top');
const onScroll = () => top.classList.toggle('solid', scrollY > innerHeight * 0.55);
addEventListener('scroll', onScroll, { passive: true }); onScroll();

// ---------- hero: the living river (three.js, loaded after first paint) ----------
let river = null;
const isDark = () => document.documentElement.dataset.theme === 'dark';
requestAnimationFrame(async () => {
  try {
    const { mountRiver } = await import('/hero3d.js');
    river = mountRiver($('.hx-canvas'), { dark: isDark() });
  } catch (e) { console.warn('river fallback', e); }
  if (!river) $('.hx-canvas').hidden = true;     // CSS gradient fallback stays visible
});

// headline: letters rise out of the water, one after another
function splitTitle(play) {
  $$('[data-split]').forEach((el) => {
    const words = el.textContent.trim().split(/\s+/);
    el.innerHTML = words.map((w) => `<span class="w">${[...w].map((c) => `<span class="ch">${esc(c)}</span>`).join('')}</span>`).join(' ');
    el.setAttribute('aria-label', words.join(' '));
  });
  if (!play || calm) return;
  animate('.hx-title .ch', { translateY: ['110%', '0%'], rotate: [12, 0], opacity: [0, 1], duration: 900, delay: stagger(28, { start: 150 }), ease: 'outExpo' });
}
splitTitle(true);
if (!calm) {
  animate(['.hx-pill', '.hx-lead', '.hx-three', '.hx .l-cta', '.hx .seal-line'], { translateY: [24, 0], opacity: [0, 1], duration: 900, delay: stagger(110, { start: 700 }), ease: 'outQuart' });
  animate('.hx-live', { translateX: [40, 0], opacity: [0, 1], duration: 1100, delay: 1000, ease: 'outExpo' });
  animate('.hx .sticker', { scale: [0, 1], opacity: [0, 1], duration: 800, delay: stagger(140, { start: 1500 }), ease: 'outBack(2)' });
}

// magnetic buttons: drift toward the cursor a little
$$('.mag').forEach((b) => {
  b.addEventListener('pointermove', (e) => {
    if (calm || e.pointerType !== 'mouse') return;
    const r = b.getBoundingClientRect();
    b.style.transform = `translate(${((e.clientX - r.left) / r.width - 0.5) * 10}px, ${((e.clientY - r.top) / r.height - 0.5) * 8}px)`;
  });
  b.addEventListener('pointerleave', () => { b.style.transform = ''; });
});

// ---------- live ticker in the hero ----------
let sites = [], summary = null, tickIdx = 0, tickTimer = 0;
const ring = (s, l) => {
  const c = { safe: '#3ddc97', caution: '#f2c14e', boil: '#ffa04d', unsafe: '#ff6b6b' }[l] || '#ccc', len = 2 * Math.PI * 16;
  return `<span class="ring-s"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="4"/><circle cx="20" cy="20" r="16" fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(len * s / 100).toFixed(1)} ${len.toFixed(1)}"/></svg><b>${Math.round(s)}</b></span>`;
};
function drawTicker(animateIn) {
  const ul = $('#hx-ticker'); if (!ul || !sites.length) return;
  const pick = Array.from({ length: 4 }, (_, i) => sites[(tickIdx + i) % sites.length]);
  ul.innerHTML = pick.map((s) => `<li>${ring(s.score, s.level)}<span class="nm">${esc(s.city)}<small>${esc(s.name)}</small></span>${levelBadge(s.level)}</li>`).join('');
  if (animateIn && !calm) animate('#hx-ticker li', { translateY: [14, 0], opacity: [0, 1], duration: 600, delay: stagger(70), ease: 'outQuart' });
}
function startTicker() {
  clearInterval(tickTimer); drawTicker(true);
  if (!calm) tickTimer = setInterval(() => { tickIdx = (tickIdx + 1) % sites.length; drawTicker(true); }, 3600);
}

// ---------- the 3-tap phone demo, played with real pilot data ----------
const DEMO = ['YAO-MEF', 'LIM-CHP', 'MAR-TSA'];
const details = new Map();
const ph = { stage: $('.phone-stage'), home: $('.ph-home'), app: $('.ph-app'), input: $('.ph-input'), typed: $('.ph-typed'), btn: $('.ph-btn'),
  scan: $$('.ph-scan li'), result: $('.ph-result'), finger: $('.ph-finger'), steps: $$('#taps-steps li'), cap: $('#taps-cap') };
let demoOn = false, demoRun = 0;
