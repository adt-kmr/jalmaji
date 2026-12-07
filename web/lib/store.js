// Tiny append-only JSON store for field readings and community reports. Writes are serialised and
// atomic (write to a temp file, then rename), so a crash never leaves half a file. Swap for
// PostgreSQL/PostGIS in production — the interface (add / list) is all the server uses.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function createStore(dir, name, max = 5000) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  let items = [];
  try { items = JSON.parse(readFileSync(file, 'utf8')); } catch { items = []; }
  let chain = Promise.resolve();
  const persist = () => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(items)); renameSync(tmp, file); };
  return {
    list: (filter = () => true, limit = 100) => items.filter(filter).slice(-limit).reverse(),
    add(rec) {
      const row = { id: randomUUID(), created_at: new Date().toISOString(), ...rec };
      items.push(row);
      if (items.length > max) items = items.slice(-max);
      chain = chain.then(persist).catch((e) => console.error('store write failed', e));
      return row;
    },
    flush: () => chain,
  };
}
