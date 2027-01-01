// Process entry point: validate configuration, connect, serve, and shut down without dropping work.
//   node server.js            PROCESS_ROLE = all (default) | web | worker
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './lib/core/config.js';
import { createLogger } from './lib/core/logger.js';
import { createMetrics } from './lib/core/metrics.js';
import { createDb } from './lib/db/index.js';

let cfg;
try { cfg = loadConfig(); } catch (e) { if (!(e instanceof ConfigError)) throw e; console.error(e.message); process.exit(78); }
const log = createLogger({ level: cfg.LOG_LEVEL, env: cfg.NODE_ENV, role: cfg.PROCESS_ROLE });
const metrics = createMetrics({ defaults: true });
const db = cfg.DATABASE_URL ? createDb({ url: cfg.DATABASE_URL, ssl: cfg.DATABASE_SSL, max: cfg.DB_POOL_MAX, statementTimeoutMs: cfg.DB_STATEMENT_TIMEOUT_MS, connectTimeoutMs: cfg.DB_CONNECT_TIMEOUT_MS, log, metrics }) : null;

if (db) {
  // production runs migrations as their own deploy step (scripts/migrate.js); a server never starts on an old schema
  const pending = await db.pendingMigrations().catch((e) => { log.fatal({ err: e.message }, 'cannot reach the database'); process.exit(1); });
  if (pending.length && cfg.prod) { log.fatal({ pending }, 'database schema is behind: run node scripts/migrate.js'); process.exit(1); }
  if (pending.length) log.info({ applied: await db.migrate() }, 'migrations applied');
}

const app = createApp({ config: cfg, db, log, metrics });
const server = app.listen(cfg.PORT, () => { log.info({ port: cfg.PORT, platform: !!db, commercial: cfg.commercial, chemistry_model: cfg.chemistryAllowed, who_data: cfg.whoAllowed }, `Aquora on ${cfg.PUBLIC_URL}`); if (db) app.locals.start(); });
server.requestTimeout = 30_000; server.headersTimeout = 20_000; server.keepAliveTimeout = 65_000;
server.on('error', (e) => { log.fatal({ err: e.message }, 'cannot listen'); process.exit(1); });

let stopping = false;
async function shutdown(signal, code = 0) {
  if (stopping) return; stopping = true;
  log.info({ signal }, 'shutting down');
  app.locals.draining = true;   // /readyz fails first, so the proxy stops sending work
  setTimeout(() => { log.error('shutdown took too long, exiting'); process.exit(1); }, cfg.SHUTDOWN_TIMEOUT_MS).unref();
  const closed = new Promise((r) => server.close(r));
  // answers now say "Connection: close" (app.js); connections that fall idle meanwhile are closed here
  setInterval(() => server.closeIdleConnections(), 200).unref(); server.closeIdleConnections();
  await Promise.allSettled([closed, app.locals.stop()]);
  await db?.close().catch(() => {});
  log.info('bye'); process.exit(code);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => { log.fatal({ err: { message: e?.message, stack: e?.stack } }, 'unhandled rejection'); shutdown('unhandledRejection', 1); });
process.on('uncaughtException', (e) => { log.fatal({ err: { message: e.message, stack: e.stack } }, 'uncaught exception'); shutdown('uncaughtException', 1); });
