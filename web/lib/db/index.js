// PostgreSQL access: a bounded pool, timeouts on everything, transactions with safe retries, migrations.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const RETRY = new Set(['40001', '40P01']);   // serialization failure, deadlock: the whole transaction is safe to run again
const DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export function createDb({ url, ssl = 'disable', max = 10, statementTimeoutMs = 10000, connectTimeoutMs = 5000, log, metrics }) {
  const pool = new pg.Pool({ connectionString: url, max, connectionTimeoutMillis: connectTimeoutMs, idleTimeoutMillis: 30000, statement_timeout: statementTimeoutMs,
    idle_in_transaction_session_timeout: 30000, application_name: 'aquora', ssl: ssl === 'disable' ? undefined : { rejectUnauthorized: ssl === 'verify' } });
  pool.on('error', (e) => log?.error({ err: e.message }, 'idle database connection failed'));

  const timed = (c) => async (text, params) => {
    const end = metrics?.db.startTimer();
    try { const r = await c.query(text, params); end?.({ outcome: 'ok' }); return r; } catch (e) { end?.({ outcome: 'error' }); throw e; }
  };
  const run = timed(pool);
  const helpers = (q) => ({
    query: q,
    rows: async (t, p) => (await q(t, p)).rows,
    one: async (t, p) => (await q(t, p)).rows[0] || null,
  });

  /** Run fn(tx) in a transaction: committed if it resolves, rolled back if it throws. Deadlocks are retried. */
  async function tx(fn, tries = 3) {
    for (let i = 1; ; i++) {
      const c = await pool.connect();
      let broken = null;
      try {
        await c.query('BEGIN');
        const out = await fn(helpers(timed(c)));
        await c.query('COMMIT');
        return out;
      } catch (e) {
        await c.query('ROLLBACK').catch((x) => { broken = x; });
        if (!RETRY.has(e.code) || i >= tries) throw e;
      } finally { c.release(broken || undefined); }
      await new Promise((r) => setTimeout(r, 20 * 2 ** i * (0.5 + Math.random())));
    }
  }

  const migrationFiles = () => readdirSync(DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort().map((f) => {
    const sql = readFileSync(join(DIR, f), 'utf8').replace(/\r\n/g, '\n');
    return { name: f, sql, sum: createHash('sha256').update(sql).digest('hex') };
  });

  /** Apply pending migrations in order, one transaction each, one process at a time. A changed old file is refused. */
  async function migrate() {
    const c = await pool.connect(), applied = [];
    try {
      await c.query("SET statement_timeout = '10min'");
      await c.query('SELECT pg_advisory_lock(727001)');
      await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, sum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
      const have = new Map((await c.query('SELECT name, sum FROM schema_migrations')).rows.map((r) => [r.name, r.sum]));
      for (const m of migrationFiles()) {
        if (have.has(m.name)) { if (have.get(m.name) !== m.sum) throw new Error(`migration ${m.name} was edited after it was applied; add a new migration instead`); continue; }
        try { await c.query('BEGIN'); await c.query(m.sql); await c.query('INSERT INTO schema_migrations (name, sum) VALUES ($1, $2)', [m.name, m.sum]); await c.query('COMMIT'); applied.push(m.name); }
        catch (e) { await c.query('ROLLBACK').catch(() => {}); throw new Error(`migration ${m.name} failed: ${e.message}`, { cause: e }); }
      }
      return applied;
    } finally { c.release(true); }   // closing the connection drops the lock and the timeout
  }
  async function pendingMigrations() {
    const t = (await run("SELECT to_regclass('schema_migrations') AS t")).rows[0].t;
    const have = new Set(t ? (await run('SELECT name FROM schema_migrations')).rows.map((r) => r.name) : []);
    return migrationFiles().map((m) => m.name).filter((n) => !have.has(n));
  }

  return { ...helpers(run), tx, migrate, pendingMigrations, close: () => pool.end(), stats: () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }) };
}

/** The record store (lib/store.js interface) on PostgreSQL, shared by every instance. */
export function pgStore(db, store) {
  const flat = (r) => ({ id: r.id, created_at: r.created_at.toISOString(), ...r.data });
  return {
    async list({ where = {}, limit = 100 } = {}) {
      return (await db.rows('SELECT id, created_at, data FROM public_records WHERE store = $1 AND data @> $2 ORDER BY created_at DESC, id LIMIT $3', [store, where, Math.min(limit, 500)])).map(flat);
    },
    async get(id) { const r = await db.one('SELECT id, created_at, data FROM public_records WHERE store = $1 AND id::text = $2', [store, String(id)]); return r && flat(r); },
    async add(rec) {
      const r = await db.one(`INSERT INTO public_records (id, store, data, created_at) VALUES (gen_random_uuid(), $1, $2, now())
        ON CONFLICT (store, (data->>'client_id')) WHERE data ? 'client_id' DO NOTHING RETURNING id, created_at, data`, [store, rec]);
      if (r) return flat(r);
      return { ...flat(await db.one("SELECT id, created_at, data FROM public_records WHERE store = $1 AND data->>'client_id' = $2", [store, rec.client_id])), duplicate: true };
    },
    async update(id, patch) { const r = await db.one('UPDATE public_records SET data = data || $3 WHERE store = $1 AND id::text = $2 RETURNING id, created_at, data', [store, String(id), patch]); return r && flat(r); },
    flush: async () => {},
  };
}

export function pgKV(db, store) {
  return {
    async get(k) { return (await db.one('SELECT value FROM public_kv WHERE store = $1 AND key = $2', [store, String(k)]))?.value; },
    async set(k, v) { await db.query('INSERT INTO public_kv (store, key, value) VALUES ($1, $2, $3) ON CONFLICT (store, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [store, String(k), JSON.stringify(v)]); return v; },
    async delete(k) { return (await db.query('DELETE FROM public_kv WHERE store = $1 AND key = $2', [store, String(k)])).rowCount > 0; },
    async entries() { return (await db.rows('SELECT key, value FROM public_kv WHERE store = $1 ORDER BY key', [store])).map((r) => [r.key, r.value]); },
    flush: async () => {},
  };
}
