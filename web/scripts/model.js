// The model registry's gatekeeper. A model serves only after it passed fixed criteria and a named person approved it.
//   node scripts/model.js verify                               every registered file: checksum, and predictions match Python
//   node scripts/model.js register <version> <file> <rights>   record a candidate (exported by scripts/export_model_js.py)
//   node scripts/model.js evaluate <version>                   candidate against the active model
//   node scripts/model.js promote <version> --approved-by "Name"
//   node scripts/model.js rollback --approved-by "Name"
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModel, predict } from '../lib/xgb.js';

export const CRITERIA = { max_rmse_increase: 0.02, min_target_gain: 0, max_ms_per_prediction: 20 };
const TARGETS = ['alkalinity_mg_l', 'conductivity_us_cm', 'phosphorus_ug_l'];

/** Pure comparison, so it can be tested. Metrics are grouped by river: scores on places never seen in training. */
export function gate(active, cand, ms) {
  const problems = [];
  for (const t of TARGETS) {
    const a = active.metrics?.[t]?.rmse, c = cand.metrics?.[t]?.rmse;
    if (!Number.isFinite(c)) problems.push(`${t}: no cross-validated RMSE recorded`);
    else if (Number.isFinite(a) && c > a * (1 + CRITERIA.max_rmse_increase)) problems.push(`${t}: RMSE ${c} is worse than the active model's ${a}`);
  }
  if (!TARGETS.some((t) => cand.metrics?.[t]?.rmse < active.metrics?.[t]?.rmse)) problems.push('no target improves on the active model');
  if (!(ms <= CRITERIA.max_ms_per_prediction)) problems.push(`one prediction takes ${ms.toFixed(1)} ms (limit ${CRITERIA.max_ms_per_prediction})`);
  if (!cand.commercial_rights) problems.push('commercial_rights is not recorded');
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'model'), file = join(dir, 'registry.json');
  const reg = JSON.parse(readFileSync(file, 'utf8')), [cmd, version, src, ...rest] = process.argv.slice(2);
  const read = (f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n'), sha = (t) => createHash('sha256').update(t).digest('hex');
  const save = () => { writeFileSync(`${file}.tmp`, `${JSON.stringify(reg, null, 2)}\n`); renameSync(`${file}.tmp`, file); };
  const by = () => { const i = process.argv.indexOf('--approved-by'); if (i < 0 || !process.argv[i + 1]) throw new Error('--approved-by "Name" is required'); return process.argv[i + 1]; };
  const checkRows = (v) => join(dir, v.check || 'water_quality.check.json');
  function verify(v) {
    if (sha(read(v.file)) !== v.sha256) throw new Error(`${v.version}: checksum mismatch`);
    const m = loadModel(join(dir, v.file)), rows = JSON.parse(readFileSync(checkRows(v), 'utf8')), t0 = performance.now();
    for (const { x, y } of rows) { const { prediction } = predict(x, m); for (const k of Object.keys(y)) if (!(Math.abs(prediction[k] - y[k]) <= 1e-3 * Math.max(1, y[k]))) throw new Error(`${v.version}: ${k} is ${prediction[k]}, Python says ${y[k]}`); }
    return (performance.now() - t0) / rows.length;
  }
  const evaluate = (v) => { const c = reg.versions[v] || (() => { throw new Error(`${v} is not registered`); })(); return gate(reg.versions[reg.active], c, verify(c)); };
  try {
    if (cmd === 'verify') for (const v of Object.values(reg.versions)) console.log(`${v.version}${v.version === reg.active ? ' (active)' : ''}: ok, ${verify(v).toFixed(2)} ms per prediction`);
    else if (cmd === 'register') {
      if (!version || !src || !rest[0]) throw new Error('usage: register <version> <file in lib/model> <commercial rights>');
      if (reg.versions[version]) throw new Error(`${version} already exists: versions never change`);
      if (basename(src) !== src || !existsSync(join(dir, src))) throw new Error('the file must be in lib/model');
      const text = read(src), m = JSON.parse(text), chk = src.replace(/\.json$/, '.check.json');
      reg.versions[version] = { version, file: src, ...(existsSync(join(dir, chk)) ? { check: chk } : {}), sha256: sha(text), trained_on: m.source, commercial_rights: rest.join(' '), metrics: m.metrics.cv_by_location, registered_at: new Date().toISOString() };
      verify(reg.versions[version]); save(); console.log(`registered ${version}; it does not serve until promoted`);
    } else if (cmd === 'evaluate' || cmd === 'promote') {
      const problems = evaluate(version);
      if (problems.length) throw new Error(`${version} does not pass:\n  - ${problems.join('\n  - ')}`);
      if (cmd === 'evaluate') console.log(`${version} passes`);
      else { const who = by(); reg.previous = reg.active; reg.active = version; Object.assign(reg.versions[version], { approved_by: who, promoted_at: new Date().toISOString() }); save(); console.log(`${version} is active; previous: ${reg.previous}`); }
    } else if (cmd === 'rollback') { by(); if (!reg.previous) throw new Error('there is no previous version'); verify(reg.versions[reg.previous]); [reg.active, reg.previous] = [reg.previous, reg.active]; save(); console.log(`active: ${reg.active}`); }
    else throw new Error('commands: verify | register | evaluate | promote | rollback');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
