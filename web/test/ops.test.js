// JalMaji Ops: the agent pipeline replayed on simulated devices, checked end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createOps } from '../lib/ops/index.js';
import { needsApproval } from '../lib/ops/agents.js';

const SITES = JSON.parse(readFileSync(new URL('../../data/cameroon/pilot_sites.json', import.meta.url), 'utf8')).sites
  .map((s) => ({ ...s, score: { score: 72, level: 'caution' }, forecast: [] }));
const pilot = { sites: SITES };

function replay(scenario, hours, { autonomy = 'supervised', approveAll = false } = {}) {
  const ops = createOps({ pilot, now: () => Date.UTC(2026, 11, 7, 6), seed: 'test' });
  ops.control({ scenario, autonomy });
  const seen = [];
  for (let h = 0; h < hours; h++) {
    ops.tick(60);
    for (const ap of ops.state(0).approvals) { seen.push(ap); if (approveAll) ops.approve(ap.id, true, 'test'); }
  }
  const st = ops.state(0); ops.stop();
  return { st, seen, ops };
}

test('a normal day raises no false alarm and drafts no public advisory', () => {
  const { st, seen } = replay('calm', 24);
  assert.equal(st.kpi.advisories_drafted, 0);
  assert.equal(seen.filter((a) => a.action.id === 'advisory').length, 0);
  assert.equal(st.sites.length, SITES.length);
});

test('a chlorinator failure is detected, fixed and verified', () => {
  const { st, ops } = replay('doser', 10, { approveAll: true });
  const site = ops.site('BAF-NOU'), log = site.log.map((e) => e.text).join('\n');
  assert.match(log, /Chlorine residual 0(\.\d+)? mg\/L, below/);          // sensed
  assert.ok(st.kpi.executed > 0, 'something was done');
  assert.ok(site.actions.some((a) => /chlorinator/i.test(a.action) && a.verified === true), JSON.stringify(site.actions));
  assert.match(log, /Chlorine residual back to/);                          // verified by telemetry
  assert.ok(st.kpi.verified_ok > 0);
});

test('a cholera alert leads to a boil advisory that waits for a person', () => {
  const { seen, st } = replay('cholera', 20);
  const adv = seen.filter((a) => a.action.id === 'advisory');
  assert.ok(adv.length > 0, 'an advisory is proposed');
  assert.ok(['KOU-LOG', 'MAR-TSA', 'BLA-LCH'].includes(adv[0].site));
  assert.equal(st.sites.filter((s) => s.advisory).length, 0, 'nothing public goes out without approval');
});

test('approving the advisory executes it and marks the site', () => {
  const { st } = replay('cholera', 20, { approveAll: true });
  assert.ok(st.sites.some((s) => ['KOU-LOG', 'MAR-TSA', 'BLA-LCH'].includes(s.id) && s.advisory));
  assert.ok(st.kpi.cases_averted_week > 0);
});

test('autonomy levels: public actions always need a person', () => {
  for (const level of ['advisory', 'supervised', 'autonomous']) assert.equal(needsApproval('advisory', level), true);
  assert.equal(needsApproval('increase_dose', 'autonomous'), false);
  assert.equal(needsApproval('increase_dose', 'advisory'), true);
});

test('the console API: state since a sequence number, controls and a report', () => {
  const ops = createOps({ pilot, now: () => Date.UTC(2026, 11, 7, 6), seed: 'test' });
  const a = ops.state(0);
  assert.ok(a.scenarios.day && a.timeline.length > 0);
  ops.control({ speed: 15, autonomy: 'autonomous' });
  ops.tick(120);
  const b = ops.state(a.seq);
  assert.equal(b.speed, 15);
  assert.equal(b.settings.autonomy, 'autonomous');
  assert.ok(b.log.every((e) => e.seq > a.seq));
  const r = ops.report();
  assert.equal(r.autonomy, 'autonomous');
  assert.ok(r.kpi);
  ops.stop();
});
