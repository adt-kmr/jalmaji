// JSON-file stores for local development and small demos. Writes are atomic (temp file, then rename), so a
// crash never leaves half a file. Production uses the PostgreSQL versions with the same interface
// (lib/db/index.js: pgStore, pgKV). Callers always `await`, so either one works.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** An unreadable file is set aside, never silently overwritten with an empty one. */
function readJson(file, empty) {
  if (!existsSync(file)) return empty;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    const aside = `${file}.corrupt-${Date.now()}`; copyFileSync(file, aside);
    console.error(`store: ${file} is not readable (${e.message}); kept as ${aside}, starting empty`);
    return empty;
  }
}
const writeJson = (file, data) => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(data)); renameSync(tmp, file); };

export function createStore(dir, name, max = 5000) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  let items = readJson(file, []), chain = Promise.resolve();
  const save = () => { chain = chain.then(() => writeJson(file, items)).catch((e) => console.error('store write failed', e)); };
  return {
    list: ({ where = {}, limit = 100 } = {}) => items.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v)).slice(-limit).reverse(),
    get: (id) => items.find((r) => r.id === id) || null,
    add(rec) {
      const dup = rec.client_id && items.find((r) => r.client_id === rec.client_id);   // a phone re-sending the same test
      if (dup) return { ...dup, duplicate: true };
      const row = { id: randomUUID(), created_at: new Date().toISOString(), ...rec };
      items.push(row);
      if (items.length > max) items = items.slice(-max);
      save();
      return row;
    },
    update(id, patch) { const r = items.find((x) => x.id === id); if (!r) return null; Object.assign(r, patch); save(); return r; },
    flush: () => chain,
  };
}

/** Keyed records (chat preferences, alert subscriptions) with the same atomic writes. */
export function createKV(dir, name, max = 20000) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`), map = new Map(Object.entries(readJson(file, {})));
  let chain = Promise.resolve(), queued = false;
  const save = () => { if (queued) return; queued = true; chain = chain.then(() => { queued = false; writeJson(file, Object.fromEntries(map)); }).catch((e) => console.error('kv write failed', e)); };
  return {
    get: (k) => map.get(String(k)),
    set(k, v) { map.set(String(k), v); if (map.size > max) map.delete(map.keys().next().value); save(); return v; },
    delete(k) { const had = map.delete(String(k)); if (had) save(); return had; },
    entries: () => [...map.entries()],
    flush: () => chain,
  };
}
