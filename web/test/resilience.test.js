import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker, enqueue } from '../lib/saas/jobs.js';
import { createApp } from '../app.js';
import { loadConfig } from '../lib/core/config.js';
import { createDb } from '../lib/db/index.js';
import { freshDb, needsDb, platform } from './helpers.js';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (script, env, args = []) => { const c = spawn(process.execPath, [join(web, script), ...args], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, ...env } }); c.out = ''; c.stdout.on('data', (d) => { c.out += d; }); c.stderr.on('data', (d) => { c.out += d; }); return c; };

describe('failures', { ...needsDb, concurrency: 4 }, () => {
  test('database gone: clear 503, not ready, process alive', async () => {
    const db = createDb({ url: 'postgres://u:p@127.0.0.1:1/none', connectTimeoutMs: 300 }), cfg = loadConfig({ NODE_ENV: 'test', APP_SECRET: 'x'.repeat(40) });
    const s = createApp({ config: cfg, db, autoStart: false, llm: null, telegramToken: '' }).listen(0); await once(s, 'listening'); const b = `http://127.0.0.1:${s.address().port}`;
    const r = await fetch(`${b}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"a@example.org","password":"x"}' }), j = await r.json();
    assert.equal(r.status, 503); assert.equal(j.error.code, 'DATABASE_UNAVAILABLE'); assert.ok(r.headers.get('retry-after')); assert.doesNotMatch(JSON.stringify(j), /127\.0\.0\.1/);
    assert.equal((await fetch(`${b}/readyz`)).status, 503); assert.equal((await fetch(`${b}/healthz`)).status, 200); assert.equal((await fetch(`${b}/`)).status, 200);
    s.closeAllConnections(); s.close(); await db.close();
  });
  test('data sources gone: the site keeps its last verdict and the job is retried', async () => {
    let down = false; const { fakeFetch } = await import('./fake-sources.js'), ok = fakeFetch({ outbreak: false });
    const { createEngine } = await import('../lib/live.js');
    const engine = createEngine({ model: null, now: () => new Date('2026-12-07T09:00:00Z'), getJSON: async (u) => { if (down) throw new Error('offline'); return (await ok(u)).json(); } });
    const p = await platform({ engine }), o = await p.owner('src@example.org');
    const id = (await o.post('/api/v1/sites', { code: 'S-1', name: 'S', lat: 1, lon: 36, source_type: 'well' })).data.id; await p.drain();
    const before = (await o.get(`/api/v1/sites/${id}`)).data.status; assert.ok(before);
    down = true; await enqueue(p.db, 'assess-site', { org_id: o.org, site_id: id }); await p.drain();
    assert.deepEqual((await o.get(`/api/v1/sites/${id}`)).data.status, before);
    const j = await p.db.one("SELECT status, attempts, last_error FROM jobs WHERE kind = 'assess-site' AND status = 'queued'"); assert.equal(j.attempts, 1); assert.match(j.last_error, /data sources/);
    await p.close();
  });
  test('jobs: each runs once with many workers, and a dead worker\'s job comes back', async () => {
    const t = await freshDb(); await t.db.migrate(); const seen = [], mk = () => createWorker({ db: t.db, handlers: { n: async ({ i }) => { seen.push(i); } } }), w = [mk(), mk(), mk()];
    await Promise.all(Array.from({ length: 40 }, (_, i) => enqueue(t.db, 'n', { i })));
    await Promise.all(w.map(async (x) => { while (await x.runOne()); })); assert.equal(seen.length, 40); assert.equal(new Set(seen).size, 40);
    await t.db.query("INSERT INTO jobs (kind, payload, status, attempts, locked_until) VALUES ('n', '{\"i\":99}', 'running', 1, now() - interval '1 minute')"); await w[0].tick(); await w[0].runOne(); assert.equal(seen.at(-1), 99);
    await enqueue(t.db, 'n', { i: 1 }, { dedupe: 'k' }); await enqueue(t.db, 'n', { i: 1 }, { dedupe: 'k' }); assert.equal((await t.db.one("SELECT count(*)::int AS n FROM jobs WHERE status = 'queued'")).n, 1);
    await t.drop();
  });
  test('migrations: safe to run twice and at the same time; edited files are refused', async () => {
    const t = await freshDb(); const r = await Promise.all([t.db.migrate(), t.db.migrate()]); assert.equal(r.flat().length, 1); assert.deepEqual(await t.db.pendingMigrations(), []);
    await t.db.query("UPDATE schema_migrations SET sum = 'x'"); await assert.rejects(t.db.migrate(), /was edited/); await t.drop();
  });
  test('the server process: refuses bad settings, starts, reports ready and drains', async () => {
    const bad = run('server.js', { NODE_ENV: 'production' }); const [code] = await once(bad, 'exit'); assert.equal(code, 78); assert.match(bad.out, /DATABASE_URL/);
    const t = await freshDb(), env = { DATABASE_URL: t.url, PORT: '39471', PROCESS_ROLE: 'web', LLM_URL: 'off' };
    const mig = run('scripts/migrate.js', env); assert.equal((await once(mig, 'exit'))[0], 0, mig.out);
    const s = run('server.js', env); for (let i = 0; i < 100 && !s.out.includes('Aquora on'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await fetch('http://127.0.0.1:39471/readyz')).status, 200, s.out);
    s.kill('SIGTERM'); await once(s, 'exit'); if (process.platform !== 'win32') { assert.equal(s.exitCode, 0); assert.match(s.out, /bye/); }   // Windows has no SIGTERM
    await t.drop();
  });
});
