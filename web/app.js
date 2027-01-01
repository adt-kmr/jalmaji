// Aquora web server: the landing page, the operations dashboard, the Field Kit and Community Alerts
// phone pages, plus a small JSON API. Plain Node + Express, no build step — it runs on a laptop in a
// district office or on a free cloud instance.
import express from 'express';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateReading, verdict } from './lib/assess.js';
import { createStore, createKV } from './lib/store.js';
import { createEngine, createFetcher } from './lib/live.js';
import { createPilot } from './lib/pilot.js';
import { loadModel } from './lib/xgb.js';
import { createIvr } from './lib/ivr.js';
import { createCommand } from './lib/command.js';
import { guidance } from './lib/guide.js';
import { createPublic } from './lib/public.js';
import { createLLM } from './lib/llm.js';
import { createAssistant } from './lib/assistant.js';
import { createTelegram } from './lib/telegram.js';
import { createOps } from './lib/ops/index.js';
import { loadConfig } from './lib/core/config.js';
import { asConsole, createLogger } from './lib/core/logger.js';
import { createMetrics } from './lib/core/metrics.js';
import { safeEqual } from './lib/core/crypto.js';
import { AppError, forbidden, unauthorized, unavailable } from './lib/core/errors.js';
import { bulkhead, rateLimiter, requestContext, sameOrigin, securityHeaders } from './lib/core/http.js';
import { pgKV, pgStore } from './lib/db/index.js';
import { createAuth } from './lib/saas/auth.js';
import { createBilling } from './lib/saas/billing.js';
import { createMailer, createSms } from './lib/saas/notify.js';
import { createService } from './lib/saas/service.js';
import { createWorker, enqueue } from './lib/saas/jobs.js';
import { COOKIE, createApi, readCookie } from './lib/saas/routes.js';
import { PLANS } from './lib/saas/plans.js';
import { STANDARDS } from './lib/saas/standards.js';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Wires the whole service together. With a database (opts.db) the tenant platform (/api/v1, /app) is on and all
 * state is shared; without one, only the public demo runs, on JSON files. Nothing starts in the background until
 * app.locals.start() (server.js) - or here, for the simple local set-up, unless autoStart is false.
 */
export function createApp(opts = {}) {
  const cfg = opts.config || loadConfig(), db = opts.db || null;
  const log = opts.log || createLogger({ level: cfg.NODE_ENV === 'test' || opts.autoStart === false ? 'silent' : cfg.LOG_LEVEL, env: cfg.NODE_ENV, role: cfg.PROCESS_ROLE }), con = asConsole(log);
  const metrics = opts.metrics || createMetrics();
  const sitesPath = resolve(opts.sitesPath || cfg.PILOT_SITES || join(here, '..', 'data', 'cameroon', 'pilot_sites.json'));
  const dataDir = resolve(opts.dataDir || cfg.DATA_DIR || join(here, 'data-runtime'));
  const mlUrl = (opts.mlUrl ?? cfg.ML_API_URL ?? '').replace(/\/$/, '');
  const store = (name) => (db ? pgStore(db, name) : createStore(dataDir, name));
  const kv = (name) => (db ? pgKV(db, name) : createKV(dataDir, name));
  const readings = store('field-readings'), reports = store('community-reports');
  // two lanes: people checking a place never wait behind the background refresh of the pilot sites
  const cacheDir = join(dataDir, 'cache');
  // the chemistry model is one of several signals: if its file is missing or damaged the service runs without it, and says so
  let model = null;
  if (cfg.chemistryAllowed) { try { model = opts.loadModel ? opts.loadModel() : loadModel(); } catch (e) { log.error({ err: e.message }, 'chemistry model not loaded: assessments run without it'); } }
  metrics.gauge('aquora_model_loaded', 'Chemistry model state: 1 loaded, 0 failed, -1 switched off by licence', function collect() { this.set(model ? 1 : cfg.chemistryAllowed ? 0 : -1); });
  const lane = (maxParallel) => opts.engine || createEngine({ model, metrics, who: cfg.whoAllowed, overpass: cfg.OVERPASS_URLS, getJSON: createFetcher({ cacheDir, maxParallel, metrics, openMeteoKey: cfg.OPEN_METEO_API_KEY }) });
  const direct = lane(6), background = lane(2);
  const busy = bulkhead(12, 60, () => unavailable('Many people are checking places right now, try again in a moment', 'BUSY'));
  const engine = { ...direct, assess: (...a) => busy(() => direct.assess(...a)) };
  const modelInfo = model ? { version: model.version, cv_by_location: model.metrics.cv_by_location, n_train_rows: model.metrics.n_train_rows, backend: model.metrics.backend, top_features: model.metrics.top_features } : null;
  const pilot = createPilot({ engine: background, sitesPath, dataDir, readings, modelInfo, log: con, shared: db ? pgKV(db, 'snapshot') : null });
  const sms = opts.sms || createSms(cfg), mailer = opts.mailer || createMailer(cfg, log);
  const ivr = createIvr({ pilot, engine, reports, sendSms: sms.enabled ? sms.send : null, ...(db ? { sessions: pgKV(db, 'ivr-sessions') } : {}) });
  const command = createCommand({ pilot, getJSON: background.getJSON, now: opts.now, overpass: cfg.OVERPASS_URLS });
  // the public service + conversational assistant shared by Telegram, the web chat and the voice agent
  const publicSvc = createPublic({ pilot, engine, reports });
  const llm = opts.llm !== undefined ? opts.llm : createLLM({ url: cfg.LLM_URL ?? (cfg.prod ? 'off' : undefined), model: cfg.LLM_MODEL, api: cfg.LLM_API, key: cfg.LLM_KEY, timeoutMs: cfg.LLM_TIMEOUT_MS, onResult: (outcome) => metrics.llm.inc({ outcome }) });
  const ops = createOps({ pilot, audit: store('ops-audit') });
  const prefs = kv('chat-users'), subs = kv('alert-subscriptions');
  const assistant = createAssistant({ pub: publicSvc, llm, prefs, subs, log: con });
  const tgToken = opts.telegramToken ?? cfg.TELEGRAM_BOT_TOKEN;
  const telegram = tgToken ? createTelegram({ token: tgToken, assistant, webhookUrl: opts.telegramWebhook ?? cfg.TELEGRAM_WEBHOOK_URL ?? null, fetchImpl: opts.telegramFetch, log: con }) : null;

  const auth = db && createAuth({ db, cfg, metrics });
  const service = db && createService({ db, engine: background, box: auth.box, sms, mailer, cfg, metrics, postWebhook: opts.postWebhook });
  const billing = db && createBilling({ db, cfg, log, fetchImpl: opts.billingFetch });
  const worker = db && createWorker({ db, log, metrics, concurrency: 4, handlers: {
    email: (p) => mailer.send(p), notify: service.notify, 'assess-site': service.assessSite,
    'schedule-assessments': service.scheduleAssessments, cleanup: service.cleanup,
    'pilot-refresh': async () => { await pilot.refresh(); await assistant.watch(); },
    'pilot-rescore': async ({ site_id }) => { await pilot.ready(); await pilot.rescore(site_id); },
  }, recurring: [{ kind: 'pilot-refresh', everyMs: 3 * 3600e3 }, { kind: 'schedule-assessments', everyMs: 15 * 60e3 }, { kind: 'cleanup', everyMs: 24 * 3600e3 }] });
  if (db) {
    metrics.gauge('aquora_jobs', 'Background jobs by status', async function collect() { try { this.reset(); for (const r of await db.rows("SELECT status, count(*)::int AS n FROM jobs WHERE status <> 'done' GROUP BY status")) this.set({ status: r.status }, r.n); } catch { /* the database metric shows it */ } }, ['status']);
    metrics.gauge('aquora_jobs_oldest_seconds', 'Age of the oldest job that is due', async function collect() { try { this.set((await db.one("SELECT COALESCE(EXTRACT(EPOCH FROM now() - min(run_at)), 0)::float AS s FROM jobs WHERE status = 'queued' AND run_at <= now()")).s); } catch { /* same */ } });
    metrics.gauge('aquora_db_pool', 'Database connections', function collect() { for (const [k, v] of Object.entries(db.stats())) this.set({ state: k }, v); }, ['state']);
    metrics.gauge('aquora_backup_age_seconds', 'Age of the last verified backup', async function collect() { try { const r = await db.one("SELECT EXTRACT(EPOCH FROM now() - updated_at)::float AS s FROM public_kv WHERE store = 'ops' AND key = 'last-backup'"); if (r) this.set(r.s); } catch { /* the alert fires when it is absent */ } });
  }
  metrics.gauge('aquora_pilot_snapshot_age_seconds', 'Age of the public pilot snapshot', function collect() { if (pilot.sites.length) this.set((Date.now() - Date.parse(pilot.summary().as_of)) / 1000); });

  const timers = [];
  function start() {
    const role = cfg.PROCESS_ROLE;
    if (!db) { pilot.start(); timers.push(setInterval(() => assistant.watch().catch((e) => con.warn(`alert watch: ${e.message}`)), 3 * 3600e3)); }
    else {
      if (role !== 'web') worker.start();
      const pull = () => pilot.pull().catch((e) => con.warn(`snapshot: ${e.message}`)); pull();
      timers.push(setInterval(pull, 60e3));
    }
    if (telegram && (role !== 'web' || !db)) telegram.start().catch((e) => con.error(`telegram: ${e.message}`));
    if (llm && role !== 'worker') llm.warmUp().then((ok) => con.info(ok ? `assistant model ready: ${llm.model}` : `assistant model not reachable (${llm.model}); chat uses the rule-based reader`));
    for (const t of timers) t.unref?.();
  }
  async function stop() {
    for (const t of timers) clearInterval(t);
    pilot.stop(); ops.stop(); telegram?.stop(); await worker?.stop();
    await Promise.all([readings, reports, prefs, subs].map((x) => x.flush()));
  }
  if (!db && opts.autoStart !== false) start();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.TRUST_PROXY_HOPS);
  app.set('query parser', 'simple');   // ?a[b]=c stays a plain key: no surprise objects
  app.use(requestContext({ log, metrics }), securityHeaders({ prod: cfg.prod }));

  // ------------------------------------------------------------------ health and metrics (for the platform, not the public)
  app.locals.draining = false;
  app.use((req, res, next) => { if (app.locals.draining) res.set('Connection', 'close'); next(); });
  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.get('/readyz', async (req, res) => {
    const checks = { draining: !app.locals.draining };
    if (db) { try { await db.one('SELECT 1'); checks.database = (await db.pendingMigrations()).length === 0; } catch { checks.database = false; } }
    if (worker && cfg.PROCESS_ROLE !== 'web') checks.worker = worker.healthy();
    const ok = Object.values(checks).every(Boolean);
    res.status(ok ? 200 : 503).json({ ok, checks });
  });
  app.get('/metrics', async (req, res, next) => {
    if (cfg.METRICS_TOKEN ? !safeEqual(req.get('authorization') || '', `Bearer ${cfg.METRICS_TOKEN}`) : cfg.prod) return next(unauthorized('Metrics need the METRICS_TOKEN'));
    res.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });

  // no request may hang for ever, whatever a dependency does
  app.use((req, res, next) => { const t = setTimeout(() => { if (!res.headersSent) next(unavailable('The request took too long, try again', 'TIMEOUT')); else res.end(); }, cfg.REQUEST_TIMEOUT_MS); t.unref(); res.on('close', () => clearTimeout(t)); next(); });
  app.use(sameOrigin(cfg.PUBLIC_URL));

  app.get('/api/v1/operator', (req, res) => res.json({ success: true, data: { name: cfg.OPERATOR_NAME || null, address: cfg.OPERATOR_ADDRESS || null, email: cfg.OPERATOR_EMAIL || null } }));
  if (db) app.use('/api/v1', createApi({ db, cfg, auth, service, billing, engine, pub: (fn) => fn() }));
  else {
    app.get('/api/v1/plans', (req, res) => res.json({ success: true, data: { plans: Object.entries(PLANS).map(([id, p]) => ({ id, ...p })), checkout: { stripe: false, razorpay: false } } }));
    app.get('/api/v1/standards', (req, res) => res.json({ success: true, data: STANDARDS }));
    app.use('/api/v1', (req, res, next) => next(unavailable('Accounts need a database: set DATABASE_URL', 'PLATFORM_DISABLED')));
  }
  app.use(express.json({ limit: '32kb' }));

  /** Aquora's own staff, for the simulation consoles and for reviewing public tests. */
  const isStaff = async (req) => !!auth && !!(await auth.session(readCookie(req, COOKIE(cfg.prod))))?.is_staff;
  const staffOnly = async (req, res, next) => { try { next(await isStaff(req) ? undefined : forbidden('Staff only')); } catch (e) { next(e); } };
  const simulation = (req, res, next) => (cfg.simulationAccess === 'public' ? next() : cfg.simulationAccess === 'off' ? next(new AppError(404, 'NOT_FOUND', 'Not found')) : staffOnly(req, res, next));
  // free text from the public can hold names or phone numbers: outside development only staff read it
  const openNotes = async (req) => !cfg.prod || isStaff(req);
  const PRIVATE = ['client_id', 'location', 'lat', 'lon', 'reviewed_by'];
  const publicRow = (r, notes) => Object.fromEntries(Object.entries(r).filter(([k]) => !PRIVATE.includes(k) && (notes || k !== 'note')));

  const limit = rateLimiter({ max: 30, message: 'Too many submissions, please wait a minute' });
  const readLimit = rateLimiter({ max: 60 });

  const brief = (s) => ({ id: s.id, name: s.name, city: s.city, region: s.region, basin: s.basin, lat: s.lat, lon: s.lon,
    source_type: s.source_type, population_served: s.population_served, score: s.score.score, level: s.score.level,
    public_level: guidance(s).kind === 'chemical' ? 'unsafe' : s.score.level });   // what the public is told: chemical water is never "boil"
  // pilot endpoints wait for the first live refresh (a few seconds after start), then serve the snapshot
  const live = (fn) => async (req, res, next) => {
    try { await pilot.ready(); } catch { return next(unavailable('Live data is loading, try again in a moment', 'LOADING')); }
    try { await fn(req, res, next); } catch (e) { next(e); }
  };
  const site = (id) => pilot.sites.find((s) => s.id === String(id).toUpperCase());
  const num = (v) => (v === undefined || v === '' ? NaN : Number(v));
  const upstream = (e) => (e.status ? e : new AppError(502, 'UPSTREAM_FAILED', 'A public data source did not answer, try again'));
  const wrap = (fn) => async (req, res, next) => { try { res.json(await fn(req)); } catch (e) { next(upstream(e)); } };

  app.get('/api/health', (req, res) => res.json({ ok: true, sites: pilot.sites.length, as_of: pilot.sites.length ? pilot.summary().as_of : null, ml_api: Boolean(mlUrl) }));
  app.get('/api/summary', live((req, res) => res.json(pilot.summary())));
  app.get('/api/sites', live((req, res) => res.json(pilot.sites.map(brief))));
  app.get('/api/sites/:id', live(async (req, res, next) => {
    const s = site(req.params.id);
    if (!s) return next(new AppError(404, 'NOT_FOUND', 'Unknown site'));
    const notes = await openNotes(req);
    res.json({ ...s, guide: guidance(s), community_readings: (await readings.list({ where: { site_id: s.id }, limit: 10 })).map((x) => publicRow(x, notes)) });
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
  app.get('/api/live/search', readLimit, wrap((req) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q.length < 2) throw Object.assign(new Error('Type at least 2 letters'), { status: 400 });
    return engine.search(q);
  }));
  app.get('/api/live/waterpoints', readLimit, wrap((req) => {
    const lat = num(req.query.lat), lon = num(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw Object.assign(new Error('Bad coordinates'), { status: 400 });
    return engine.waterPoints(lat, lon, Math.min(8000, Math.max(500, num(req.query.r) || 3000)));
  }));
  app.get('/api/live/world', readLimit, wrap(() => engine.world()));

  // Aquora by phone: the call simulator (JSON) and a real voice line (Africa's Talking voice XML)
  app.get('/api/ivr/codes', live((req, res) => res.json(ivr.keypadCodes())));
  app.post('/api/ivr', limit, live(async (req, res, next) => {
    const b = req.body || {}, lat = num(b.lat), lon = num(b.lon);
    try {
      res.json(await ivr.turn(/^[0-9a-f-]{36}$/.test(b.session || '') ? b.session : null, b.text ? { text: String(b.text) } : b.digits != null ? String(b.digits) : null,
        Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : {}));
    } catch (e) { next(upstream(e)); }
  }));
  // Africa's Talking does not sign its calls, so the address itself carries a secret: /api/ivr/voice/<IVR_WEBHOOK_SECRET>
  const voicePath = cfg.IVR_WEBHOOK_SECRET ? '/api/ivr/voice/:secret' : cfg.prod ? null : '/api/ivr/voice';
  if (voicePath) app.post(voicePath, (req, res, next) => (!cfg.IVR_WEBHOOK_SECRET || safeEqual(req.params.secret, cfg.IVR_WEBHOOK_SECRET) ? next() : next(forbidden())), express.urlencoded({ extended: false, limit: '8kb' }), async (req, res) => {
    try { await pilot.ready(); res.type('application/xml').send(await ivr.voiceXml({ sessionId: String(req.body.sessionId || ''), dtmfDigits: req.body.dtmfDigits ? String(req.body.dtmfDigits) : null, callerNumber: req.body.callerNumber ? String(req.body.callerNumber) : null })); }
    catch { res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, Aquora is not available right now.</Say></Response>'); }
  });

  // Aquora Command (administrator view): the agentic drone swarm. Drones and their readings are simulated;
  // the data the agents plan from is live. Nothing here is written to the real field records.
  app.use(['/api/command', '/api/ops'], simulation);
  app.get('/api/command/plan', live(async (req, res, next) => {
    const pads = String(req.query.pads || '').toUpperCase().split(',').filter((p) => /^[A-Z]{3}$/.test(p));
    try { res.json(await command.plan({ pads })); } catch (e) { next(upstream(e)); }
  }));
  app.post('/api/command/sample', limit, live(async (req, res, next) => {
    const b = req.body || {};
    try { res.json(await command.sample(String(b.site_id || '').toUpperCase(), b.drone_id ? String(b.drone_id).slice(0, 12) : null)); }
    catch (e) { next(upstream(e)); }
  }));
  app.get('/api/command/terrain', wrap(() => command.terrain()));
  app.get('/api/command/rivers', wrap(() => command.rivers()));

  // the conversational assistant: the web chat (/chat) and the voice agent call this; Telegram uses the same brain
  app.post('/api/assistant', limit, live(async (req, res, next) => {
    const b = req.body || {}, who = String(b.user || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (!who) return next(new AppError(400, 'VALIDATION_ERROR', 'Missing user id'));
    // the voice agent proves itself: its caller ids come from phone numbers, so nobody else may use that channel
    if (b.channel === 'voice' && (cfg.VOICE_AGENT_TOKEN ? !safeEqual(req.get('x-aquora-agent') || '', cfg.VOICE_AGENT_TOKEN) : cfg.prod)) return next(forbidden('Unknown voice agent'));
    const chan = b.channel === 'voice' ? 'voice' : 'web';
    const input = b.location && Number.isFinite(+b.location.lat) ? { location: { lat: +b.location.lat, lon: +b.location.lon } }
      : b.action ? { action: String(b.action).slice(0, 64) } : { text: String(b.text || '').slice(0, 500) };
    if (b.lang === 'en' || b.lang === 'fr') { const u = (await prefs.get(`${chan}:${who}`)) || {}; if (!u.lang) await prefs.set(`${chan}:${who}`, { ...u, lang: b.lang }); }
    res.json(await assistant.handle(`${chan}:${who}`, input));
  }));
  app.get('/api/assistant/features', (req, res) => res.json({ features: publicSvc.FEATURES, model: llm ? { api: llm.api, model: llm.model } : null, telegram: telegram ? (telegram.username || 'starting') : null }));
  app.get('/api/guide', live((req, res) => {   // the plain-language guidance for a pilot site
    const c = publicSvc.checkSite(String(req.query.site || ''));
    if (!c) return res.status(404).json({ error: 'Unknown site' });
    res.json(c.guide);
  }));
  if (telegram) app.post('/api/telegram/:secret', telegram.webhook);

  // Aquora Ops (administrator): the autonomous water-operations pipeline. Devices are simulated; site data is live.
  app.get('/api/ops/state', live((req, res) => res.json(ops.state(Number(req.query.since) || 0))));
  app.get('/api/ops/site/:id', live((req, res) => { const s = ops.site(String(req.params.id).toUpperCase()); return s ? res.json(s) : res.status(404).json({ error: 'Unknown site' }); }));
  app.post('/api/ops/control', limit, live((req, res) => res.json(ops.control(req.body || {}))));
  app.post('/api/ops/run', limit, live((req, res) => { ops.runNow(String(req.body?.site || 'all')); res.json(ops.state(Number(req.body?.since) || 0)); }));
  app.post('/api/ops/approve', limit, live((req, res) => {
    const b = req.body || {}, r = ops.approve(String(b.id || ''), b.decision === 'approve', String(b.by || 'operator').slice(0, 40));
    return r ? res.json(ops.state(Number(b.since) || 0)) : res.status(404).json({ error: 'No such approval' });
  }));
  app.get('/api/ops/report', live((req, res) => res.json(ops.report())));

  app.get('/api/field-readings', wrap(async (req) => {
    const site = req.query.site ? String(req.query.site).toUpperCase() : null, notes = await openNotes(req);
    return (await readings.list({ where: site ? { site_id: site } : {}, limit: 50 })).map((x) => publicRow(x, notes));
  }));
  // staff review of a public test: only a reviewed test may improve an official verdict (lib/pilot.js)
  app.post('/api/field-readings/:id/review', staffOnly, wrap(async (req) => {
    const status = req.body?.status;
    if (!['verified', 'rejected'].includes(status)) throw new AppError(400, 'VALIDATION_ERROR', 'status must be verified or rejected');
    const row = await readings.update(req.params.id, { status, reviewed_at: new Date().toISOString() });
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Unknown test');
    await rescore(row.site_id);
    return row;
  }));
  /** With a database the worker re-scores (one writer of the shared snapshot); without one, this process does. */
  const rescore = async (site_id) => (db ? enqueue(db, 'pilot-rescore', { site_id }, { dedupe: `pilot:${site_id}` }) : void pilot.rescore(site_id));
  const invalid = (m) => new AppError(400, 'VALIDATION_ERROR', m);
  app.post('/api/field-readings', limit, wrap(async (req) => {
    const v = validateReading(req.body);
    if (!v.ok) throw invalid(v.error);
    if (!pilot.has(v.value.site_id)) throw invalid('Unknown or missing site');
    const assessment = verdict(v.value.readings);
    const row = await readings.add({ ...v.value, assessment, source: 'field-kit', status: 'unreviewed' });
    if (!row.duplicate) await rescore(v.value.site_id);   // the live verdict picks up the new test straight away
    req.res.status(201);
    return row;
  }));

  app.get('/api/community-reports', wrap(async (req) => { const notes = await openNotes(req); return (await reports.list({ limit: 50 })).map((x) => publicRow(x, notes)); }));
  app.post('/api/community-reports', limit, wrap(async (req) => {
    const b = req.body || {};
    const site = String(b.site_id || '').toUpperCase();
    const kinds = ['smell', 'colour', 'illness', 'broken', 'dry', 'other'];
    if (!pilot.has(site)) throw invalid('Unknown or missing site');
    if (!kinds.includes(b.kind)) throw invalid('Choose what you noticed');
    const note = String(b.note || '').slice(0, 500);
    req.res.status(201);
    return reports.add({ site_id: site, kind: b.kind, note });
  }));

  // Optional pass-through to the Python intelligence API (FastAPI) when it is running.
  app.all('/api/ml/*', limit, (req, res, next) => (cfg.prod ? staffOnly(req, res, next) : next()), async (req, res) => {
    if (!mlUrl) return res.status(503).json({ error: 'ML API not configured (set ML_API_URL)' });
    const path = req.params[0];
    if (!/^(v1\/[a-z/0-9-]+|health)$/i.test(path)) return res.status(400).json({ error: 'Bad path' });
    try {
      const r = await fetch(`${mlUrl}/${path}`, { method: req.method, headers: { 'content-type': 'application/json', 'x-request-id': req.id, ...(cfg.ML_API_KEY ? { 'x-api-key': cfg.ML_API_KEY } : {}) },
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
  // the simulated consoles: staff sign in first (a page cannot show what its API will refuse)
  if (cfg.simulationAccess !== 'public') app.get(['/ops', '/command'], async (req, res, next) => { try { if (cfg.simulationAccess === 'staff' && await isStaff(req)) next(); else res.redirect(302, '/app'); } catch (e) { next(e); } });
  app.get('/ops.html', (req, res) => res.redirect(301, '/ops')); app.get('/command.html', (req, res) => res.redirect(301, '/command'));
  for (const [route, file] of [['/app', 'app.html'], ['/pricing', 'pricing.html'], ['/terms', 'terms.html'], ['/dashboard', 'dashboard.html'], ['/field', 'field.html'], ['/alerts', 'alerts.html'], ['/lab', 'lab.html'], ['/privacy', 'privacy.html'], ['/explore', 'explore.html'], ['/call', 'call.html'], ['/command', 'command.html'], ['/chat', 'chat.html'], ['/ops', 'ops.html']]) {
    app.get(route, (req, res) => res.sendFile(join(pub, file)));
  }
  app.use(express.static(pub, { extensions: ['html'], maxAge: cfg.prod ? '1h' : 0 }));
  app.use('/api', (req, res, next) => next(new AppError(404, 'NOT_FOUND', 'Not found')));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let e = err;
    if (err.type === 'entity.parse.failed') e = new AppError(400, 'VALIDATION_ERROR', 'Invalid body');
    else if (err.type === 'entity.too.large') e = new AppError(req.baseUrl || req.path.startsWith('/api/v1') ? 413 : 400, 'TOO_LARGE', 'Invalid body');
    else if (['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', '57P01', '57P03', '53300'].includes(err.code) || /timeout exceeded when trying to connect|Connection terminated/.test(err.message || '')) { log.error({ request_id: req.id, err: err.message }, 'database unavailable'); e = unavailable('The service is temporarily unavailable, try again in a moment', 'DATABASE_UNAVAILABLE'); res.set('Retry-After', '10'); }
    else if (!(err instanceof AppError)) {
      const status = err.status || err.statusCode;
      if (status >= 400 && status < 500) e = new AppError(status, status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', status === 404 ? 'Not found' : 'Bad request');
      else if (status === 503) e = unavailable(err.message);
      else { log.error({ request_id: req.id, err: { message: err.message, code: err.code, stack: err.stack } }, 'unhandled error'); e = new AppError(500, 'INTERNAL', 'Server error'); }
    }
    res.locals.code = e.code; res.status(e.status);
    if (req.originalUrl.startsWith('/api/v1')) return res.json({ success: false, error: { code: e.code, message: e.message, details: e.details || [], request_id: req.id } });
    if (!req.path.startsWith('/api') && req.accepts(['html', 'json']) === 'html') return res.type('text/plain').send(e.status === 404 ? 'Not found' : e.message);
    res.json({ error: e.message, code: e.code, request_id: req.id });   // the original public API: `error` stays a plain string
  });
  Object.assign(app.locals, { start, stop, worker, service, auth, metrics, log, cfg, flush: () => Promise.all([readings, reports, prefs, subs].map((x) => x.flush())) });
  app.locals.assistant = assistant;
  app.locals.llm = llm;
  app.locals.ops = ops;
  app.locals.telegram = telegram;
  app.locals.pilot = pilot;
  return app;
}
