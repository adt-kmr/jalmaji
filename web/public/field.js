// Field Kit: the verdict is computed on the phone (same rules as the server), so a tester gets an answer
// with no signal. Readings are queued in localStorage and sent when the network comes back.
import { $, announce, api, day, esc, icon, initPage, levelName, num, onLang, t } from '/common.js';
import { PARAMS, verdict } from '/lib/assess.js';

initPage();
navigator.serviceWorker?.register('/sw.js').catch(() => { /* works online without it */ });
const QKEY = 'aquora.queue';
const getQ = () => { try { return JSON.parse(localStorage.getItem(QKEY)) || []; } catch { return []; } };
const setQ = (q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* private mode */ } };
let sites = [], last = null;

const ADVICE = {
  safe: 'Looks safe. Keep the water covered and use clean containers.',
  caution: 'Use with care: treat before drinking (chlorine tablet or filter) and repeat the test, including bacteria.',
  boil: 'Faecal bacteria or poor quality: tell households to boil or chlorinate, and tell your supervisor today.',
  unsafe: 'Do not drink: warn the community, mark the point and inform the health district today.',
  unknown: 'Not enough readings for a verdict.',
};
const LEVEL_ICON = { safe: 'check', caution: 'alert', boil: 'fire', unsafe: 'x', unknown: 'drop' };

function drawSites() {
  const prev = $('#site').value || new URLSearchParams(location.search).get('site') || '';
  $('#site').innerHTML = `<option value="">${t('Choose…')}</option>` + sites.map((s) => `<option value="${esc(s.id)}"${s.id === prev ? ' selected' : ''}>${esc(s.city)} · ${esc(s.name)} (${esc(s.id)})</option>`).join('');
}
function drawResult() {
  const box = $('#result');
  if (!last) { box.innerHTML = ''; return; }
  const { level, wqi } = last.verdict;
  const subs = Object.entries(wqi.sub_indices).sort((a, b) => a[1] - b[1]);
  box.innerHTML = `<div class="card"><div class="status-big st-${level}"><span class="em">${icon(LEVEL_ICON[level])}</span><div><h2>${esc(levelName(level))}</h2><p>${esc(t(ADVICE[level]))}</p></div></div>
    <p>${t('Water Quality Index')}: <b>${wqi.score == null ? '–' : num(wqi.score, 0)}</b> / 100 ${wqi.limiting ? `· ${t('weakest')}: <b>${esc(wqi.limiting)}</b>` : ''}</p>
    <ul class="drivers">${subs.map(([k, v]) => `<li><span>${esc(k)}</span><b>${num(v, 0)}</b><span class="bar"><i style="width:${v}%;background:${v >= 80 ? 'var(--ok)' : v >= 40 ? 'var(--sun)' : 'var(--bad)'}"></i></span></li>`).join('')}</ul>
    <p class="hint">${last.synced ? t('Saved to the server.') : t('Saved on this phone; it will be sent automatically when you are online.')}</p></div>`;
}
function drawQueue() {
  const q = getQ();
  $('#queue').innerHTML = q.length ? `<p>${t('{n} test(s) saved on this phone.', { n: q.length })}</p><ul>${q.map((r) => `<li>${esc(r.site_id)} · ${day(r.at)}</li>`).join('')}</ul><button class="btn sm" id="sync">${t('Send now')}</button>`
    : `<p class="empty">${t('Nothing waiting. All tests are sent.')}</p>`;
  const b = $('#sync'); if (b) b.onclick = sync;
}
async function sync() {
  const q = getQ(); if (!q.length) return;
  const left = [];
  for (const r of q) {
    try { await api('/api/field-readings', { method: 'POST', body: r.payload }); } catch (e) { if (e.offline || e.status >= 500 || e.status === 429) left.push(r); }
  }
  setQ(left); drawQueue();
  if (left.length < q.length) announce(t('{n} test(s) sent.', { n: q.length - left.length }));
  if (last && !left.length) { last.synced = true; drawResult(); }
}
function netNotice() { const n = $('#net'); n.hidden = navigator.onLine; n.textContent = t('You are offline. Tests are saved on this phone and sent later.'); }

$('#ff').onsubmit = async (e) => {
  e.preventDefault(); $('#err').textContent = '';
  const site = $('#site').value; if (!site) { $('#err').textContent = t('Choose a water point.'); $('#site').focus(); return; }
  const readings = {};
  for (const k of Object.keys(PARAMS)) { const el = document.getElementById(k); if (el && el.value !== '') { const v = +el.value; if (!Number.isFinite(v) || v < PARAMS[k].min || v > PARAMS[k].max) { $('#err').textContent = t('Check the value for {p}.', { p: k }); el.focus(); return; } readings[k] = v; } }
  if (!Object.keys(readings).length) { $('#err').textContent = t('Enter at least one measurement'); return; }
  const payload = { client_id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, site_id: site, readings, note: $('#note').value.trim() || undefined };
  if ($('#gps').checked && navigator.geolocation) {
    await new Promise((res) => navigator.geolocation.getCurrentPosition((p) => { payload.lat = p.coords.latitude; payload.lon = p.coords.longitude; res(); }, res, { timeout: 8000 }));
  }
  last = { verdict: verdict(readings), synced: false };
  drawResult(); announce(levelName(last.verdict.level));
  try { await api('/api/field-readings', { method: 'POST', body: payload }); last.synced = true; drawResult(); }
  catch (err) {
    if (err.offline || err.status >= 500) { setQ([...getQ(), { payload, site_id: site, at: new Date().toISOString() }]); drawQueue(); }
    else $('#err').textContent = err.message;
  }
  $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
};

window.addEventListener('online', () => { netNotice(); sync(); });
window.addEventListener('offline', netNotice);
onLang(() => { drawSites(); drawResult(); drawQueue(); netNotice(); });
(async () => {
  try { sites = await api('/api/sites'); try { localStorage.setItem('aquora.sites', JSON.stringify(sites)); } catch { /* */ } }
  catch { try { sites = JSON.parse(localStorage.getItem('aquora.sites')) || []; } catch { sites = []; } }
  drawSites(); drawQueue(); netNotice(); sync();
})();
