import { $, $$, announce, api, day, esc, guideCard, guideL, icon, initPage, LANG, levelName, num, onLang, t } from '/common.js';

initPage();
const LEVEL_ICON = { safe: 'check', caution: 'alert', boil: 'fire', unsafe: 'x' };
const KINDS = () => [['smell', 'nose', t('Bad smell')], ['colour', 'palette', t('Strange colour')], ['illness', 'stethoscope', t('People are sick')],
  ['broken', 'wrench', t('Broken pump / tap')], ['dry', 'sun', t('Source is dry')], ['other', 'sms', t('Other')]];
let sites = [], site = null;

function drawTowns() {
  const cur = $('#town').value;
  $('#town').innerHTML = `<option value="">${t('Choose…')}</option>` + [...sites].sort((a, b) => a.city.localeCompare(b.city)).map((s) => `<option value="${esc(s.id)}"${s.id === cur ? ' selected' : ''}>${esc(s.city)} · ${esc(s.name)}</option>`).join('');
  $('#kinds').innerHTML = KINDS().map(([k, ic, l]) => `<label><input type="radio" name="kind" value="${k}">${icon(ic)}<span>${esc(l)}</span></label>`).join('');
}
function drawStatus() {
  const box = $('#status');
  if (!site) { box.innerHTML = ''; $('#report').hidden = true; return; }
  // the public sees what to do: chemical water is "do not drink" even when the score band says boil
  const sc = site.score, g = site.guide, lvl = g?.kind === 'chemical' ? 'unsafe' : sc.level, advice = g ? guideL(g.headline) : sc.advice[LANG];
  box.innerHTML = `<div class="card"><p class="eyebrow">${esc(site.id)} · ${esc(site.city)}</p><h2 style="margin-top:0">${esc(site.name)}</h2>
    <div class="status-big st-${lvl}"><span class="em">${icon(LEVEL_ICON[lvl])}</span><div><h2>${esc(g ? guideL(g.word) : levelName(lvl))}</h2><p>${esc(advice)}</p></div></div>
    ${g?.why ? `<p>${esc(guideL(g.why))}</p>` : sc.drivers.length ? `<p><b>${t('Why')}:</b> ${esc(sc.drivers.map((d) => d[LANG]).join(', '))}.</p>` : ''}
    ${guideCard(g, { head: false })}
    <p class="hint">${t('Updated {d}. Safety score {s}/100.', { d: day(site.latest.date), s: num(sc.score) })} ${t('Decision support only — confirm with a laboratory test where possible.')}</p>
    <button class="btn" id="share">${t('Share this status')}</button></div>`;
  $('#share').onclick = async () => {
    const text = `JalMaji ${site.id} ${site.city}: ${g ? guideL(g.sms) : `${levelName(lvl)}. ${advice}`}`;
    try { if (navigator.share) await navigator.share({ text, url: location.href }); else { await navigator.clipboard.writeText(text); announce(t('Copied.')); } } catch { /* cancelled */ }
  };
  $('#report').hidden = false;
}
async function show(id) {
  $('#err').textContent = '';
  const s = sites.find((x) => x.id === id.toUpperCase());
  if (!s) { $('#err').textContent = t('No water point with this code. Check the letters, e.g. DLA-WOU.'); return; }
  try { site = await api(`/api/sites/${s.id}`); } catch (e) { $('#err').textContent = e.message; return; }
  history.replaceState(null, '', `?p=${s.id}`);
  drawStatus(); $('#status').scrollIntoView({ behavior: 'smooth' }); announce(site.guide ? guideL(site.guide.headline) : levelName(site.score.level));
}
$('#cf').onsubmit = (e) => { e.preventDefault(); const c = $('#code').value.trim() || $('#town').value; if (c) show(c); else $('#err').textContent = t('Type a code or choose a town.'); };
$('#town').onchange = () => { if ($('#town').value) { $('#code').value = ''; show($('#town').value); } };
$('#code').oninput = () => { let v = $('#code').value.toUpperCase().replace(/[^A-Z-]/g, ''); if (v.length === 3 && !v.includes('-') && $('#code').dataset.prev?.length === 2) v += '-'; $('#code').value = v; $('#code').dataset.prev = v; };
$('#rf').onsubmit = async (e) => {
  e.preventDefault(); const kind = $$('input[name=kind]').find((r) => r.checked)?.value, msg = $('#rmsg');
  if (!kind) { msg.className = 'err'; msg.textContent = t('Choose what you noticed'); return; }
  try { await api('/api/community-reports', { method: 'POST', body: { site_id: site.id, kind, note: $('#rnote').value.trim() } }); msg.className = 'notice ok'; msg.textContent = t('Thank you. Your report was sent.'); $('#rf').reset(); }
  catch (err) { msg.className = 'err'; msg.textContent = err.message; }
};
onLang(() => { drawTowns(); drawStatus(); });
(async () => {
  try { sites = await api('/api/sites'); } catch (e) { $('#err').textContent = e.message; }
  drawTowns();
  const p = new URLSearchParams(location.search).get('p'); if (p) { $('#code').value = p.toUpperCase(); show(p); }
})();
