// A throwaway PostgreSQL database per test file. Set TEST_DATABASE_URL to a server where databases can be created.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { createApp } from '../app.js';
import { loadConfig } from '../lib/core/config.js';
import { createMetrics } from '../lib/core/metrics.js';
import { createDb } from '../lib/db/index.js';
import { createEngine, createFetcher } from '../lib/live.js';
import { fakeFetch, TODAY } from './fake-sources.js';

export const PG = process.env.TEST_DATABASE_URL;
if (!PG && process.env.CI) throw new Error('CI must set TEST_DATABASE_URL: the database tests may not be skipped');
export const needsDb = PG ? {} : { skip: 'set TEST_DATABASE_URL to run the database tests' };

export async function freshDb() {
  const name = `aquora_t_${randomBytes(5).toString('hex')}`, admin = new pg.Client(PG);
  await admin.connect(); await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(PG); url.pathname = `/${name}`;
  const db = createDb({ url: url.href, max: 8 });
  return { db, url: url.href, async drop() { await db.close(); await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await admin.end(); } };
}

const sitesFile = () => { const d = mkdtempSync(join(tmpdir(), 'aquora-')), f = join(d, 'sites.json');
  writeFileSync(f, JSON.stringify({ country: 'Cameroon', sites: [{ id: 'DLA-WOU', name: 'Wouri', city: 'Douala', region: 'Littoral', basin: 'Wouri', lat: 4.05, lon: 9.7, source_type: 'river', allocation_scenario: [{ name: 'Households', priority: 2, demand: 40 }] }] }));
  return { f, d }; };

/** The full platform on a real database, with fake public data sources and captured e-mail, SMS and webhooks. */
export async function platform({ env = {}, engine, billingFetch, fetchImpl } = {}) {
  const parse = (url) => loadConfig({ NODE_ENV: 'test', PUBLIC_URL: 'http://localhost:3000', DATABASE_URL: url, APP_SECRET: 'test-secret-test-secret-test-secret-1234', LOG_LEVEL: 'silent', ...env });
  parse(PG);   // a bad configuration fails here, before a database exists
  const pgdb = await freshDb(); await pgdb.db.migrate();
  const config = parse(pgdb.url);
  const mails = [], texts = [], hooks = []; let hookStatus = 200;
  const { f, d } = sitesFile(), metrics = createMetrics();
  const app = createApp({ config, db: pgdb.db, sitesPath: f, dataDir: d, autoStart: false, llm: null, telegramToken: '', metrics, billingFetch,
    engine: engine || createEngine({ model: null, getJSON: createFetcher({ fetchImpl: fetchImpl || fakeFetch({ outbreak: false }), retries: 0 }), now: () => TODAY }),
    mailer: { send: async (m) => { mails.push(m); } }, sms: { enabled: true, send: async (to, text) => { texts.push({ to, text }); } },
    postWebhook: async (url, body, headers) => { hooks.push({ url, body, headers }); return hookStatus; } });
  const server = app.listen(0); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { worker } = app.locals, db = pgdb.db;
  /** Run every due job now, including retries that would normally wait. */
  const drain = async ({ force = false } = {}) => { for (let i = 0; i < 200; i++) { if (force) await db.query("UPDATE jobs SET run_at = now() WHERE status = 'queued'"); if (!(await worker.runOne())) return; } throw new Error('jobs never finish'); };
  const client = () => {
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const r = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), redirect: 'manual' });
      const set = r.headers.getSetCookie().find((c) => c.startsWith('aquora_session=')); if (set) cookie = set.split(';')[0];
      const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, body: j, data: j?.data, code: j?.error?.code ?? j?.code, text, headers: r.headers, setCookie: set };
    };
    return { get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p, {}), get cookie() { return cookie; }, set cookie(c) { cookie = c; } };
  };
  const link = (email, kind) => { const m = mails.findLast((x) => x.to === email && x.text.includes(`#${kind}=`)); return m && new RegExp(`#${kind}=([\\w-]+)`).exec(m.text)[1]; };
  const PASS = 'correct horse battery staple';
  /** Sign up, confirm the address and sign in. */
  async function owner(email, org = 'Test Water Board', country = 'KE') {
    const c = client();
    await c.post('/api/v1/auth/signup', { email, password: PASS, name: 'Test Person', org_name: org, country, accept_terms: true }); await drain();
    await c.post('/api/v1/auth/verify', { token: link(email, 'verify') });
    const r = await c.post('/api/v1/auth/login', { email, password: PASS }); if (r.status !== 200) throw new Error(r.text);
    c.org = (await c.get('/api/v1/me')).data.organisation.id; c.email = email;
    return c;
  }
  const setPlan = (org, plan) => db.query("UPDATE organizations SET plan = $2, plan_status = 'active', billing_provider = 'invoice', current_period_end = now() + interval '1 year' WHERE id = $1", [org, plan]);
  return { app, base, db, config, metrics, worker, drain, client, owner, setPlan, link, mails, texts, hooks, PASS, url: pgdb.url, setHookStatus: (s) => { hookStatus = s; }, async close() { server.closeAllConnections(); await new Promise((r) => server.close(r)); await pgdb.drop(); } };
}
