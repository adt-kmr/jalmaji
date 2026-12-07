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
    source_type: s.source_type, population_served: s.population_served, score: s.score.score, level: s.score.level });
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
    res.json({ ...s, community_readings: readings.list((r) => r.site_id === s.id, 10) });
  }));
  app.get('/api/alerts', live((req, res) => res.json(pilot.alerts(req.query.lang === 'fr' ? 'fr' : 'en'))));

