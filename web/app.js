// JalMaji web server: the landing page, the operations dashboard, the Field Kit and Community Alerts
// phone pages, plus a small JSON API. Plain Node + Express, no build step — it runs on a laptop in a
// district office or on a free cloud instance.
import express from 'express';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateReading, verdict } from './lib/assess.js';
import { createStore } from './lib/store.js';
import { createEngine, createFetcher } from './lib/live.js';
import { createPilot } from './lib/pilot.js';
import { loadModel } from './lib/xgb.js';
import { createIvr } from './lib/ivr.js';
import { createCommand } from './lib/command.js';
import { createKV } from './lib/store.js';
import { guidance } from './lib/guide.js';
import { createPublic } from './lib/public.js';
import { createLLM } from './lib/llm.js';
import { createAssistant } from './lib/assistant.js';
import { createTelegram } from './lib/telegram.js';
import { createOps } from './lib/ops/index.js';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp(opts = {}) {
  const sitesPath = resolve(opts.sitesPath || process.env.PILOT_SITES || join(here, '..', 'data', 'cameroon', 'pilot_sites.json'));
  const dataDir = resolve(opts.dataDir || process.env.DATA_DIR || join(here, 'data-runtime'));
  const mlUrl = (opts.mlUrl ?? process.env.ML_API_URL ?? '').replace(/\/$/, '');
  const readings = createStore(dataDir, 'field-readings');
  const reports = createStore(dataDir, 'community-reports');
  // two lanes: people checking a place never wait behind the background refresh of the pilot sites
  const cacheDir = join(dataDir, 'cache');
  const engine = opts.engine || createEngine({ getJSON: createFetcher({ cacheDir, maxParallel: 6 }) });
  const background = opts.engine || createEngine({ getJSON: createFetcher({ cacheDir, maxParallel: 2 }) });
  const model = loadModel();
  const modelInfo = { cv_by_location: model.metrics.cv_by_location, n_train_rows: model.metrics.n_train_rows, backend: model.metrics.backend, top_features: model.metrics.top_features };
  const pilot = createPilot({ engine: background, sitesPath, dataDir, readings, modelInfo });
  if (opts.autoStart !== false) pilot.start();
  const ivr = createIvr({ pilot, engine, reports });
  const command = createCommand({ pilot, getJSON: (opts.engine || background).getJSON, now: opts.now });
  // the public service + conversational assistant shared by Telegram, the web chat and the voice agent
  const publicSvc = createPublic({ pilot, engine, reports });
  const llm = opts.llm !== undefined ? opts.llm : createLLM();
  if (llm && opts.autoStart !== false) llm.warmUp().then((ok) => console.log(ok ? `assistant model ready: ${llm.model}` : `assistant model not reachable (${llm.model}); chat uses the rule-based reader`));
  const ops = createOps({ pilot, audit: createStore(dataDir, 'ops-audit') });
  const prefs = createKV(dataDir, 'chat-users'), subs = createKV(dataDir, 'alert-subscriptions');
  const assistant = createAssistant({ pub: publicSvc, llm, prefs, subs });
  const tgToken = opts.telegramToken ?? process.env.TELEGRAM_BOT_TOKEN;
  const telegram = tgToken ? createTelegram({ token: tgToken, assistant, webhookUrl: opts.telegramWebhook ?? process.env.TELEGRAM_WEBHOOK_URL ?? null, fetchImpl: opts.telegramFetch }) : null;
  if (telegram && opts.autoStart !== false) telegram.start().catch((e) => console.error(`telegram: ${e.message}`));
  if (opts.autoStart !== false) { const w = setInterval(() => assistant.watch().catch(() => {}), 3 * 3600e3); w.unref?.(); }

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '32kb' }));

  // very small per-IP rate limit for the write endpoints (protects the JSON store on a public demo)
  const hits = new Map();
  const limit = (req, res, next) => {
    const k = req.ip, now = Date.now(), w = hits.get(k)?.filter((t) => now - t < 60_000) || [];
    if (w.length >= 30) return res.status(429).json({ error: 'Too many submissions, please wait a minute' });
    w.push(now); hits.set(k, w); next();
  };

  const brief = (s) => ({ id: s.id, name: s.name, city: s.city, region: s.region, basin: s.basin, lat: s.lat, lon: s.lon,
    source_type: s.source_type, population_served: s.population_served, score: s.score.score, level: s.score.level,
    public_level: guidance(s).kind === 'chemical' ? 'unsafe' : s.score.level });   // what the public is told: chemical water is never "boil"
  // pilot endpoints wait for the first live refresh (a few seconds after start), then serve the snapshot
  const live = (fn) => async (req, res) => {
    try { await pilot.ready(); } catch { return res.status(503).json({ error: 'Live data is loading, try again in a moment' }); }
    fn(req, res);
  };
  const site = (id) => pilot.sites.find((s) => s.id === String(id).toUpperCase());
  const num = (v) => (v === undefined || v === '' ? NaN : Number(v));
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (e) { res.status(e.status || 502).json({ error: e.status ? e.message : 'A public data source did not answer, try again' }); }
  };

  app.get('/api/health', (req, res) => res.json({ ok: true, sites: pilot.sites.length, as_of: pilot.sites.length ? pilot.summary().as_of : null, ml_api: Boolean(mlUrl) }));
  app.get('/api/summary', live((req, res) => res.json(pilot.summary())));
  app.get('/api/sites', live((req, res) => res.json(pilot.sites.map(brief))));
  app.get('/api/sites/:id', live((req, res) => {
    const s = site(req.params.id);
    if (!s) return res.status(404).json({ error: 'Unknown site' });
    res.json({ ...s, guide: guidance(s), community_readings: readings.list((r) => r.site_id === s.id, 10) });
  }));
  app.get('/api/alerts', live((req, res) => res.json(pilot.alerts(req.query.lang === 'fr' ? 'fr' : 'en'))));

  // anywhere on Earth: the same pipeline on demand
  app.get('/api/live/point', limit, wrap(async (req) => { const r = await engine.assess(num(req.query.lat), num(req.query.lon), { name: req.query.name ? String(req.query.name).slice(0, 80) : null }); return { ...r, guide: guidance(r) }; }));
  // the same, streamed: each public source reports the moment it answers (Server-Sent Events)
  app.get('/api/live/stream', limit, async (req, res) => {
    const lat = num(req.query.lat), lon = num(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return res.status(400).json({ error: 'Bad coordinates' });
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders?.();
    let open = true; req.on('close', () => { open = false; });
    const send = (ev, data) => { if (open) res.write(`event: ${ev}
data: ${JSON.stringify(data)}

`); };
    try {
      const result = await engine.assess(lat, lon, { name: req.query.name ? String(req.query.name).slice(0, 80) : null, sourceType: ['river', 'lake', 'spring', 'well', 'tap'].includes(req.query.src) ? req.query.src : null,
        onEvent: (e) => send(e.type, e) });
      send('result', { ...result, guide: guidance(result) });
    } catch (e) { send('failure', { error: e.status ? e.message : 'A public data source did not answer, try again' }); }
    res.end();
  });
  app.get('/api/live/search', wrap((req) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q.length < 2) throw Object.assign(new Error('Type at least 2 letters'), { status: 400 });
    return engine.search(q);
  }));
  app.get('/api/live/waterpoints', wrap((req) => {
    const lat = num(req.query.lat), lon = num(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw Object.assign(new Error('Bad coordinates'), { status: 400 });
    return engine.waterPoints(lat, lon, Math.min(8000, Math.max(500, num(req.query.r) || 3000)));
  }));
  app.get('/api/live/world', wrap(() => engine.world()));

  // JalMaji by phone: the call simulator (JSON) and a real voice line (Africa's Talking voice XML)
  app.get('/api/ivr/codes', live((req, res) => res.json(ivr.keypadCodes())));
  app.post('/api/ivr', limit, async (req, res) => {
    try { await pilot.ready(); } catch { return res.status(503).json({ error: 'Live data is loading, try again in a moment' }); }
    const b = req.body || {}, lat = num(b.lat), lon = num(b.lon);
    try {
      res.json(await ivr.turn(b.session ? String(b.session) : null, b.text ? { text: String(b.text) } : b.digits != null ? String(b.digits) : null,
        Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : {}));
    } catch { res.status(502).json({ error: 'A public data source did not answer, try again' }); }
  });
  app.post('/api/ivr/voice', express.urlencoded({ extended: false, limit: '8kb' }), async (req, res) => {
    try { await pilot.ready(); res.type('application/xml').send(await ivr.voiceXml({ sessionId: String(req.body.sessionId || ''), dtmfDigits: req.body.dtmfDigits ? String(req.body.dtmfDigits) : null })); }
    catch { res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, JalMaji is not available right now.</Say></Response>'); }
  });

  // JalMaji Command (administrator view): the agentic drone swarm. Drones and their readings are simulated;
  // the data the agents plan from is live. Nothing here is written to the real field records.
  app.get('/api/command/plan', live(async (req, res) => {
    const pads = String(req.query.pads || '').toUpperCase().split(',').filter((p) => /^[A-Z]{3}$/.test(p));
    try { res.json(await command.plan({ pads })); } catch (e) { res.status(502).json({ error: 'Planning failed: ' + e.message }); }
  }));
  app.post('/api/command/sample', limit, live(async (req, res) => {
    const b = req.body || {};
    try { res.json(await command.sample(String(b.site_id || '').toUpperCase(), b.drone_id ? String(b.drone_id).slice(0, 12) : null)); }
    catch (e) { res.status(e.status || 502).json({ error: e.status ? e.message : 'Analysis failed' }); }
  }));
  app.get('/api/command/terrain', wrap(() => command.terrain()));
  app.get('/api/command/rivers', wrap(() => command.rivers()));

  // the conversational assistant: the web chat (/chat) and the voice agent call this; Telegram uses the same brain
  app.post('/api/assistant', limit, live(async (req, res) => {
    const b = req.body || {}, who = String(b.user || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (!who) return res.status(400).json({ error: 'Missing user id' });
    const chan = b.channel === 'voice' ? 'voice' : 'web';
    const input = b.location && Number.isFinite(+b.location.lat) ? { location: { lat: +b.location.lat, lon: +b.location.lon } }
      : b.action ? { action: String(b.action).slice(0, 64) } : { text: String(b.text || '').slice(0, 500) };
    if (b.lang === 'en' || b.lang === 'fr') { const u = prefs.get(`${chan}:${who}`) || {}; if (!u.lang) prefs.set(`${chan}:${who}`, { ...u, lang: b.lang }); }
    res.json(await assistant.handle(`${chan}:${who}`, input));
  }));
  app.get('/api/assistant/features', (req, res) => res.json({ features: publicSvc.FEATURES, model: llm ? { api: llm.api, model: llm.model } : null, telegram: telegram ? (telegram.username || 'starting') : null }));
  app.get('/api/guide', live((req, res) => {   // the plain-language guidance for a pilot site
    const c = publicSvc.checkSite(String(req.query.site || ''));
    if (!c) return res.status(404).json({ error: 'Unknown site' });
    res.json(c.guide);
  }));
  if (telegram) app.post('/api/telegram/:secret', telegram.webhook);

  // JalMaji Ops (administrator): the autonomous water-operations pipeline. Devices are simulated; site data is live.
  app.get('/api/ops/state', live((req, res) => res.json(ops.state(Number(req.query.since) || 0))));
  app.get('/api/ops/site/:id', live((req, res) => { const s = ops.site(String(req.params.id).toUpperCase()); return s ? res.json(s) : res.status(404).json({ error: 'Unknown site' }); }));
  app.post('/api/ops/control', limit, live((req, res) => res.json(ops.control(req.body || {}))));
  app.post('/api/ops/run', limit, live((req, res) => { ops.runNow(String(req.body?.site || 'all')); res.json(ops.state(Number(req.body?.since) || 0)); }));
  app.post('/api/ops/approve', limit, live((req, res) => {
    const b = req.body || {}, r = ops.approve(String(b.id || ''), b.decision === 'approve', String(b.by || 'operator').slice(0, 40));
    return r ? res.json(ops.state(Number(b.since) || 0)) : res.status(404).json({ error: 'No such approval' });
  }));
  app.get('/api/ops/report', live((req, res) => res.json(ops.report())));

  app.get('/api/field-readings', (req, res) => {
    const site = req.query.site ? String(req.query.site).toUpperCase() : null;
    res.json(readings.list((r) => !site || r.site_id === site, 50));
  });
  app.post('/api/field-readings', limit, (req, res) => {
    const v = validateReading(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    if (!pilot.has(v.value.site_id)) return res.status(400).json({ error: 'Unknown or missing site' });
    const assessment = verdict(v.value.readings);
    const row = readings.add({ ...v.value, assessment, source: 'field-kit' });
    pilot.rescore(v.value.site_id);   // the live verdict picks up the new test straight away
    res.status(201).json(row);
  });

  app.get('/api/community-reports', (req, res) => res.json(reports.list(() => true, 50)));
  app.post('/api/community-reports', limit, (req, res) => {
    const b = req.body || {};
    const site = String(b.site_id || '').toUpperCase();
    const kinds = ['smell', 'colour', 'illness', 'broken', 'dry', 'other'];
    if (!pilot.has(site)) return res.status(400).json({ error: 'Unknown or missing site' });
    if (!kinds.includes(b.kind)) return res.status(400).json({ error: 'Choose what you noticed' });
    const note = String(b.note || '').slice(0, 500);
    res.status(201).json(reports.add({ site_id: site, kind: b.kind, note }));
  });

  // Optional pass-through to the Python intelligence API (FastAPI) when it is running.
  app.all('/api/ml/*', async (req, res) => {
    if (!mlUrl) return res.status(503).json({ error: 'ML API not configured (set ML_API_URL)' });
    const path = req.params[0];
    if (!/^(v1\/[a-z/0-9-]+|health)$/i.test(path)) return res.status(400).json({ error: 'Bad path' });
    try {
      const r = await fetch(`${mlUrl}/${path}`, { method: req.method, headers: { 'content-type': 'application/json' },
        body: req.method === 'GET' ? undefined : JSON.stringify(req.body), signal: AbortSignal.timeout(15000) });
      res.status(r.status).type('application/json').send(await r.text());
    } catch { res.status(502).json({ error: 'ML API unreachable' }); }
  });

  const pub = join(here, 'public');
  // the same assessment rules run on the server and, offline, in the Field Kit
  app.get('/lib/assess.js', (req, res) => res.type('text/javascript').sendFile(join(here, 'lib', 'assess.js')));
  // front-end libraries and fonts, served from node_modules so the CSP can stay 'self'-only (no CDNs)
  const nm = join(here, 'node_modules');
  const vendor = { maxAge: '7d', fallthrough: false };
  app.use('/vendor/three', express.static(join(nm, 'three', 'build'), vendor));
  app.get('/vendor/anime.js', (req, res) => res.type('text/javascript').sendFile(join(nm, 'animejs', 'dist', 'bundles', 'anime.esm.min.js')));
  app.use('/vendor/topojson', express.static(join(nm, 'topojson-client', 'src'), vendor));
  for (const f of ['countries-110m.json', 'countries-50m.json']) app.get(`/vendor/world/${f}`, (req, res) => res.set('Cache-Control', 'public, max-age=604800').sendFile(join(nm, 'world-atlas', f)));
  app.use('/vendor/fonts/fraunces', express.static(join(nm, '@fontsource-variable', 'fraunces'), vendor));
  app.use('/vendor/fonts/dm-sans', express.static(join(nm, '@fontsource-variable', 'dm-sans'), vendor));
  for (const [route, file] of [['/dashboard', 'dashboard.html'], ['/field', 'field.html'], ['/alerts', 'alerts.html'], ['/lab', 'lab.html'], ['/privacy', 'privacy.html'], ['/explore', 'explore.html'], ['/call', 'call.html'], ['/command', 'command.html'], ['/chat', 'chat.html'], ['/ops', 'ops.html']]) {
    app.get(route, (req, res) => res.sendFile(join(pub, file)));
  }
  app.use(express.static(pub, { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return res.status(400).json({ error: 'Invalid body' });
    if (err.status === 404 || err.statusCode === 404) return res.status(404).type('text/plain').send('Not found');
    console.error(err); res.status(500).json({ error: 'Server error' });
  });
  app.locals.flush = () => Promise.all([readings.flush(), reports.flush(), prefs.flush(), subs.flush()]);
  app.locals.assistant = assistant;
  app.locals.llm = llm;
  app.locals.ops = ops;
  app.locals.telegram = telegram;
  app.locals.pilot = pilot;
  return app;
}
