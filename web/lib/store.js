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

/** Keyed records (chat preferences, alert subscriptions) with the same atomic writes. */
export function createKV(dir, name, max = 20000) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  let map = new Map();
  try { map = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')))); } catch { map = new Map(); }
  let chain = Promise.resolve(), queued = false;
  const persist = () => { queued = false; const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(Object.fromEntries(map))); renameSync(tmp, file); };
  const save = () => { if (queued) return; queued = true; chain = chain.then(persist).catch((e) => console.error('kv write failed', e)); };
  return {
    get: (k) => map.get(String(k)),
    set(k, v) { map.set(String(k), v); if (map.size > max) map.delete(map.keys().next().value); save(); return v; },
    delete(k) { const had = map.delete(String(k)); if (had) save(); return had; },
    entries: () => [...map.entries()],
    get size() { return map.size; },
    flush: () => chain,
  };
}
