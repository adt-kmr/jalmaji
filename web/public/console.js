// Customer console on /api/v1. The server checks every permission again; hiding a button here is only courtesy.
import { $, $$, announce, day, esc, guideL, initPage, levelBadge, levelName, num, onLang, sourceName, t } from '/common.js';
import { FR } from '/i18n-fr.js';
import { FR_CONSOLE } from '/i18n-console-fr.js';
import { PARAMS } from '/lib/assess.js';
Object.assign(FR, FR_CONSOLE);

const ROLE = { viewer: 0, tester: 1, analyst: 2, admin: 3, owner: 4 };
const PNAME = { ecoli_cfu_100ml: 'E. coli', ph: 'pH', turbidity_ntu: 'Turbidity', free_chlorine_mg_l: 'Free chlorine', nitrate_mg_l: 'Nitrate', fluoride_mg_l: 'Fluoride', arsenic_mg_l: 'Arsenic', lead_mg_l: 'Lead', iron_mg_l: 'Iron', manganese_mg_l: 'Manganese', tds_mg_l: 'Dissolved solids (TDS)', hardness_mg_l: 'Hardness', chloride_mg_l: 'Chloride', conductivity_us_cm: 'Conductivity', dissolved_oxygen_mg_l: 'Dissolved oxygen', water_temp_c: 'Water temperature', alkalinity_mg_l: 'Alkalinity', phosphorus_ug_l: 'Phosphorus' };
const FIRST = ['ecoli_cfu_100ml', 'ph', 'turbidity_ntu', 'free_chlorine_mg_l', 'nitrate_mg_l', 'fluoride_mg_l', 'arsenic_mg_l', 'lead_mg_l'];
const SOURCES = ['well', 'borehole', 'tap', 'piped', 'spring', 'river', 'lake', 'reservoir', 'stream', 'canal', 'tank'];
const COUNTRIES = 'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW'.split(' ');
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } }, del(k) { try { localStorage.removeItem(k); } catch { /* */ } } };
const app = $('#app');
let me = null, org = null, sites = [], seq = 0, offline = false;

async function call(method, path, body) {
  const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(org ? { 'x-org-id': org.id } : {}) };
  let r; try { r = await fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw Object.assign(new Error(t('Cannot reach the server. Check the connection and retry.')), { offline: true }); }
  const j = await r.json().catch(() => null);
  if (r.ok && j) return j.data;
  const e = j?.error || {};
  const field = e.details?.[0] ? ` (${e.details[0].field}: ${e.details[0].message})` : '';
  if (r.status === 401 && e.code === 'UNAUTHENTICATED' && me && !path.startsWith('/auth/')) { me = org = null; location.hash = '#login'; announce(t('Your session has ended. Sign in again.')); }
  throw Object.assign(new Error((e.message ? t(e.message) : t('The server had a problem. Try again.')) + field), { status: r.status, code: e.code });
}
const get = (p) => call('GET', p), post = (p, b = {}) => call('POST', p, b), can = (r) => org && ROLE[org.role] >= ROLE[r];
const hash = () => { const h = location.hash.slice(1), i = h.indexOf('='); return i < 0 ? [h, null] : [h.slice(0, i), decodeURIComponent(h.slice(i + 1))]; };
const go = (h) => { if (location.hash === `#${h}`) route(); else location.hash = h; };
const time = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : `${day(iso)} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };
const options = (list, sel) => list.map(([v, l]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');
const field = (name, label, attrs = '', type = 'text') => `<label>${t(label)}<input name="${name}" type="${type}" ${attrs}></label>`;
const empty = (msg, more = '') => `<div class="card"><p class="empty">${t(msg)}</p>${more}</div>`;
const fault = (e) => `<div class="notice" role="alert"><p>${esc(e.message)}</p><button class="btn sm" data-retry>${t('Try again')}</button></div>`;

/** One submit at a time; the button shows it is working; errors appear next to the form. */
function onSubmit(form, fn) {
  if (!form) return;
  form.insertAdjacentHTML('beforeend', '<p class="err" role="alert"></p>');
  form.onsubmit = async (ev) => {
    ev.preventDefault(); const b = $('button:not([type=button])', form), err = $('.err', form);
    if (b.disabled) return; if (!form.reportValidity()) return;
    err.textContent = ''; b.disabled = true; form.setAttribute('aria-busy', 'true');
    try { await fn(Object.fromEntries(new FormData(form)), form); } catch (e) { err.textContent = e.message; } finally { b.disabled = false; form.removeAttribute('aria-busy'); }
  };
}
const act = (sel, fn, root = app) => $$(sel, root).forEach((b) => { b.onclick = async () => { b.disabled = true; try { await fn(b.dataset, b); } catch (e) { announce(e.message); b.insertAdjacentHTML('afterend', `<span class="err" role="alert"> ${esc(e.message)}</span>`); } finally { b.disabled = false; } }; });

// ------------------------------------------------------------------ signed out
function authPage(title, body, links = '') { app.innerHTML = `<section class="card c-auth"><h1>${t(title)}</h1>${body}<div class="c-links">${links}</div></section>`; $('input', app)?.focus(); }
const LINK = { login: () => `<a href="#login">${t('Sign in')}</a>`, signup: () => `<a href="#signup">${t('Create an account')}</a>`, forgot: () => `<a href="#forgot">${t('Forgot your password?')}</a>` };
const sent = (msg) => authPage('Check your e-mail', `<p>${t(msg)}</p>`, LINK.login());
const PW = 'required minlength="12" maxlength="200" autocomplete="new-password"';
const AUTH = {
  login() {
    authPage('Sign in', `<form>${field('email', 'E-mail', 'required autocomplete="username"', 'email')}${field('password', 'Password', 'required autocomplete="current-password"', 'password')}<div id="mfa" hidden>${field('code', 'Code from your authenticator app, or a recovery code', 'autocomplete="one-time-code" maxlength="20"')}</div><button class="btn primary">${t('Sign in')}</button></form>`, LINK.signup() + LINK.forgot());
    onSubmit($('form', app), async (d) => { try { await post('/auth/login', { email: d.email, password: d.password, ...(d.code ? { code: d.code } : {}) }); } catch (e) { if (e.code === 'MFA_REQUIRED') { $('#mfa').hidden = false; $('#mfa input').focus(); } throw e; } await load(); go('home'); });
  },
  signup() {
    const names = new Intl.DisplayNames([document.documentElement.lang], { type: 'region' });
    authPage('Create an account', `<form>${field('name', 'Your name', 'required maxlength="120" autocomplete="name"')}${field('org_name', 'Organisation', 'required minlength="2" maxlength="120" autocomplete="organization"')}<label>${t('Country')}<select name="country" required autocomplete="country"><option value="">${t('Choose…')}</option>${options(COUNTRIES.map((c) => [c, names.of(c)]).sort((a, b) => a[1].localeCompare(b[1])))}</select></label>${field('email', 'Work e-mail', 'required autocomplete="email"', 'email')}${field('password', 'Password (12 characters or more)', PW, 'password')}<label class="row" style="display:flex;font-weight:500"><input type="checkbox" required style="width:auto;min-height:0"> <span>${t('I accept the')} <a href="/terms" target="_blank">${t('terms')}</a> ${t('and the')} <a href="/privacy" target="_blank">${t('privacy notice')}</a></span></label><button class="btn primary">${t('Create an account')}</button></form>`, LINK.login());
    onSubmit($('form', app), async (d) => { await post('/auth/signup', { ...d, lang: document.documentElement.lang, accept_terms: true }); sent('Open the link we have sent you to confirm your address, then sign in.'); });
  },
  forgot() { authPage('Forgot your password?', `<form>${field('email', 'E-mail', 'required autocomplete="username"', 'email')}<button class="btn primary">${t('Send me a link')}</button></form>`, LINK.login()); onSubmit($('form', app), async (d) => { await post('/auth/forgot', d); sent('If this address has an account, a link to choose a new password is on its way.'); }); },
  reset(token) { authPage('Choose a new password', `<form>${field('password', 'Password (12 characters or more)', PW, 'password')}<button class="btn primary">${t('Save')}</button></form>`, LINK.forgot()); onSubmit($('form', app), async (d) => { await post('/auth/reset', { token, password: d.password }); authPage('Password changed', `<p>${t('You can sign in with the new password.')}</p>`, LINK.login()); }); },
  verify(token) { authPage('Confirm your address', `<form><p>${t('One click and your account is ready.')}</p><button class="btn primary">${t('Confirm')}</button></form>`, LINK.login()); onSubmit($('form', app), async () => { await post('/auth/verify', { token }); authPage('Your account is ready', '', LINK.login()); }); },
  invite(token) { authPage('Join your team', `<p class="hint">${t('New to Aquora? Choose a password. If you already have an account, enter its password.')}</p><form>${field('name', 'Your name', 'maxlength="120" autocomplete="name"')}${field('password', 'Password (12 characters or more)', PW, 'password')}<button class="btn primary">${t('Join')}</button></form>`, LINK.login());
    onSubmit($('form', app), async (d) => { await post('/auth/invite/accept', { token, password: d.password, ...(d.name ? { name: d.name } : {}), lang: document.documentElement.lang }); authPage('You are in the team', '', LINK.login()); }); },
};

// ------------------------------------------------------------------ tests entered without a network
const QKEY = () => `aquora.org-queue.${me.user.id}.${org.id}`, queue = () => store.get(QKEY()) || [];
async function flushQueue() {
  if (!me || !org) return; const left = [], refused = []; let sentN = 0;
  for (const p of queue()) { if (p.refused) { left.push(p); continue; } try { await post('/readings', p); sentN++; } catch (e) { if (e.offline || e.status >= 500 || e.status === 429 || e.status === 401) left.push(p); else { left.push({ ...p, refused: e.message }); refused.push(e.message); } } if (!me) return; }
  store.set(QKEY(), left); if (sentN) announce(t('{n} test(s) sent.', { n: sentN })); if (refused.length) announce(refused[0]);
  return sentN;
}

// ------------------------------------------------------------------ signed in
const TABS = [['home', 'Overview', 'viewer'], ['sites', 'Water points', 'viewer'], ['tests', 'Tests', 'viewer'], ['alerts', 'Alerts', 'viewer'], ['reports', 'Reports', 'viewer'], ['team', 'Team', 'viewer'], ['settings', 'Settings', 'admin'], ['billing', 'Plan', 'viewer'], ['account', 'My account', 'viewer']];
function shell(tab, html) {
  app.innerHTML = `<nav class="c-tabs" aria-label="${t('Console')}">${TABS.filter(([, , r]) => can(r)).map(([k, l]) => `<a href="#${k}"${k === tab ? ' aria-current="page"' : ''}>${t(l)}</a>`).join('')}</nav>${offline ? `<p class="notice info">${t('You are offline. You can still record tests; they are sent later.')}</p>` : ''}<div id="view" class="c-stack">${html}</div>`;
}
function whoBar() {
  $('#who').innerHTML = me ? `${me.organisations.length > 1 ? `<label class="sr" for="orgs">${t('Organisation')}</label><select id="orgs" style="width:auto">${options(me.organisations.map((o) => [o.id, o.name]), org?.id)}</select>` : org ? `<span>${esc(org.name)}</span>` : ''}<button class="btn sm" id="out" type="button">${t('Sign out')}</button>` : `<a href="/pricing">${t('Pricing')}</a>`;
  const s = $('#orgs'); if (s) s.onchange = async () => { store.set('aquora.org', s.value); await load(); go('home'); };
  const o = $('#out'); if (o) o.onclick = async () => { const q = org ? queue() : []; if (q.length && !confirm(t('{n} test(s) on this device are not sent yet. They stay here until you sign in again. Sign out?', { n: q.length }))) return; try { await post('/auth/logout'); } catch (e) { announce(e.message); return; } store.del('aquora.console'); me = org = null; sites = []; whoBar(); go('login'); };
}
async function load() {
  const want = store.get('aquora.org'); org = want ? { id: want } : null;
  try {
    me = await get('/me');
    if (!me.organisation && want) { org = null; store.del('aquora.org'); me = await get('/me'); }
    org = me.organisation; offline = false; sites = org ? await get('/sites') : []; store.set('aquora.console', { me, sites });
  } catch (e) {
    const saved = store.get('aquora.console');
    if (e.offline && saved) { ({ me, sites } = saved); org = me.organisation; offline = true; } else { me = org = null; if (e.status !== 401) throw e; }
  }
  whoBar();
}
const siteOptions = (sel) => options(sites.map((s) => [s.id, `${s.code} · ${s.name}`]), sel);
const statusOf = (s) => (s.status ? levelBadge(s.status.level) : `<span class="hint">${t('First check running…')}</span>`);

const VIEW = {
  async home() {
    let open, pending; [sites, open, pending] = await Promise.all([get('/sites'), get('/alerts?status=open&limit=20'), can('analyst') ? get('/readings?status=pending&limit=20') : { items: [] }]);
    const n = (l) => sites.filter((s) => s.status?.level === l).length;
    return { html: `<div class="c-head"><h1>${esc(org.name)}</h1>${can('tester') ? `<a class="btn primary" href="#tests">${t('Record a test')}</a>` : ''}</div>
      <div class="c-stats"><div><b>${num(sites.length)}</b>${t('water points')}</div><div><b>${num(n('safe'))}</b>${levelName('safe')}</div><div><b>${num(n('caution'))}</b>${levelName('caution')}</div><div><b>${num(n('boil'))}</b>${levelName('boil')}</div><div><b>${num(n('unsafe'))}</b>${levelName('unsafe')}</div></div>
      ${sites.length ? '' : empty('Start by adding the water points you look after.', can('analyst') ? `<a class="btn primary" href="#sites">${t('Add a water point')}</a>` : '')}
      <section class="card"><h2 class="panel-title">${t('Open alerts')}</h2>${open.items.length ? alertTable(open.items) : `<p class="empty">${t('No open alerts.')}</p>`}</section>
      ${pending.items.length ? `<section class="card"><h2 class="panel-title">${t('Tests waiting for review')}</h2>${testTable(pending.items)}</section>` : ''}`, bind: bindRows };
  },
  async sites() {
    sites = await get('/sites');
    return { html: `<div class="c-head"><h1>${t('Water points')}</h1><p class="hint">${t('{a} of {b} in your plan', { a: num(sites.length), b: num(org.limits.sites) })}</p></div>
      ${sites.length ? `<section class="card c-scroll"><table class="c-table"><thead><tr><th scope="col">${t('Code')}</th><th scope="col">${t('Name')}</th><th scope="col" class="opt">${t('Source')}</th><th scope="col">${t('Status')}</th><th scope="col" class="opt">${t('Checked')}</th></tr></thead><tbody>${sites.map((s) => `<tr><td><a href="#site=${s.id}">${esc(s.code)}</a></td><td>${esc(s.name)}</td><td class="opt">${esc(sourceName(s.source_type))}</td><td>${statusOf(s)}</td><td class="opt">${s.status ? time(s.status.as_of) : ''}</td></tr>`).join('')}</tbody></table></section>` : empty('No water points yet.')}
      ${can('analyst') ? `<section class="card"><h2 class="panel-title">${t('Add a water point')}</h2><form class="c-form two" id="add">${field('code', 'Code (painted on the point)', 'required maxlength="24" pattern="[A-Za-z0-9][A-Za-z0-9\\-]{1,23}"')}${field('name', 'Name', 'required maxlength="120"')}<label>${t('Source')}<select name="source_type">${options(SOURCES.map((s) => [s, sourceName(s)]))}</select></label>${field('lat', 'Latitude', 'required step="any" min="-90" max="90"', 'number')}${field('lon', 'Longitude', 'required step="any" min="-180" max="180"', 'number')}<button type="button" class="btn sm" id="here">${t('Use my position')}</button><button class="btn primary">${t('Add')}</button></form></section>
      <section class="card"><h2 class="panel-title">${t('Import a list')}</h2><p class="hint">${t('A CSV file with the columns code, name, lat, lon, source_type (up to 500 rows).')}</p><form class="c-form two" id="imp"><label>${t('File')}<input type="file" name="file" accept=".csv,text/csv" required></label><button class="btn">${t('Import')}</button></form></section>` : ''}`,
    bind() {
      onSubmit($('#add'), async (d) => { await post('/sites', { ...d, lat: +d.lat, lon: +d.lon }); announce(t('Saved')); route(); });
      const h = $('#here'); if (h) h.onclick = () => navigator.geolocation?.getCurrentPosition((p) => { $('#add').lat.value = p.coords.latitude.toFixed(6); $('#add').lon.value = p.coords.longitude.toFixed(6); }, () => announce(t('Your position is not available.')), { enableHighAccuracy: true, timeout: 15000 });
      onSubmit($('#imp'), async (_d, f) => { const rows = parseCsv(await f.file.files[0].text()); const r = await post('/sites/import', { sites: rows }); announce(t('{n} water points added.', { n: r.length })); route(); });
    } };
  },
  async site(id) {
    const s = await get(`/sites/${id}`), tests = await get(`/readings?site_id=${id}&limit=20`), a = s.assessment;
    return { tab: 'sites', html: `<div class="c-head"><div><p class="eyebrow">${esc(s.code)} · ${esc(sourceName(s.source_type))}</p><h1>${esc(s.name)}</h1></div>${statusOf(s)}</div>
      ${a ? `<section class="card"><p class="xg-head">${esc(guideL(s.guide.headline))}</p><p>${t('Safety score')}: <b>${num(a.score.score)}</b> / 100 · ${t('confidence')}: ${esc(t(a.score.confidence))} · ${time(s.status.as_of)}</p>
        <h2 class="panel-title">${t('Why')}</h2><ul>${a.score.drivers.slice(0, 6).map((d) => `<li>${esc(guideL(d))}</li>`).join('')}</ul>${s.guide.steps.length ? `<h2 class="panel-title">${t('What to do')}</h2><ol>${s.guide.steps.map((x) => `<li>${esc(guideL(x))}</li>`).join('')}</ol>` : ''}
        <h2 class="panel-title">${t('Last checks')}</h2><div class="c-strip" role="img" aria-label="${esc(s.history.slice(-10).map((h) => `${day(h.as_of)}: ${levelName(h.level)}`).join('; '))}">${s.history.slice(-60).map((h) => `<i class="s-${esc(h.level)}" title="${day(h.as_of)}: ${esc(levelName(h.level))}"></i>`).join('')}</div>
        <p class="hint">${t('{a} of {b} data sources answered.', { a: a.sources.filter((x) => x.ok).length, b: a.sources.length })} ${t('Decision support: confirm with a laboratory test where possible.')}</p></section>` : empty('The first check is running. It takes a few minutes; reload this page.')}
      <section class="card"><h2 class="panel-title">${t('Tests')}</h2>${tests.items.length ? testTable(tests.items, false) : `<p class="empty">${t('No tests yet. Without a germ test nobody can say this water is safe.')}</p>`}${can('tester') ? `<p><a class="btn" href="#tests=${s.id}">${t('Record a test')}</a></p>` : ''}</section>
      ${can('admin') ? `<p><button class="btn sm danger" data-archive="${s.id}">${t('Archive this water point')}</button></p>` : ''}`,
    bind() { bindRows(); act('[data-archive]', async (d) => { if (!confirm(t('Archive this water point? Its history stays in your reports and export.'))) return; await call('DELETE', `/sites/${d.archive}`, {}); sites = sites.filter((x) => x.id !== d.archive); go('sites'); }); } };
  },
  async tests(siteId) {
    const list = offline ? { items: [] } : await get('/readings?limit=30'), q = queue();
    const inputs = (keys) => keys.map((k) => `<label>${t(PNAME[k] || k)} <span class="unit">${esc(PARAMS[k].unit || '')}</span><input name="p_${k}" type="number" step="any" inputmode="decimal" min="${PARAMS[k].min}" max="${PARAMS[k].max}"></label>`).join('');
    return { offline: true, html: `<h1>${t('Tests')}</h1>
      ${can('tester') ? `<section class="card"><h2 class="panel-title">${t('Record a test')}</h2>${sites.length ? `<form class="c-form" id="rec"><div class="c-form two"><label>${t('Water point')}<select name="site_id" required><option value="">${t('Choose…')}</option>${siteOptions(siteId)}</select></label><label>${t('Method')}<select name="method">${options([['field', t('Field kit')], ['lab', t('Laboratory')], ['sensor', t('Sensor')]])}</select></label>${field('taken', 'Sample taken', `max="${localNow()}"`, 'datetime-local')}</div><div class="c-form two">${inputs(FIRST)}</div><details><summary>${t('More measurements')}</summary><div class="c-form two">${inputs(Object.keys(PARAMS).filter((k) => !FIRST.includes(k)))}</div></details><div class="c-form two">${field('lab_ref', 'Laboratory reference', 'maxlength="80"')}${field('note', 'Note', 'maxlength="500"')}</div><button class="btn primary">${t('Save the test')}</button></form>` : `<p class="empty">${t('Add a water point first.')}</p>`}</section>` : ''}
      ${q.length ? `<section class="card"><h2 class="panel-title">${t('Waiting to send')}</h2><ul>${q.map((x, i) => `<li>${esc(sites.find((s) => s.id === x.site_id)?.code || '')} · ${time(x.taken_at)} ${x.refused ? `<span class="err">${esc(x.refused)}</span> <button class="btn sm" data-drop="${i}">${t('Remove')}</button>` : ''}</li>`).join('')}</ul><button class="btn sm" id="flush">${t('Send now')}</button></section>` : ''}
      <section class="card"><h2 class="panel-title">${t('Latest tests')}</h2><div id="tt">${list.items.length ? testTable(list.items) : `<p class="empty">${t('No tests yet.')}</p>`}</div>${list.next_cursor ? `<button class="btn sm" id="more" data-c="${esc(list.next_cursor)}">${t('Show older tests')}</button>` : ''}</section>`,
    bind() {
      bindRows();
      onSubmit($('#rec'), async (d) => {
        const readings = {}; for (const [k, v] of Object.entries(d)) if (k.startsWith('p_') && v !== '') readings[k.slice(2)] = +v;
        if (!Object.keys(readings).length) throw new Error(t('Enter at least one measurement'));
        const p = { client_id: crypto.randomUUID(), site_id: d.site_id, method: d.method, taken_at: (d.taken ? new Date(d.taken) : new Date()).toISOString(), readings, ...(d.note ? { note: d.note } : {}), ...(d.lab_ref ? { lab_ref: d.lab_ref } : {}) };
        try { const r = await post('/readings', p); announce(`${t('Saved')}: ${levelName(r.level)}`); } catch (e) { if (!e.offline && !(e.status >= 500)) throw e; store.set(QKEY(), [...queue(), p]); announce(t('Saved on this device; it will be sent when you are online.')); }
        route();
      });
      act('#flush', async () => { await flushQueue(); route(); }); act('[data-drop]', async (d) => { if (confirm(t('Remove this test? It was not sent.'))) { const x = queue(); x.splice(+d.drop, 1); store.set(QKEY(), x); route(); } });
      act('#more', async (d, b) => { const r = await get(`/readings?limit=30&cursor=${encodeURIComponent(d.c)}`); $('#tt').insertAdjacentHTML('beforeend', testTable(r.items)); bindRows(); if (r.next_cursor) b.dataset.c = r.next_cursor; else b.remove(); });
    } };
  },
  async alerts() { const r = await get('/alerts?limit=100'); return { html: `<h1>${t('Alerts')}</h1><section class="card">${r.items.length ? alertTable(r.items, true) : `<p class="empty">${t('No alerts so far.')}</p>`}</section>`, bind: bindRows }; },
  async reports() {
    if (!org.limits.reports) return { html: `<h1>${t('Reports')}</h1>${empty('Compliance reports are part of the Team plan and above.', `<a class="btn primary" href="#billing">${t('See plans')}</a>`)}` };
    const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 90 * 86400e3).toISOString().slice(0, 10);
    return { html: `<h1 class="no-print">${t('Reports')}</h1><section class="card no-print"><form class="c-form two" id="rep">${field('from', 'From', `required value="${from}"`, 'date')}${field('to', 'To', `required value="${to}"`, 'date')}<label>${t('Standard')}<select name="standard">${options([['bis', 'BIS IS 10500:2012'], ['who', 'WHO']], org.standard)}</select></label><button class="btn primary">${t('Show the report')}</button></form></section><div id="out-rep" aria-live="polite"></div>`,
      bind() { onSubmit($('#rep'), async (d) => {
        const q = new URLSearchParams(d), r = await get(`/reports/compliance?${q}`), s = r.summary;
        $('#out-rep').innerHTML = `<section class="card"><div class="c-head"><div><h2>${t('Compliance report')}</h2><p>${esc(r.organisation)} · ${esc(d.from)} – ${esc(d.to)} · ${esc(r.standard_name)}</p></div><div class="row no-print"><button class="btn" id="print">${t('Print or save as PDF')}</button><button class="btn" id="csv">${t('Download CSV')}</button></div></div>
          <div class="c-stats"><div><b>${num(s.tests)}</b>${t('verified tests')}</div><div><b>${s.pass_rate == null ? '–' : `${num(s.pass_rate, 1)} %`}</b>${t('within the limits')}</div><div><b>${num(s.fail)}</b>${t('failed')}</div><div><b>${num(s.incomplete)}</b>${t('incomplete')}</div><div><b>${num(s.sites_untested)}</b>${t('points not tested')}</div></div>
          <div class="c-scroll"><table class="c-table"><thead><tr><th scope="col">${t('Water point')}</th><th scope="col">${t('Date')}</th><th scope="col">${t('Result')}</th><th scope="col">${t('Outside the limits')}</th><th scope="col">${t('Not measured')}</th></tr></thead><tbody>${r.tests.map((x) => `<tr><td>${esc(x.site_code)} ${esc(x.site_name)}</td><td>${day(x.taken_at)}</td><td>${verdictWord(x.status)}</td><td>${x.checks.filter((c) => c.status !== 'pass').map((c) => `${esc(t(PNAME[c.parameter] || c.parameter))}: ${c.value} (${c.max != null ? `max ${c.max}` : `min ${c.min}`})`).join('<br>')}</td><td>${x.missing.map((m) => esc(t(PNAME[m] || m))).join(', ')}</td></tr>`).join('')}</tbody></table></div>
          ${r.untested.length ? `<p><b>${t('Not tested in this period')}:</b> ${r.untested.map((u) => `${esc(u.code)} ${esc(u.name)}`).join(', ')}</p>` : ''}<p class="hint">${t(r.note)}</p></section>`;
        $('#print').onclick = () => print();
        act('#csv', async () => { const x = await fetch(`/api/v1/reports/compliance?${q}&format=csv`, { headers: { 'x-org-id': org.id } }); if (!x.ok) throw new Error(t('The download failed. Try again.')); save(await x.blob(), `aquora-compliance-${d.from}-${d.to}.csv`); });
      }); } };
  },
  async team() {
    const r = await get('/org/members'), roles = ['viewer', 'tester', 'analyst', 'admin', 'owner'].map((x) => [x, t(`role:${x}`).replace(/^role:/, '')]);
    return { html: `<div class="c-head"><h1>${t('Team')}</h1><p class="hint">${t('{a} of {b} in your plan', { a: num(r.members.length), b: num(org.limits.members) })}</p></div><section class="card c-scroll"><table class="c-table"><thead><tr><th scope="col">${t('Name')}</th><th scope="col">${t('Role')}</th><th scope="col" class="opt">${t('Two-step sign-in')}</th><th></th></tr></thead><tbody>${r.members.map((m) => `<tr><td>${esc(m.name)}<br><span class="hint">${esc(m.email)}</span></td><td>${can('admin') && m.id !== me.user.id ? `<select data-role="${m.id}" aria-label="${t('Role')}: ${esc(m.name)}">${options(roles, m.role)}</select>` : esc(roles.find(([k]) => k === m.role)[1])}</td><td class="opt">${m.mfa ? t('On') : t('Off')}</td><td>${can('admin') && m.id !== me.user.id ? `<button class="btn sm danger" data-rm="${m.id}">${t('Remove')}</button>` : ''}</td></tr>`).join('')}</tbody></table></section>
      ${r.invites.length ? `<section class="card"><h2 class="panel-title">${t('Invited')}</h2><ul>${r.invites.map((i) => `<li>${esc(i.email)} · ${esc(roles.find(([k]) => k === i.role)[1])} · ${t('until')} ${day(i.expires_at)}</li>`).join('')}</ul></section>` : ''}
      ${can('admin') ? `<section class="card"><h2 class="panel-title">${t('Invite someone')}</h2><form class="c-form two" id="inv">${field('email', 'E-mail', 'required', 'email')}<label>${t('Role')}<select name="role">${options(roles.filter(([k]) => k !== 'owner' && (k !== 'admin' || org.role === 'owner')), 'tester')}</select></label><button class="btn primary">${t('Send invitation')}</button></form></section>` : ''}
      <section class="card"><h2 class="panel-title">${t('What each role can do')}</h2><ul><li>${t('Viewer: sees everything, changes nothing.')}</li><li>${t('Tester: records tests, which wait for review, and acknowledges alerts.')}</li><li>${t('Analyst: adds water points, reviews tests; their own tests count at once.')}</li><li>${t('Administrator: also manages the team, alerts channels and API keys.')}</li><li>${t('Owner: also pays, exports and closes the organisation.')}</li></ul></section>`,
    bind() { onSubmit($('#inv'), async (d) => { await post('/org/members/invite', { ...d, lang: document.documentElement.lang }); announce(t('Invitation sent.')); route(); }); act('[data-rm]', async (d) => { if (confirm(t('Remove this person from the team?'))) { await call('DELETE', `/org/members/${d.rm}`, {}); route(); } });
      $$('[data-role]').forEach((s) => { s.onchange = async () => { try { await call('PATCH', `/org/members/${s.dataset.role}`, { role: s.value }); announce(t('Saved')); } catch (e) { alert(e.message); route(); } }; }); } };
  },
  async settings() {
    const [ch, keys, log] = await Promise.all([get('/org/channels'), get('/org/api-keys'), get('/org/audit')]);
    return { html: `<h1>${t('Settings')}</h1><section class="card"><h2 class="panel-title">${t('Organisation')}</h2><form class="c-form two" id="org">${field('name', 'Name', `required minlength="2" maxlength="120" value="${esc(org.name)}"`)}<label>${t('Standard')}<select name="standard">${options([['bis', 'BIS IS 10500:2012'], ['who', 'WHO']], org.standard)}</select></label><button class="btn primary">${t('Save')}</button></form></section>
      <section class="card"><h2 class="panel-title">${t('Who is told about alerts')}</h2>${ch.length ? `<ul>${ch.map((c) => `<li>${esc(t(`kind:${c.kind}`).replace(/^kind:/, ''))} · ${esc(c.target)} · ${c.min_level === 'unsafe' ? t('only “unsafe”') : t('“boil first” and “unsafe”')} <button class="btn sm danger" data-delch="${c.id}">${t('Remove')}</button></li>`).join('')}</ul>` : `<p class="empty">${t('Nobody yet: alerts are only visible in this console.')}</p>`}
        <form class="c-form two" id="ch"><label>${t('Channel')}<select name="kind">${options([['email', t('E-mail')], ...(org.limits.sms ? [['sms', 'SMS']] : []), ...(org.limits.webhooks ? [['webhook', 'Webhook']] : [])])}</select></label>${field('target', 'Address, phone number (+91…) or https:// URL', 'required maxlength="500"')}<label>${t('When')}<select name="min_level">${options([['boil', t('“boil first” and “unsafe”')], ['unsafe', t('only “unsafe”')]])}</select></label><label>${t('Language')}<select name="lang">${options([['en', 'English'], ['fr', 'Français']], document.documentElement.lang)}</select></label><button class="btn primary">${t('Add')}</button></form><div id="ch-out"></div></section>
      <section class="card"><h2 class="panel-title">${t('API keys')}</h2>${keys.length ? `<ul>${keys.map((k) => `<li>${esc(k.name)} · <code>${esc(k.prefix)}…</code> · ${k.scope === 'write' ? t('read and add tests') : t('read only')} · ${k.last_used_at ? `${t('last used')} ${day(k.last_used_at)}` : t('never used')} <button class="btn sm danger" data-delkey="${k.id}">${t('Revoke')}</button></li>`).join('')}</ul>` : `<p class="empty">${t('No API keys.')}</p>`}<form class="c-form two" id="key">${field('name', 'Name', 'required maxlength="80"')}<label>${t('Access')}<select name="scope">${options([['read', t('read only')], ['write', t('read and add tests')]])}</select></label><button class="btn primary">${t('Create')}</button></form><div id="key-out"></div></section>
      <section class="card"><h2 class="panel-title">${t('Activity')}</h2><div class="c-scroll"><table class="c-table"><tbody>${log.slice(0, 50).map((l) => `<tr><td>${time(l.at)}</td><td>${esc(l.by || '–')}</td><td><code>${esc(l.action)}</code></td></tr>`).join('')}</tbody></table></div></section>`,
    bind() {
      const secret = (sel, msg, v) => { $(sel).innerHTML = `<p>${t(msg)}</p><code class="c-secret">${esc(v)}</code>`; };
      onSubmit($('#org'), async (d) => { await call('PATCH', '/org', d); await load(); announce(t('Saved')); route(); });
      onSubmit($('#ch'), async (d) => { const r = await post('/org/channels', d); if (r.secret) secret('#ch-out', 'Copy the signing secret now: it is shown only once.', r.secret); else route(); });
      onSubmit($('#key'), async (d) => { const r = await post('/org/api-keys', d); secret('#key-out', 'Copy the key now: it is shown only once.', r.key); });
      act('[data-delch]', async (d) => { await call('DELETE', `/org/channels/${d.delch}`, {}); route(); }); act('[data-delkey]', async (d) => { if (confirm(t('Revoke this key? Programs that use it stop working at once.'))) { await call('DELETE', `/org/api-keys/${d.delkey}`, {}); route(); } });
    } };
  },
  async billing() {
    me = await get('/me'); org = me.organisation; const { plans, checkout } = await get('/plans'), u = org.usage, l = org.limits, cur = org.country === 'IN' ? 'inr' : 'usd', provider = cur === 'inr' && checkout.razorpay ? 'razorpay' : checkout.stripe ? 'stripe' : checkout.razorpay ? 'razorpay' : null, paid = ['stripe', 'razorpay'].includes(org.billing_provider) && org.plan !== 'free' && org.plan_status !== 'canceled';
    return { html: `<h1>${t('Plan')}</h1><section class="card"><div class="c-head"><h2>${esc(t(org.plan_name))}</h2>${org.plan_status === 'past_due' ? `<span class="badge b-warn">${t('Payment failed')}</span>` : ''}</div>${org.period_end ? `<p>${t('Current period ends on')} ${day(org.period_end)}.</p>` : ''}<div class="c-stats"><div><b>${num(u.sites)} / ${num(l.sites)}</b>${t('water points')}</div><div><b>${num(u.members)} / ${num(l.members)}</b>${t('team members')}</div><div><b>${num(u.api_calls)} / ${num(l.api_calls)}</b>${t('API calls this month')}</div><div><b>${num(u.sms)} / ${num(l.sms)}</b>${t('SMS this month')}</div></div>${paid && org.role === 'owner' ? `<button class="btn" id="manage">${org.billing_provider === 'stripe' ? t('Invoices, card and cancellation') : t('Cancel at the end of the period')}</button>` : ''}</section>
      ${paid || org.billing_provider === 'invoice' && org.plan !== 'free' ? '' : `<div class="c-plans">${plans.filter((p) => ['team', 'pro'].includes(p.id)).map((p) => `<section class="card"><h2>${esc(t(p.name))}</h2><p class="c-price">${cur === 'inr' ? '₹' : '$'}${num(p[cur])}</p><p class="hint">${t('per month')}</p><ul><li>${t('{n} water points', { n: num(p.limits.sites) })}</li><li>${t('{n} team members', { n: num(p.limits.members) })}</li><li>${t('Compliance reports (WHO, BIS IS 10500)')}</li></ul>${org.role === 'owner' && provider ? `<button class="btn primary" data-buy="${p.id}">${t('Subscribe')}</button>` : `<p class="hint">${provider ? t('Only an owner can subscribe.') : `${t('Online payment is not available yet. Contact us to subscribe.')} <a href="/terms">${t('Contact')}</a>`}</p>`}</section>`).join('')}</div>`}`,
    bind() { act('[data-buy]', async (d) => { location.href = (await post('/billing/checkout', { plan: d.buy, provider })).url; });
      act('#manage', async () => { if (org.billing_provider === 'razorpay' && !confirm(t('Cancel the subscription? You keep the plan until the end of the period.'))) return; const r = await post('/billing/manage'); if (r.url) location.href = r.url; else { announce(t('Cancelled')); route(); } }); } };
  },
  async account() {
    const u = me.user;
    return { html: `<h1>${t('My account')}</h1><p>${esc(u.name)} · ${esc(u.email)}</p>
      <section class="card"><h2 class="panel-title">${t('Two-step sign-in')}</h2>${u.mfa ? `<p>${t('On')}</p><form class="c-form two" id="mfa-off">${field('password', 'Password', 'required autocomplete="current-password"', 'password')}${field('code', 'Code from your authenticator app, or a recovery code', 'required maxlength="20" autocomplete="one-time-code"')}<button class="btn">${t('Switch off')}</button></form>` : `<p>${t('Protects your account even if someone learns your password. You need an authenticator app.')}</p><form class="c-form two" id="mfa-on">${field('password', 'Password', 'required autocomplete="current-password"', 'password')}<button class="btn primary">${t('Set up')}</button></form><div id="mfa-out"></div>`}</section>
      <section class="card"><h2 class="panel-title">${t('Change password')}</h2><form class="c-form two" id="pw">${field('current', 'Current password', 'required autocomplete="current-password"', 'password')}${field('next', 'New password (12 characters or more)', PW, 'password')}<button class="btn">${t('Save')}</button></form></section>
      <section class="card"><h2 class="panel-title">${t('Devices')}</h2><button class="btn" id="all">${t('Sign out on every device')}</button></section>
      ${org?.role === 'owner' ? `<section class="card"><h2 class="panel-title">${t('Your data')}</h2><p><button class="btn" id="exp">${t('Download all data of the organisation')}</button></p><details><summary class="danger">${t('Close the organisation')}</summary><p>${t('Everyone loses access now. After 30 days all data is deleted for good.')}</p><form class="c-form two" id="close">${field('confirm_name', 'Type the name of the organisation', 'required autocomplete="off"')}${field('password', 'Password', 'required autocomplete="current-password"', 'password')}<button class="btn danger">${t('Close the organisation')}</button></form></details></section>` : ''}
      <section class="card"><details><summary class="danger">${t('Delete my account')}</summary><p>${t('This cannot be undone. Tests you recorded stay with the organisation, without your name.')}</p><form class="c-form two" id="del">${field('password', 'Password', 'required autocomplete="current-password"', 'password')}<button class="btn danger">${t('Delete my account')}</button></form></details></section>`,
    bind() {
      onSubmit($('#mfa-on'), async (d) => { const r = await post('/me/mfa/setup', d); $('#mfa-out').innerHTML = `<p>${t('Add this key to your authenticator app, then enter the code it shows.')} <a href="${esc(r.uri)}">${t('Open in an app on this device')}</a></p><code class="c-secret">${esc(r.secret)}</code><form class="c-form two" id="mfa-c">${field('code', '6-digit code', 'required pattern="[0-9]{6}" inputmode="numeric" autocomplete="one-time-code"')}<button class="btn primary">${t('Switch on')}</button></form>`;
        onSubmit($('#mfa-c'), async (x) => { const c = await post('/me/mfa/enable', x); me.user.mfa = true; $('#mfa-out').innerHTML = `<p>${t('Two-step sign-in is on. Keep these recovery codes somewhere safe: each works once if you lose your phone.')}</p><code class="c-secret">${c.recovery_codes.map(esc).join('<br>')}</code>`; }); });
      onSubmit($('#mfa-off'), async (d) => { await post('/me/mfa/disable', d); await load(); route(); });
      onSubmit($('#pw'), async (d, f) => { await post('/me/password', d); f.reset(); announce(t('Password changed')); alert(t('Password changed')); });
      act('#all', async () => { await post('/me/sessions/revoke'); store.del('aquora.console'); me = org = null; whoBar(); go('login'); });
      act('#exp', async () => { const x = await fetch('/api/v1/org/export', { headers: { 'x-org-id': org.id } }); if (!x.ok) throw new Error(t('The download failed. Try again.')); save(await x.blob(), 'aquora-export.json'); });
      onSubmit($('#close'), async (d) => { await post('/org/delete', d); store.del('aquora.org'); await load(); go('home'); });
      onSubmit($('#del'), async (d) => { await post('/me/delete', d); store.del('aquora.console'); store.del('aquora.org'); me = org = null; whoBar(); go('login'); });
    } };
  },
};
const verdictWord = (s) => `<span class="badge ${{ pass: 'b-ok', warning: 'b-warn', fail: 'b-bad', incomplete: 'b-info' }[s]}">${t(`result:${s}`).replace(/^result:/, '')}</span>`;
const alertTable = (items) => `<div class="c-scroll"><table class="c-table"><thead><tr><th scope="col">${t('Water point')}</th><th scope="col">${t('Level')}</th><th scope="col">${t('Since')}</th><th scope="col">${t('Status')}</th><th></th></tr></thead><tbody>${items.map((a) => `<tr><td><a href="#site=${a.site_id}">${esc(a.site_code)}</a> ${esc(a.site_name)}</td><td>${levelBadge(a.level)}</td><td>${time(a.opened_at)}</td><td>${a.status === 'open' ? t('Open') : a.status === 'acknowledged' ? `${t('Seen by')} ${esc(a.acknowledged_by_name || '–')}` : `${t('Closed')} ${day(a.resolved_at)}`}</td><td>${a.status === 'open' && can('tester') ? `<button class="btn sm" data-ack="${a.id}">${t('I am on it')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
const testTable = (items, showSite = true) => `<div class="c-scroll"><table class="c-table"><thead><tr>${showSite ? `<th scope="col">${t('Water point')}</th>` : ''}<th scope="col">${t('Date')}</th><th scope="col">${t('Result')}</th><th scope="col">${t('Measured')}</th><th scope="col">${t('Status')}</th></tr></thead><tbody>${items.map((r) => `<tr>${showSite ? `<td><a href="#site=${r.site_id}">${esc(r.site_code)}</a></td>` : ''}<td>${time(r.taken_at)}${r.by ? `<br><span class="hint">${esc(r.by)}</span>` : ''}</td><td>${levelBadge(r.level)}</td><td>${Object.entries(r.readings).map(([k, v]) => `${esc(t(PNAME[k] || k))} ${v}`).join(', ')}${r.note ? `<br><span class="hint">${esc(r.note)}</span>` : ''}</td><td>${r.status === 'pending' ? (can('analyst') ? `<button class="btn sm" data-review="${r.id}" data-s="verified">${t('Accept')}</button> <button class="btn sm danger" data-review="${r.id}" data-s="rejected">${t('Reject')}</button>` : t('Waiting for review')) : r.status === 'verified' ? t('Verified') : t('Rejected')}</td></tr>`).join('')}</tbody></table></div>`;
function bindRows() { act('[data-ack]', async (d) => { await post(`/alerts/${d.ack}/acknowledge`); route(); }); act('[data-review]', async (d) => { await post(`/readings/${d.review}/review`, { status: d.s }); route(); }); }
const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const localNow = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
function parseCsv(text) {
  const rows = [[]]; let cell = '', quoted = false; const s = text.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; } else if (c === '"') quoted = true; else if (c === ',' || c === ';') { rows.at(-1).push(cell); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); } else if (c !== '\r') cell += c; }
  rows.at(-1).push(cell);
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim())), cols = (head || []).map((x) => x.trim().toLowerCase());
  for (const c of ['code', 'name', 'lat', 'lon', 'source_type']) if (!cols.includes(c)) throw new Error(t('The column “{c}” is missing.', { c }));
  return body.map((r) => { const o = Object.fromEntries(cols.map((c, i) => [c, (r[i] || '').trim()])); return { code: o.code, name: o.name, lat: o.lat === '' ? NaN : +o.lat, lon: o.lon === '' ? NaN : +o.lon, source_type: o.source_type.toLowerCase() }; });
}

async function route() {
  const mine = ++seq; let [name, arg] = hash();
  if (['verify', 'reset', 'invite'].includes(name) && arg) return AUTH[name](arg);
  if (!me) return (AUTH[name] && !['verify', 'reset', 'invite'].includes(name) ? AUTH[name] : AUTH.login)();
  if (!org) { app.innerHTML = `<section class="card c-auth"><h1>${t('No organisation')}</h1><p>${t('You do not belong to an organisation at the moment. Ask for an invitation, or delete your account below.')}</p></section>`; const v = await VIEW.account(); app.insertAdjacentHTML('beforeend', v.html); v.bind(); return; }
  if (!VIEW[name]) name = 'home';
  if (!$('#view')) shell(name, `<p class="empty">${t('Loading…')}</p>`); else $('#view').setAttribute('aria-busy', 'true');
  try {
    const v = await VIEW[name](arg); if (mine !== seq) return;   // the person already went somewhere else
    shell(v.tab || name, v.html); v.bind?.(); const h = $('h1', app); if (h) { h.tabIndex = -1; if (document.activeElement === document.body) h.focus({ preventScroll: true }); }
  } catch (e) { if (mine !== seq || !me) return; shell(name, fault(e)); $('[data-retry]').onclick = async () => { if (offline) await load().catch(() => {}); route(); }; }
}

initPage(); onLang(() => { whoBar(); route(); }); addEventListener('hashchange', route);
addEventListener('online', async () => { offline = false; await load().catch(() => {}); if (await flushQueue()) route(); });
navigator.serviceWorker?.register('/sw.js').catch(() => { /* works online without it */ });
(async () => { try { await load(); await flushQueue(); } catch (e) { app.innerHTML = fault(e); $('[data-retry]').onclick = () => location.reload(); return; } route(); })();
