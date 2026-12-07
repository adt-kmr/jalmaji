// JalMaji web chat. It speaks to POST /api/assistant, the same brain as the Telegram bot (lib/assistant.js),
// so every feature added there shows up here and in Telegram at once.
import { $, api, esc, initPage, LANG, onLang, announce, t } from '/common.js';

initPage();
const log = $('#log'), input = $('#ch-in');
let user;
try { user = localStorage.getItem('jalmaji.chat') || ''; if (!user) { user = `w${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`; localStorage.setItem('jalmaji.chat', user); } }
catch { user = `w${Math.random().toString(36).slice(2, 14)}`; }

function bubble(cls, html) {
  const li = document.createElement('li'); li.className = `ch-msg ${cls}`; li.innerHTML = html;
  log.append(li); log.scrollTop = log.scrollHeight; return li;
}
function render(m) {
  let html = esc(m.text);
  if (m.points?.length) html += `<ul class="ch-pts">${m.points.map((p) => `<li><a href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=17/${p.lat}/${p.lon}" target="_blank" rel="noopener">${esc(p.title)}</a></li>`).join('')}</ul>`;
  const rows = [...(m.buttons || [])];
  if (m.location) rows.unshift([{ label: `📍 ${t('Send my location')}`, loc: true }]);
  if (rows.length) html += `<div class="ch-btns">${rows.map((r) => `<div>${r.map((b) => `<button type="button" ${b.loc ? 'data-loc="1"' : `data-action="${esc(b.action)}"`}>${esc(b.label)}</button>`).join('')}</div>`).join('')}</div>`;
  bubble('bot', html);
  announce(m.text.slice(0, 200));
}

async function send(body, echo) {
  if (echo) bubble('me', esc(echo));
  const wait = bubble('bot typing', esc(t('Checking the water…')));
  try {
    const r = await api('/api/assistant', { method: 'POST', body: { user, lang: LANG, ...body } });
    wait.remove(); for (const m of r.messages) render(m);
  } catch (e) { wait.remove(); bubble('bot', esc(e.message || t('Something went wrong. Try again.'))); }
}

function shareLocation() {
  if (!navigator.geolocation) { bubble('bot', esc(t('This browser cannot share a location. Type the name of your town instead.'))); return; }
  bubble('me', `📍 ${esc(t('My location'))}`);
  navigator.geolocation.getCurrentPosition(
    (p) => send({ location: { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5) } }),
    () => bubble('bot', esc(t('Location was not shared. Type the name of your town instead.'))),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 600000 });
}

log.addEventListener('click', (e) => {
  const b = e.target.closest('.ch-btns button'); if (!b) return;
  if (b.dataset.loc) return shareLocation();
  send({ action: b.dataset.action }, b.textContent);
});
$('#loc').onclick = shareLocation;
$('#form').onsubmit = (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return; input.value = ''; send({ text: v }, v); };

const TRY = () => [t('Is the water in Edéa safe?'), 'DLA-WOU', t('How do I make river water safe for a baby?'), t('Forecast for Garoua'), t('Water points near me')];
function drawTry() { $('#try').innerHTML = TRY().map((q) => `<li><button type="button">${esc(q)}</button></li>`).join(''); }
$('#try').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.textContent === t('Water points near me')) return send({ action: 'nearby' }, b.textContent); send({ text: b.textContent }, b.textContent); });
drawTry(); onLang(drawTry);

api('/api/assistant/features').then((f) => {
  if (f.telegram && f.telegram !== 'starting') { const a = $('#tg'); a.href = `https://t.me/${encodeURIComponent(f.telegram)}`; a.hidden = false; }
  $('#model').textContent = f.model ? t('Conversation: open-source model {m}, running on our own server. Water verdicts always come from the JalMaji engine, never from the model.', { m: f.model.model })
    : t('Conversation: rule-based reader. Water verdicts come from the JalMaji engine.');
}).catch(() => {});

send({ text: '/start' });
