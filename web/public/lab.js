// Safe Water Lab: a two-minute game for schools and community meetings. Round 1: put household water
// treatment in the right order (the jar clears as you go). Round 2: three true/false questions.
import { $, $$, announce, esc, icon, initPage, onLang, t } from '/common.js';

initPage();
const STEPS = () => [
  { id: 'settle', ic: 'jar', name: t('Let it settle'), tip: t('Leave cloudy water to stand so mud sinks to the bottom.') },
  { id: 'filter', ic: 'filter', name: t('Filter through cloth'), tip: t('Pour the top water through a clean folded cloth.') },
  { id: 'treat', ic: 'pot', name: t('Boil or chlorinate'), tip: t('Boil 1 minute, or add chlorine and wait 30 minutes.') },
  { id: 'store', ic: 'shield', name: t('Store covered'), tip: t('Keep it in a clean, covered container; pour, never dip.') },
];
const QUIZ = () => [
  { q: t('Clear water is always safe to drink.'), a: false, why: t('Bacteria are invisible. Clear water can still carry cholera.') },
  { q: t('Chlorine needs about 30 minutes to work.'), a: true, why: t('Wait before drinking; cloudy water needs filtering first.') },
  { q: t('Dipping a cup into the storage bucket is fine if the cup looks clean.'), a: false, why: t('Hands and cups carry germs. Use a tap or a long ladle.') },
];
let order = [], round = 1, qi = 0, score = 0, mistakes = 0, fb = '', fbGood = true;
const shuffled = ['treat', 'store', 'settle', 'filter']; // a fixed, non-obvious order

const jar = (n) => {
  const murk = [0.75, 0.5, 0.25, 0.08, 0.02][n];
  return `<svg class="lab-jar" viewBox="0 0 120 150" aria-hidden="true"><path d="M30 10h60M35 10v14L20 44v86a10 10 0 0 0 10 10h60a10 10 0 0 0 10-10V44L85 24V10" fill="none" stroke="var(--ink2)" stroke-width="3"/>
    <path d="M22 60h76v70a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8z" fill="var(--primary)" opacity=".35"/><path d="M22 60h76v70a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8z" fill="#8a5a2b" opacity="${murk}"/>
    ${n >= 4 ? '<path d="M22 44 L98 44" stroke="var(--ink2)" stroke-width="4"/>' : ''}</svg>`;
};
function draw() {
  const box = $('#lab'), steps = STEPS();
  const prog = `<ol class="lab-prog" aria-hidden="true">${[1, 2, 3].map((r) => `<li class="${r < round ? 'done' : r === round ? 'now' : ''}"></li>`).join('')}</ol>`;
  if (round === 1) {
    box.innerHTML = `${prog}<p class="eyebrow">${t('Round 1 of 2')}</p><h1 style="margin-top:0">${t('Make this water safe')}</h1>
      <p>${t('Tap the four steps in the right order.')}</p>${jar(order.length)}
      <div class="lab-cards">${shuffled.map((id) => { const s = steps.find((x) => x.id === id); return `<button class="lab-card" data-id="${id}"${order.includes(id) ? ' disabled' : ''}><span class="lab-ico">${icon(s.ic)}</span><span><b>${esc(s.name)}</b><small>${esc(s.tip)}</small></span></button>`; }).join('')}</div>
      <p class="lab-fb ${fbGood ? 'good' : 'bad'}" role="status">${esc(fb)}</p>
      ${order.length ? `<ol class="lab-seq">${order.map((id) => `<li>${esc(steps.find((x) => x.id === id).name)}</li>`).join('')}</ol>` : ''}`;
    $$('.lab-card', box).forEach((b) => (b.onclick = () => pick(b)));
  } else if (round === 2) {
    const q = QUIZ()[qi];
    box.innerHTML = `${prog}<p class="eyebrow">${t('Round 2 of 2')} · ${qi + 1}/3</p><h1 style="margin-top:0">${t('True or false?')}</h1><p style="font-size:1.15rem">${esc(q.q)}</p>
      <div class="row"><button class="btn primary" data-a="1">${t('True')}</button><button class="btn" data-a="0">${t('False')}</button></div>
      <p class="lab-fb ${fbGood ? 'good' : 'bad'}" role="status">${esc(fb)}</p>`;
    $$('[data-a]', box).forEach((b) => (b.onclick = () => answer(b.dataset.a === '1')));
  } else {
    const stars = Math.max(1, 3 - Math.floor(mistakes / 2));
    box.innerHTML = `${prog}<p class="eyebrow">${t('Well done')}</p><h1 style="margin-top:0">${t('You made the water safe!')}</h1>${jar(4)}
      <p class="stars" aria-label="${stars} / 3">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</p><p>${t('{s} of 3 questions right, {m} mistake(s) in total.', { s: score, m: mistakes })}</p>
      <div class="row"><button class="btn primary" id="again">${t('Play again')}</button><a class="btn" href="/alerts">${t('Check my water point')}</a></div>`;
    $('#again').onclick = () => { order = []; round = 1; qi = 0; score = 0; mistakes = 0; fb = ''; draw(); };
  }
}
function pick(b) {
  const want = STEPS()[order.length].id;
  if (b.dataset.id === want) { order.push(want); fb = t('Correct!'); fbGood = true; if (order.length === 4) { round = 2; fb = ''; } }
  else { mistakes++; fbGood = false; fb = t('Not yet: think about what must happen first.'); b.classList.add('shake'); setTimeout(() => b.classList.remove('shake'), 400); }
  announce(fb); draw();
}
function answer(a) {
  const q = QUIZ()[qi];
  if (a === q.a) { score++; fbGood = true; fb = `${t('Correct!')} ${q.why}`; } else { mistakes++; fbGood = false; fb = `${t('Not quite.')} ${q.why}`; }
  announce(fb);
  qi++; if (qi === 3) { round = 3; }
  draw();
}
onLang(draw);
draw();
