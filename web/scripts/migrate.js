// Apply pending database migrations: node scripts/migrate.js [--check]   (--check: exit 1 if any are pending)
import { ConfigError, loadConfig } from '../lib/core/config.js';
import { createDb } from '../lib/db/index.js';
let c; try { c = loadConfig(); } catch (e) { if (!(e instanceof ConfigError)) throw e; console.error(e.message); process.exit(78); }
if (!c.DATABASE_URL) { console.error('DATABASE_URL is not set'); process.exit(78); }
const db = createDb({ url: c.DATABASE_URL, ssl: c.DATABASE_SSL, max: 2, connectTimeoutMs: c.DB_CONNECT_TIMEOUT_MS });
try {
  if (process.argv.includes('--check')) { const p = await db.pendingMigrations(); console.log(p.length ? `pending: ${p.join(', ')}` : 'up to date'); process.exitCode = p.length ? 1 : 0; }
  else { const a = await db.migrate(); console.log(a.length ? `applied: ${a.join(', ')}` : 'up to date'); }
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.close(); }
