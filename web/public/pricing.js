// Plans come from the server (the list it enforces), so this page cannot promise something else.
import { $, api, esc, initPage, num, onLang, t } from '/common.js';
import { FR } from '/i18n-fr.js';
import { FR_CONSOLE } from '/i18n-console-fr.js';
Object.assign(FR, FR_CONSOLE);
initPage();
let plans = null;
export const planLines = (l) => [t('{n} water points', { n: num(l.sites) }), t('{n} team members', { n: num(l.members) }), t('New assessment every {n} h', { n: l.assess_hours }), l.reports ? t('Compliance reports (WHO, BIS IS 10500)') : null,
  l.webhooks ? t('Webhooks') : null, l.sms ? t('{n} SMS alerts a month, where SMS is available', { n: num(l.sms) }) : t('E-mail alerts'), t('{n} API calls a month', { n: num(l.api_calls) })].filter(Boolean);
function draw() {
  if (!plans) return;
  const cur = $('#cur').value;
  $('#plans').innerHTML = plans.map((p) => { const v = p[cur]; return `<section class="card"><h2>${esc(t(p.name))}</h2><p class="c-price">${v == null ? t('By quote') : v === 0 ? t('Free') : `${cur === 'inr' ? '₹' : '$'}${num(v)}`}</p>${v ? `<p class="hint">${t('per month')}</p>` : ''}
    <ul>${planLines(p.limits).map((x) => `<li>${x}</li>`).join('')}</ul>${v == null ? `<p class="hint">${t('Sign up free, then ask your administrator to contact us for an invoice plan.')}</p>` : ''}<a class="btn ${p.id === 'team' ? 'primary' : ''}" href="/app#signup">${t('Start')}</a></section>`; }).join('');
}
$('#cur').value = /^(en|hi|ta|te|bn|mr|gu|kn|ml|pa)-IN$/i.test(navigator.language || '') ? 'inr' : 'usd';
$('#cur').onchange = draw; onLang(draw);
(async () => { try { plans = (await api('/api/v1/plans')).data.plans; draw(); } catch (e) { $('#plans').innerHTML = `<p class="notice" role="alert">${esc(e.message)}</p>`; } })();
