// The tenant side of Aquora: an organisation's water points, tests, verdicts, alerts and reports.
// Every query names org_id. Nothing here trusts an id from a request without it.
import { randomToken } from '../core/crypto.js';
import { badRequest, conflict, notFound, planLimit } from '../core/errors.js';
import { chemicalHazards, HEALTH_LIMITS, verdict, wqi } from '../assess.js';
import { guidance } from '../guide.js';
import { trusted } from '../pilot.js';
import { checkCompliance } from './standards.js';
import { effectivePlan, limitsOf } from './plans.js';
import { enqueue } from './jobs.js';
import { sendWebhook } from './notify.js';

const RANK = { safe: 0, caution: 1, boil: 2, unsafe: 3 };
const WORD = { boil: { en: 'BOIL BEFORE DRINKING', fr: 'À FAIRE BOUILLIR AVANT DE BOIRE' }, unsafe: { en: 'DO NOT DRINK', fr: 'NE PAS BOIRE' } };
export const encodeCursor = (at, id) => Buffer.from(JSON.stringify([at, id])).toString('base64url');
export function decodeCursor(c) {
  if (!c) return null;
  try { const [at, id] = JSON.parse(Buffer.from(c, 'base64url').toString()); if (Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/.test(id)) throw 0; return [at, id]; } catch { throw badRequest('Bad cursor'); }
}
const page = (rows, limit, at) => { const items = rows.slice(0, limit), last = items.at(-1); return { items, next_cursor: rows.length > limit ? encodeCursor(last[at].toISOString(), last.id) : null }; };

export function createService({ db, engine, box, sms, mailer, cfg, metrics, postWebhook }) {
  const audit = (q, ctx, action, target = null, detail = {}) => q.query('INSERT INTO audit_log (org_id, user_id, api_key_id, action, target, detail, request_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [ctx.org?.id ?? null, ctx.user?.id ?? null, ctx.apiKey?.id ?? null, action, target, detail, ctx.id ?? null]);

  // ------------------------------------------------------------------ usage
  /** Count one unit against the monthly plan limit. Atomic: two requests cannot both take the last unit. */
  async function meter(org, metric, q = db) {
    const max = limitsOf(org)[metric];
    const r = await q.one(`INSERT INTO usage_monthly (org_id, month, metric, count) SELECT $1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, $2, 1 WHERE $3 > 0
      ON CONFLICT (org_id, month, metric) DO UPDATE SET count = usage_monthly.count + 1 WHERE usage_monthly.count < $3 RETURNING count`, [org.id, metric, max]);
    if (!r) throw planLimit(metric === 'sms' ? 'Monthly SMS limit reached' : 'Monthly API limit reached for your plan');
  }
  const usage = async (org) => {
    const rows = await db.rows("SELECT metric, count FROM usage_monthly WHERE org_id = $1 AND month = date_trunc('month', now() AT TIME ZONE 'UTC')::date", [org.id]);
    const c = await db.one('SELECT (SELECT count(*)::int FROM sites WHERE org_id = $1 AND archived_at IS NULL) AS sites, (SELECT count(*)::int FROM memberships WHERE org_id = $1) AS members', [org.id]);
    return { ...c, api_calls: 0, sms: 0, ...Object.fromEntries(rows.map((r) => [r.metric, +r.count])) };
  };

  // ------------------------------------------------------------------ sites
  const SITE = 's.id, s.code, s.name, s.lat, s.lon, s.source_type, s.settlement, s.population_served, s.created_at';
  const LATEST = `LEFT JOIN LATERAL (SELECT as_of, score, level, confidence FROM assessments a WHERE a.org_id = s.org_id AND a.site_id = s.id ORDER BY as_of DESC LIMIT 1) a ON true`;
  const siteRow = (r) => ({ id: r.id, code: r.code, name: r.name, lat: r.lat, lon: r.lon, source_type: r.source_type, settlement: r.settlement, population_served: r.population_served, created_at: r.created_at,
    status: r.level ? { level: r.level, score: Math.round(r.score * 10) / 10, confidence: r.confidence, as_of: r.as_of } : null });
  const listSites = async (org) => (await db.rows(`SELECT ${SITE}, a.* FROM sites s ${LATEST} WHERE s.org_id = $1 AND s.archived_at IS NULL ORDER BY s.code LIMIT 5000`, [org.id])).map(siteRow);

  async function getSite(org, id) {
    const s = await db.one(`SELECT ${SITE}, a.* FROM sites s ${LATEST} WHERE s.org_id = $1 AND s.id = $2 AND s.archived_at IS NULL`, [org.id, id]);
    if (!s) throw notFound('Unknown site');
    const last = await db.one('SELECT result FROM assessments WHERE org_id = $1 AND site_id = $2 ORDER BY as_of DESC LIMIT 1', [org.id, id]);
    const history = await db.rows('SELECT as_of, score, level FROM assessments WHERE org_id = $1 AND site_id = $2 ORDER BY as_of DESC LIMIT 90', [org.id, id]);
    return { ...siteRow(s), assessment: last?.result || null, guide: last ? guidance(last.result) : null, history: history.reverse() };
  }
  const queueAssess = (q, orgId, siteId, delayMs = 0) => enqueue(q, 'assess-site', { org_id: orgId, site_id: siteId }, { dedupe: `assess:${siteId}`, delayMs });

  async function createSites(ctx, list) {
    const { org } = ctx;
    return db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM organizations WHERE id = $1 FOR UPDATE', [org.id]);   // one at a time, so the plan limit holds
      const { n } = await tx.one('SELECT count(*)::int AS n FROM sites WHERE org_id = $1 AND archived_at IS NULL', [org.id]);
      if (n + list.length > limitsOf(org).sites) throw planLimit(`Your plan covers ${limitsOf(org).sites} water points`);
      const out = [];
      for (const s of list) {
        const r = await tx.one(`INSERT INTO sites (org_id, code, name, lat, lon, source_type, settlement, population_served) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (org_id, code) DO NOTHING RETURNING *`,
          [org.id, s.code, s.name, s.lat, s.lon, s.source_type, s.settlement ?? null, s.population_served ?? null]);
        if (!r) throw conflict(`The code ${s.code} is already used`);
        await queueAssess(tx, org.id, r.id);
        out.push(siteRow(r));
      }
      await audit(tx, ctx, 'site.created', out.length === 1 ? out[0].id : null, { count: out.length });
      return out;
    });
  }
  async function updateSite(ctx, id, patch) {
    const keys = Object.keys(patch); if (!keys.length) throw badRequest('Nothing to change');
    return db.tx(async (tx) => {   // keys come from the validation schema, never from the request as such
      const r = await tx.one(`UPDATE sites SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE org_id = $1 AND id = $2 AND archived_at IS NULL RETURNING *`, [ctx.org.id, id, ...keys.map((k) => patch[k])]);
      if (!r) throw notFound('Unknown site');
      if (['lat', 'lon', 'source_type', 'settlement'].some((k) => k in patch)) await queueAssess(tx, ctx.org.id, id);
      await audit(tx, ctx, 'site.updated', id, { fields: keys });
      return siteRow(r);
    });
  }
  async function archiveSite(ctx, id) {   // history is kept for reports; the code becomes free again
    await db.tx(async (tx) => {
      const r = await tx.one("UPDATE sites SET archived_at = now(), code = left(code, 18) || '-X' || upper(substr(md5(id::text), 1, 8)) WHERE org_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id", [ctx.org.id, id]);
      if (!r) throw notFound('Unknown site');
      await tx.query("UPDATE alerts SET status = 'resolved', resolved_at = now(), updated_at = now() WHERE org_id = $1 AND site_id = $2 AND status <> 'resolved'", [ctx.org.id, id]);
      await audit(tx, ctx, 'site.archived', id);
    });
  }

  // ------------------------------------------------------------------ readings
  const readingOut = (r, org) => ({ id: r.id, site_id: r.site_id, site_code: r.site_code, site_name: r.site_name, taken_at: r.taken_at, created_at: r.created_at, readings: r.measured, level: r.level, wqi: r.wqi, note: r.note, method: r.method, lab_ref: r.lab_ref,
    status: r.status, by: r.by_name || null, reviewed_at: r.reviewed_at, compliance: checkCompliance(r.measured, org.standard, { disinfected: r.source_type === 'piped' }), hazards: chemicalHazards(r.measured) });

  async function addReading(ctx, b) {
    const { org } = ctx, now = Date.now(), taken = b.taken_at ? new Date(b.taken_at) : new Date();
    if (+taken > now + 5 * 60e3) throw badRequest('The test date is in the future');
    const v = verdict(b.readings);
    // analysts and above vouch for what they enter; a tester's or an API key's test waits for review, and until
    // then it can only make a verdict stricter (lib/pilot.js: trusted)
    const status = ['analyst', 'admin', 'owner'].includes(ctx.role) ? 'verified' : 'pending';
    return db.tx(async (tx) => {
      const site = await tx.one('SELECT id, code, name, source_type FROM sites WHERE org_id = $1 AND id = $2 AND archived_at IS NULL', [org.id, b.site_id]);
      if (!site) throw notFound('Unknown site');
      let r = await tx.one(`INSERT INTO readings (org_id, site_id, taken_at, measured, level, wqi, note, method, lab_ref, status, created_by, client_id, reviewed_by, reviewed_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text, $11, $12, CASE WHEN $10::text = 'verified' THEN $11::uuid END, CASE WHEN $10::text = 'verified' THEN now() END) ON CONFLICT (org_id, client_id) DO NOTHING RETURNING *`,
      [org.id, site.id, taken, b.readings, v.level, wqi(b.readings).score, b.note || null, b.method, b.lab_ref || null, status, ctx.user?.id ?? null, b.client_id || null]);
      const duplicate = !r;
      if (duplicate) r = await tx.one('SELECT * FROM readings WHERE org_id = $1 AND client_id = $2', [org.id, b.client_id]);
      else {
        await queueAssess(tx, org.id, site.id);
        await audit(tx, ctx, 'reading.added', r.id, { site: site.code, level: v.level });
        // germs or a poison were measured: warn now, do not wait for the satellites
        if (['boil', 'unsafe'].includes(v.level) && now - +taken < 30 * 86400e3) await raiseAlert(tx, org.id, site.id, v.level, [{ source: 'field_test', reading_id: r.id, hazards: chemicalHazards(b.readings), ecoli: b.readings.ecoli_cfu_100ml ?? null, status }]);
      }
      return { ...readingOut({ ...r, site_code: site.code, site_name: site.name, source_type: site.source_type }, org), duplicate };
    });
  }
  async function listReadings(org, { site_id = null, status = null, from = null, to = null, limit = 50, cursor = null }) {
    const c = decodeCursor(cursor);
    const rows = await db.rows(`SELECT r.*, date_trunc('milliseconds', r.taken_at) AS page_at, s.code AS site_code, s.name AS site_name, s.source_type, u.name AS by_name FROM readings r JOIN sites s ON s.org_id = r.org_id AND s.id = r.site_id LEFT JOIN users u ON u.id = r.created_by
      WHERE r.org_id = $1 AND ($2::uuid IS NULL OR r.site_id = $2) AND ($3::text IS NULL OR r.status = $3) AND ($4::timestamptz IS NULL OR r.taken_at >= $4) AND ($5::timestamptz IS NULL OR r.taken_at < $5)
      AND ($6::timestamptz IS NULL OR (date_trunc('milliseconds', r.taken_at), r.id) < ($6, $7::uuid)) ORDER BY page_at DESC, r.id DESC LIMIT $8`, [org.id, site_id, status, from, to, c?.[0] ?? null, c?.[1] ?? null, limit + 1]);
    const p = page(rows, limit, 'page_at');
    return { ...p, items: p.items.map((r) => readingOut(r, org)) };
  }
  async function reviewReading(ctx, id, status) {
    await db.tx(async (tx) => {
      const r = await tx.one("UPDATE readings SET status = $3, reviewed_by = $4, reviewed_at = now() WHERE org_id = $1 AND id = $2 RETURNING site_id", [ctx.org.id, id, status, ctx.user?.id ?? null]);
      if (!r) throw notFound('Unknown reading');
      await queueAssess(tx, ctx.org.id, r.site_id);
      await audit(tx, ctx, `reading.${status}`, id);
    });
  }

  // ------------------------------------------------------------------ assessment + alerts
  /** One live alert per site. People are told when it opens and when it gets worse, not on every re-check. */
  async function raiseAlert(tx, orgId, siteId, level, reasons) {
    await tx.query('SELECT 1 FROM sites WHERE org_id = $1 AND id = $2 FOR UPDATE', [orgId, siteId]);
    const live = await tx.one("SELECT * FROM alerts WHERE org_id = $1 AND site_id = $2 AND status <> 'resolved'", [orgId, siteId]);
    if (live && RANK[level] <= RANK[live.level]) return null;
    const a = live ? await tx.one("UPDATE alerts SET level = $3, reasons = $4, status = 'open', updated_at = now(), acknowledged_at = NULL, acknowledged_by = NULL WHERE org_id = $1 AND id = $2 RETURNING *", [orgId, live.id, level, JSON.stringify(reasons)])
      : await tx.one('INSERT INTO alerts (org_id, site_id, level, reasons) VALUES ($1, $2, $3, $4) RETURNING *', [orgId, siteId, level, JSON.stringify(reasons)]);
    await fanOut(tx, orgId, a.id, live ? 'alert.escalated' : 'alert.opened', level);
    return a;
  }
  async function fanOut(tx, orgId, alertId, event, level) {
    const ch = await tx.rows('SELECT id FROM channels WHERE org_id = $1 AND (min_level = $2 OR min_level = $3)', [orgId, 'boil', level]);
    for (const c of ch) await enqueue(tx, 'notify', { org_id: orgId, channel_id: c.id, alert_id: alertId, event, level }, { dedupe: `notify:${alertId}:${c.id}:${event}:${level}`, maxAttempts: 6 });
  }

  async function assessSite({ org_id, site_id, follow_up = false }) {
    const s = await db.one('SELECT s.* FROM sites s JOIN organizations o ON o.id = s.org_id WHERE s.org_id = $1 AND s.id = $2 AND s.archived_at IS NULL AND o.deleted_at IS NULL', [org_id, site_id]);
    if (!s) return null;
    // the latest tests, plus every recent one that measured a poison: a daily pH sensor must not push those out
    const rows = await db.rows(`(SELECT id, measured, taken_at, status FROM readings WHERE org_id = $1 AND site_id = $2 AND taken_at > now() - interval '1 year' ORDER BY taken_at DESC LIMIT 50)
      UNION (SELECT id, measured, taken_at, status FROM readings WHERE org_id = $1 AND site_id = $2 AND taken_at > now() - interval '1 year' AND measured ?| $3 ORDER BY taken_at DESC LIMIT 100)`, [org_id, site_id, Object.keys(HEALTH_LIMITS)]);
    const tests = trusted(rows.map((r) => ({ readings: r.measured, created_at: r.taken_at.toISOString(), status: r.status })));
    const a = await engine.assess(s.lat, s.lon, { fieldTests: tests, name: s.name, sourceType: s.source_type, settlement: s.settlement });
    // with most sources down the score is guesswork: keep the last real one and let the job retry
    const ok = a.sources.filter((x) => x.ok).length, tested = a.signals.field_test?.used;
    if (ok < a.sources.length / 2 && !tested) throw new Error(`only ${ok} of ${a.sources.length} data sources answered`);
    const g = guidance(a), level = g.kind === 'chemical' ? 'unsafe' : a.score.level;   // the level people are told
    await db.tx(async (tx) => {
      await tx.query('INSERT INTO assessments (org_id, site_id, score, level, confidence, model_version, result) VALUES ($1, $2, $3, $4, $5, $6, $7)', [org_id, site_id, a.score.score, level, a.score.confidence, a.model_version, a]);
      if (RANK[level] >= RANK.boil) await raiseAlert(tx, org_id, site_id, level, a.score.drivers.map((d) => ({ source: 'assessment', factor: d.factor, en: d.en, fr: d.fr })));
      else {
        const done = await tx.rows("UPDATE alerts SET status = 'resolved', resolved_at = now(), updated_at = now() WHERE org_id = $1 AND site_id = $2 AND status <> 'resolved' RETURNING id, level", [org_id, site_id]);
        for (const d of done) await fanOut(tx, org_id, d.id, 'alert.resolved', d.level);
      }
    });
    // some sources were busy: look once more in half an hour, not again and again
    if (ok < a.sources.length && !follow_up) await enqueue(db, 'assess-site', { org_id, site_id, follow_up: true }, { dedupe: `assess:${site_id}`, delayMs: 30 * 60e3 });
    return { level, score: a.score.score };
  }

  /** Queue every site that is due for its plan. Beyond the plan's limit (after a downgrade) the oldest sites are kept. */
  async function scheduleAssessments() {
    const orgs = await db.rows('SELECT * FROM organizations WHERE deleted_at IS NULL');
    for (const o of orgs) {
      const lim = limitsOf(o);
      const due = await db.rows(`SELECT s.id FROM (SELECT * FROM sites WHERE org_id = $1 AND archived_at IS NULL ORDER BY created_at, id LIMIT $2) s
        WHERE NOT EXISTS (SELECT 1 FROM assessments a WHERE a.org_id = s.org_id AND a.site_id = s.id AND a.as_of > now() - $3 * interval '1 hour')`, [o.id, lim.sites, lim.assess_hours]);
      for (const s of due) await queueAssess(db, o.id, s.id, Math.random() * 10 * 60e3);   // spread out: the public sources rate-limit bursts
    }
  }

  async function notify({ org_id, channel_id, alert_id, event, level }, job = { id: 0 }) {
    const r = await db.one(`SELECT c.*, a.opened_at, a.status AS alert_status, a.reasons, s.id AS site_id, s.code, s.name AS site_name, s.lat, s.lon FROM channels c JOIN alerts a ON a.org_id = c.org_id JOIN sites s ON s.org_id = a.org_id AND s.id = a.site_id
      WHERE c.org_id = $1 AND c.id = $2 AND a.id = $3`, [org_id, channel_id, alert_id]);
    if (!r) return;   // the channel was removed meanwhile
    const fr = r.lang === 'fr', over = event === 'alert.resolved', word = WORD[level][r.lang];
    const line = over ? (fr ? `Aquora : alerte terminée pour ${r.site_name} (${r.code}).` : `Aquora: alert closed for ${r.site_name} (${r.code}).`) : `Aquora: ${r.site_name} (${r.code}): ${word}.`;
    try {
      if (r.kind === 'email') await mailer.send({ to: r.target, subject: line, text: `${line}\n\n${fr ? 'Détails' : 'Details'}: ${cfg.PUBLIC_URL}/app#site=${r.site_id}\n\n${fr ? "Aide à la décision : confirmez par une analyse de laboratoire si possible." : 'Decision support: confirm with a laboratory test where possible.'}` });
      else if (r.kind === 'sms') {
        const org = await db.one('SELECT * FROM organizations WHERE id = $1', [org_id]);
        if (!sms.enabled) throw Object.assign(new Error('SMS is not configured'), { permanent: true });
        try { await meter(org, 'sms'); } catch (e) { throw Object.assign(e, { permanent: true }); }
        await sms.send(r.target, line);
      } else await sendWebhook(r.target, box.open(r.secret), `evt_${job.id}`, { id: `evt_${job.id}`, type: event, created_at: new Date().toISOString(), data: { alert_id, level, status: r.alert_status, opened_at: r.opened_at, reasons: r.reasons, site: { id: r.site_id, code: r.code, name: r.site_name, lat: r.lat, lon: r.lon } } }, postWebhook);
      metrics?.notifications.inc({ channel: r.kind, outcome: 'ok' });
    } catch (e) { metrics?.notifications.inc({ channel: r.kind, outcome: 'error' }); throw e; }
  }

  async function listAlerts(org, { status = null, limit = 50, cursor = null }) {
    const c = decodeCursor(cursor);
    const rows = await db.rows(`SELECT a.*, date_trunc('milliseconds', a.opened_at) AS page_at, s.code AS site_code, s.name AS site_name, u.name AS acknowledged_by_name FROM alerts a JOIN sites s ON s.org_id = a.org_id AND s.id = a.site_id LEFT JOIN users u ON u.id = a.acknowledged_by
      WHERE a.org_id = $1 AND ($2::text IS NULL OR a.status = $2) AND ($3::timestamptz IS NULL OR (date_trunc('milliseconds', a.opened_at), a.id) < ($3, $4::uuid)) ORDER BY page_at DESC, a.id DESC LIMIT $5`, [org.id, status, c?.[0] ?? null, c?.[1] ?? null, limit + 1]);
    const p = page(rows, limit, 'page_at');
    return { ...p, items: p.items.map(({ org_id: _o, page_at: _p, acknowledged_by: _u, ...a }) => a) };
  }
  async function acknowledgeAlert(ctx, id) {
    await db.tx(async (tx) => {
      const r = await tx.one("UPDATE alerts SET status = 'acknowledged', acknowledged_by = $3, acknowledged_at = now(), updated_at = now() WHERE org_id = $1 AND id = $2 AND status = 'open' RETURNING id", [ctx.org.id, id, ctx.user?.id ?? null]);
      if (!r) throw notFound('No open alert with this id');
      await audit(tx, ctx, 'alert.acknowledged', id);
    });
  }

  // ------------------------------------------------------------------ channels
  async function addChannel(ctx, { kind, target, min_level, lang }) {
    if (kind === 'webhook' && !limitsOf(ctx.org).webhooks) throw planLimit('Webhooks are part of the Team plan and above');
    if (kind === 'sms' && !limitsOf(ctx.org).sms) throw planLimit('SMS alerts are part of the Team plan and above');
    if (kind === 'sms' && !sms.enabled) throw badRequest('SMS is not available on this server');
    const secret = kind === 'webhook' ? `whsec_${randomToken(24)}` : null;
    return db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM organizations WHERE id = $1 FOR UPDATE', [ctx.org.id]);
      if ((await tx.one('SELECT count(*)::int AS n FROM channels WHERE org_id = $1', [ctx.org.id])).n >= 50) throw planLimit('At most 50 alert channels');
      const c = await tx.one('INSERT INTO channels (org_id, kind, target, secret, min_level, lang) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id, kind, target, min_level, lang, created_at', [ctx.org.id, kind, target, secret && box.seal(secret), min_level, lang]);
      if (!c) throw conflict('This channel already exists');
      await audit(tx, ctx, 'channel.added', c.id, { kind });
      return { ...c, ...(secret ? { secret } : {}) };   // shown once
    });
  }

  // ------------------------------------------------------------------ reports, export, retention
  async function complianceReport(org, { from, to, standard }) {
    if (!limitsOf(org).reports) throw planLimit('Compliance reports are part of the Team plan and above');
    const rows = await db.rows(`SELECT r.*, s.code AS site_code, s.name AS site_name, s.source_type FROM readings r JOIN sites s ON s.org_id = r.org_id AND s.id = r.site_id
      WHERE r.org_id = $1 AND r.status = 'verified' AND r.taken_at >= $2 AND r.taken_at < $3 ORDER BY s.code, r.taken_at LIMIT 20001`, [org.id, from, to]);
    if (rows.length > 20000) throw badRequest('Too many tests for one report: choose a shorter period');
    const tests = rows.map((r) => ({ site_code: r.site_code, site_name: r.site_name, taken_at: r.taken_at, method: r.method, lab_ref: r.lab_ref, readings: r.measured, ...checkCompliance(r.measured, standard, { disinfected: r.source_type === 'piped' }) }));
    const count = (s) => tests.filter((t) => t.status === s).length, conclusive = tests.length - count('incomplete');
    const untested = await db.rows(`SELECT code, name FROM sites s WHERE org_id = $1 AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM readings r WHERE r.org_id = s.org_id AND r.site_id = s.id AND r.status = 'verified' AND r.taken_at >= $2 AND r.taken_at < $3) ORDER BY code`, [org.id, from, to]);
    return { organisation: org.name, standard, standard_name: tests[0]?.standard_name || checkCompliance({}, standard).standard_name, from, to, generated_at: new Date().toISOString(),
      summary: { tests: tests.length, pass: count('pass'), warning: count('warning'), fail: count('fail'), incomplete: count('incomplete'), pass_rate: conclusive ? Math.round((1000 * (count('pass') + count('warning'))) / conclusive) / 10 : null, sites_untested: untested.length },
      untested, tests, note: 'Screening report from verified field and laboratory entries. It is not a certificate from an accredited laboratory.' };
  }
  async function exportOrg(org) {
    const t = async (sql) => db.rows(sql, [org.id]);
    return { exported_at: new Date().toISOString(), organisation: { id: org.id, name: org.name, country: org.country, standard: org.standard, plan: effectivePlan(org), created_at: org.created_at },
      members: await t('SELECT u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1'),
      sites: await t('SELECT id, code, name, lat, lon, source_type, settlement, population_served, created_at, archived_at FROM sites WHERE org_id = $1 ORDER BY code'),
      readings: await t('SELECT id, site_id, taken_at, measured, level, wqi, note, method, lab_ref, status, created_at FROM readings WHERE org_id = $1 ORDER BY taken_at DESC LIMIT 100000'),
      alerts: await t('SELECT id, site_id, level, status, reasons, opened_at, acknowledged_at, resolved_at FROM alerts WHERE org_id = $1 ORDER BY opened_at DESC LIMIT 50000'),
      assessments: await t('SELECT site_id, as_of, score, level, confidence FROM assessments WHERE org_id = $1 ORDER BY as_of DESC LIMIT 100000') };
  }
  /** Daily clean-up: expired secrets, finished jobs, old history, and organisations deleted over 30 days ago. */
  async function cleanup() {
    const day = (n) => `now() - interval '${Number(n)} days'`;
    for (const sql of [`DELETE FROM sessions WHERE expires_at < now()`, `DELETE FROM email_tokens WHERE expires_at < ${day(7)}`, `DELETE FROM jobs WHERE (status = 'done' AND finished_at < ${day(7)}) OR (status = 'dead' AND finished_at < ${day(60)})`,
      `DELETE FROM assessments WHERE as_of < ${day(cfg.RETENTION_ASSESSMENT_DAYS)}`, `DELETE FROM audit_log WHERE at < ${day(cfg.RETENTION_AUDIT_DAYS)}`, `DELETE FROM billing_events WHERE received_at < ${day(90)}`,
      `DELETE FROM public_kv WHERE store = 'ivr-sessions' AND updated_at < ${day(1)}`, `DELETE FROM public_kv WHERE store = 'chat-users' AND updated_at < ${day(365)}`, `DELETE FROM organizations WHERE deleted_at < ${day(30)}`]) await db.query(sql);
  }

  return { audit, meter, usage, listSites, getSite, createSites, updateSite, archiveSite, addReading, listReadings, reviewReading, assessSite, scheduleAssessments, notify, listAlerts, acknowledgeAlert, addChannel, complianceReport, exportOrg, cleanup, queueAssess };
}
