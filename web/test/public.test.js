// The public layer: plain-language guidance, the shared assistant, and the Telegram bot on top of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guidance, guidanceText } from '../lib/guide.js';
import { createAssistant, ruleIntent } from '../lib/assistant.js';
import { createTelegram } from '../lib/telegram.js';
import { FEATURES, REPORT_KINDS } from '../lib/public.js';

const drv = (factor, en) => ({ factor, en, fr: en });
const assess = (level, score, { drivers = [drv('microbial', 'faecal bacteria (E. coli) risk')], ft = null, source = 'river', forecast = [], outbreak = [] } = {}) => ({
  score: { level, score, drivers, components: {} },
  signals: { source_type: source, outbreak_news: outbreak, ...(ft ? { field_test: { readings: ft, days_ago: 3 } } : {}) },
  forecast,
});

// ------------------------------------------------------------------ guidance
test('guidance tells people what to do, not numbers', () => {
  const g = guidance(assess('boil', 45));
  assert.equal(g.kind, 'boil');
  const use = Object.fromEntries(g.uses.map((u) => [u.use, u.verdict]));
  assert.equal(use.drink, 'boil');
  assert.equal(use.baby, 'boil');
  assert.equal(use.laundry, 'yes');
  assert.ok(g.steps.some((s) => /rolling boil for 1 minute/.test(s.en)));
  assert.ok(g.steps.some((s) => /2 drops of household bleach per litre/.test(s.en)));
  assert.match(g.sms.en, /^BOIL/);
  assert.match(g.sms.fr, /Faites bouillir/);
  assert.equal(g.boil_helps, true);
});

test('chemical water: boiling does not help, and the reason is named', () => {
  const g = guidance(assess('boil', 56, { ft: { ph: 4.5, turbidity_ntu: 3 } }));
  assert.equal(g.kind, 'chemical');
  assert.equal(g.boil_helps, false);
  assert.match(g.why.en, /too acidic \(pH 4\.5\)/);
  const baby = g.uses.find((u) => u.use === 'baby');
  assert.equal(baby.verdict, 'no');
  assert.match(baby.note.en, /Boiling does not remove chemicals/);
  assert.ok(!g.steps.some((s) => /rolling boil/.test(s.en)), 'no boiling step for chemical water');
});

test('safe water still says: babies get boiled water, keep it covered', () => {
  const g = guidance(assess('safe', 88, { drivers: [], source: 'spring' }));
  assert.equal(g.uses.find((u) => u.use === 'drink').verdict, 'yes');
  assert.equal(g.uses.find((u) => u.use === 'baby').verdict, 'boil');
  assert.match(g.sms.en, /Keep it covered/);
});

test('warnings: outbreak, a worse forecast, untested water', () => {
  const g = guidance(assess('caution', 70, { outbreak: [{ title: 'Cholera' }], forecast: [{ p50: 55 }, { p50: 60 }] }));
  const w = g.warnings.map((x) => x.en).join(' ');
  assert.match(w, /cholera|outbreak/i);
  assert.match(w, /worse/i);
  assert.match(w, /tested/i);
  assert.match(guidanceText(g, 'fr'), /Que puis-je|Comment/);
});

test('a pilot site (assessment in .live) is accepted too', () => {
  const g = guidance({ id: 'X', source_type: 'river', live: assess('unsafe', 20) });
  assert.equal(g.kind, 'unsafe');
  assert.equal(g.uses.find((u) => u.use === 'drink').verdict, 'no');
});

// ------------------------------------------------------------------ assistant
function kv() { const m = new Map(); return { get: (k) => m.get(k), set: (k, v) => m.set(k, v), delete: (k) => m.delete(k), entries: () => [...m], size: () => m.size, flush() {} }; }
function fakePub() {
  const reports = [];
  const result = (name, a) => ({ result: { name }, lat: 3.8, lon: 10.1, guide: guidance(a), site: null });
  const pub = {
    FEATURES, REPORT_KINDS, reports,
    checkSite: (q) => (/^EDE-SAN$|^3374$/i.test(q) ? { ...result('Sanaga River – Edéa', assess('boil', 56, { ft: { ph: 4.5 } })), site: { id: 'EDE-SAN' } } : null),
    checkPlace: async (q) => (/garoua/i.test(q) ? result('Garoua', assess('caution', 70)) : null),
    checkPoint: async (lat, lon) => ({ ...result('Your location', assess('boil', 48)), lat, lon }),
    verdictText: (c, lang) => `${c.result.name}: ${c.guide.word[lang]}`,
    forecastText: (c, lang) => (lang === 'fr' ? `Prévision ${c.result.name}` : `Forecast for ${c.result.name}`),
    listSites: () => [{ id: 'EDE-SAN', name: 'Sanaga', city: 'Edéa', level: 'boil' }],
    nearbyWaterPoints: async () => [{ name: 'Borehole', kind: 'water_well', km: 0.4, lat: 1, lon: 2 }],
    report: (r) => { reports.push(r); return { ref: `R-${reports.length}` }; },
    alerts: () => [],
  };
  return pub;
}
const texts = (r) => r.messages.map((m) => m.text).join('\n');

test('rules read short messages without a model', () => {
  assert.equal(ruleIntent('/start').intent, 'greeting');
  assert.equal(ruleIntent('DLA-WOU').intent, 'check_site');
  assert.equal(ruleIntent('3374#').intent, 'check_site');
  assert.deepEqual(ruleIntent('Garoua'), { intent: 'check_place', place: 'Garoua', lang: null });
  assert.equal(ruleIntent('Is the water in Edea safe to drink?').place, 'Edea');
  assert.equal(ruleIntent('Prévision pour demain').intent, 'forecast');
  assert.equal(ruleIntent('the water has a bad smell').report_kind, 'smell');
  assert.equal(ruleIntent('Why is the water in Edea bad, and will it get better this week?').intent, 'question');
});

test('assistant: place → verdict with buttons → how to use → forecast → report', async () => {
  const pub = fakePub(), a = createAssistant({ pub, llm: null, prefs: kv(), subs: kv(), log: { warn() {} } });
  let r = await a.handle('t:1', { text: 'Garoua' });
  assert.match(texts(r), /Garoua: Treat it before drinking/i);
  const actions = r.messages[0].buttons.flat().map((b) => b.action);
  for (const x of ['use', 'forecast', 'nearby', 'report', 'alerts']) assert.ok(actions.includes(x), x);
  r = await a.handle('t:1', { action: 'use' });
  assert.match(texts(r), /What can I use it for/);
  r = await a.handle('t:1', { action: 'forecast' });
  assert.match(texts(r), /Forecast for Garoua/);
  r = await a.handle('t:1', { action: 'kind:smell' });
  assert.equal(pub.reports.length, 1);
  assert.equal(pub.reports[0].kind, 'smell');
  assert.match(texts(r), /R-1/);
});

test('assistant: location, site code, French, alerts on and off', async () => {
  const pub = fakePub(), subs = kv(), a = createAssistant({ pub, llm: null, prefs: kv(), subs, log: { warn() {} } });
  let r = await a.handle('t:2', { location: { lat: 4.1, lon: 9.7 } });
  assert.match(texts(r), /Your location/);
  r = await a.handle('t:2', { text: 'EDE-SAN' });
  assert.match(texts(r), /Do not drink it/i);
  r = await a.handle('t:2', { text: "Comment utiliser l'eau ?" });
  assert.equal(r.lang, 'fr');
  await a.handle('t:2', { action: 'alerts' });
  assert.equal(subs.size(), 1);
  await a.handle('t:2', { action: 'alerts_off' });
  assert.equal(subs.size(), 0);
});

test('assistant: a model can route, but never files a report or invents a verdict', async () => {
  const pub = fakePub();
  const llm = { ready: true, model: 'fake', json: async () => ({ intent: 'report', place: 'Garoua', report_kind: 'illness' }), chat: async () => 'Treat the water first, then it is fine for your goats.' };
  const a = createAssistant({ pub, llm, prefs: kv(), subs: kv(), log: { warn() {} } });
  const r = await a.handle('t:3', { text: 'Is the water in Garoua okay for my goats?' });
  assert.equal(pub.reports.length, 0, 'a question must not become an illness report');
  assert.match(texts(r), /goats/);
  assert.match(texts(r), /Treat it before drinking/i, 'the verdict word comes from the engine');
});

test('every public feature is reachable as a command', () => {
  const a = createAssistant({ pub: fakePub(), llm: null, prefs: kv(), subs: kv() });
  const cmds = a.commands('en').map((c) => c.command);
  for (const f of FEATURES) assert.ok(cmds.includes(f.command), f.command);
});

// ------------------------------------------------------------------ Telegram
function fakeBot() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const method = url.split('/').pop(), body = JSON.parse(init.body || '{}');
    calls.push({ method, body });
    const result = method === 'getMe' ? { id: 1, username: 'JalMajiBot' } : method === 'getUpdates' ? [] : true;
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
  return { calls, fetchImpl };
}

test('telegram: text, location and buttons go through the same assistant', async () => {
  const { calls, fetchImpl } = fakeBot(), seen = [];
  const assistant = { handle: async (key, input) => { seen.push({ key, input }); return { lang: 'en', messages: [{ text: 'Verdict', buttons: [[{ label: 'How to use it', action: 'use' }]] }, { text: 'Near you', points: [{ lat: 1, lon: 2, title: 'Well' }] }] }; },
    commands: () => [{ command: 'check', description: 'Check' }] };
  const tg = createTelegram({ token: '123:abc', assistant, fetchImpl, log: { log() {}, warn() {}, error() {} } });
  await tg.onUpdate({ update_id: 1, message: { chat: { id: 42 }, text: 'Garoua' } });
  await tg.onUpdate({ update_id: 2, message: { chat: { id: 42 }, location: { latitude: 4.05, longitude: 9.7 } } });
  await tg.onUpdate({ update_id: 3, callback_query: { id: 'cb1', data: 'use', message: { chat: { id: 42 } } } });
  assert.deepEqual(seen.map((s) => s.input), [{ text: 'Garoua' }, { location: { lat: 4.05, lon: 9.7 } }, { action: 'use' }]);
  assert.ok(seen.every((s) => s.key === 'tg:42'));
  const sent = calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sent[0].body.reply_markup.inline_keyboard[0][0].callback_data, 'use');
  assert.ok(calls.some((c) => c.method === 'sendVenue' && c.body.title === 'Well'));
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery'));
  assert.match(tg.secret, /^[0-9a-f]{32}$/);
  assert.ok(!tg.secret.includes('123'), 'the webhook path never contains the token');
});
