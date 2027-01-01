// /api/v1: the versioned tenant API, used by the web console (session cookie) and by customers (API key).
// Success: { success: true, data }. Failure: { success: false, error: { code, message, details, request_id } }.
import express from 'express';
import { z } from 'zod';
import { chemicalHazards, PARAMS, verdict } from '../assess.js';
import { guidance } from '../guide.js';
import { randomToken, sha256 } from '../core/crypto.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../core/errors.js';
import { rateLimiter } from '../core/http.js';
import { checkWebhookUrl } from '../core/net.js';
import { effectivePlan, limitsOf, PLANS } from './plans.js';
import { checkCompliance, STANDARDS } from './standards.js';

const ROLE = { viewer: 0, tester: 1, analyst: 2, admin: 3, owner: 4 };
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const text = (max, min = 1) => z.string().trim().min(min).max(max).refine((s) => !/\p{Cc}/u.test(s), 'contains control characters');
const password = z.string().min(1).max(200), token = z.string().min(20).max(100), lang = z.enum(['en', 'fr']).default('en');
const id = z.uuid(), day = z.iso.date();
const SOURCES = ['river', 'lake', 'reservoir', 'stream', 'canal', 'spring', 'well', 'borehole', 'tap', 'piped', 'tank'];
const site = z.strictObject({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,23}$/, '2-24 letters, digits or dashes'), name: text(120), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180),
  source_type: z.enum(SOURCES), settlement: z.enum(['urban', 'rural']).nullish(), population_served: z.number().int().min(0).max(100_000_000).nullish() });
const measured = z.strictObject(Object.fromEntries(Object.entries(PARAMS).map(([k, l]) => [k, z.number().min(l.min).max(l.max).optional()]))).refine((o) => Object.values(o).some((v) => v !== undefined), 'enter at least one measurement');
const reading = z.strictObject({ site_id: id, readings: measured, taken_at: z.iso.datetime({ offset: true }).optional(), note: text(500, 0).optional(), method: z.enum(['field', 'lab', 'sensor']).default('field'), lab_ref: text(80, 0).optional(), client_id: z.string().regex(/^[\w-]{8,64}$/).optional() });
const paging = { limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional() };
const period = z.object({ from: day, to: day, standard: z.enum(['who', 'bis']).optional(), format: z.enum(['json', 'csv']).default('json') });

export const COOKIE = (prod) => (prod ? '__Host-aquora' : 'aquora_session');
export const readCookie = (req, name) => { for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (p.slice(0, i).trim() === name) return p.slice(i + 1).trim(); } return null; };
const csvCell = (v) => { let s = v == null ? '' : String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };   // spreadsheets run cells that start with = + - @

export function createApi({ db, cfg, auth, service, billing, engine, pub }) {
  const r = express.Router(), name = COOKIE(cfg.prod);
  const wrap = (fn, status = 200) => async (req, res, next) => { try { const data = await fn(req, res); if (!res.headersSent) res.status(status).json({ success: true, data: data ?? null }); } catch (e) { next(e); } };
  const parse = (schema, v) => { const p = schema.safeParse(v); if (!p.success) throw badRequest('The request is not valid', p.error.issues.slice(0, 20).map((i) => ({ field: i.path.join('.'), message: i.message }))); return p.data; };
  const setCookie = (res, v, days) => res.cookie(name, v, { httpOnly: true, secure: cfg.prod, sameSite: 'lax', path: '/', maxAge: days * 86400e3 });

  // ------------------------------------------------------------------ who is asking
  async function identify(req, res, next) {
    try {
      res.set('Cache-Control', 'no-store');
      const h = req.get('authorization');
      if (h) {
        const key = /^Bearer (aq_[\w-]{20,80})$/.exec(h)?.[1];
        const k = key && await db.one(`SELECT k.id, k.scope, k.last_used_at, to_jsonb(o) AS org FROM api_keys k JOIN organizations o ON o.id = k.org_id WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND o.deleted_at IS NULL`, [sha256(key)]);
        if (!k) throw unauthorized('Unknown or revoked API key');
        req.apiKey = { id: k.id, scope: k.scope }; req.org = k.org; req.role = k.scope === 'write' ? 'tester' : 'viewer';
        if (!k.last_used_at || Date.now() - k.last_used_at > 60e3) await db.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [k.id]);
      } else {
        const u = await auth.session(readCookie(req, name));
        if (u) {
          req.user = u;
          const want = req.get('x-org-id');
          const m = await db.one(`SELECT m.role, to_jsonb(o) AS org FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND o.deleted_at IS NULL AND ($2::text IS NULL OR o.id::text = $2) ORDER BY m.created_at LIMIT 1`, [u.id, want || null]);
          if (m) { req.org = m.org; req.role = m.role; }
        }
      }
      next();
    } catch (e) { next(e); }
  }
  const signedIn = (req, res, next) => next(req.user ? undefined : unauthorized());
  /** min role, and whether an API key may use it. */
  const can = (min, { key = false } = {}) => (req, res, next) => {
    if (!req.user && !req.apiKey) return next(unauthorized());
    if (req.apiKey && !key) return next(forbidden('This action needs a signed-in person, not an API key'));
    if (!req.org) return next(forbidden('You do not belong to this organisation'));
    if (ROLE[req.role] < ROLE[min]) return next(forbidden());
    next();
  };
  const keyLimit = rateLimiter({ key: (req) => `org:${req.org.id}`, max: (req) => limitsOf(req.org).api_per_min });
  const metered = async (req, res, next) => {
    if (!req.apiKey) return next();
    keyLimit(req, res, async (e) => { if (e) return next(e); try { await service.meter(req.org, 'api_calls'); next(); } catch (x) { next(x); } });
  };

  // ------------------------------------------------------------------ billing webhooks need the raw body, before the JSON parser
  const raw = express.raw({ type: '*/*', limit: '512kb' });
  r.post('/billing/stripe/webhook', raw, wrap((req) => billing.stripeWebhook(req.body.toString('utf8'), req.get('stripe-signature'))));
  r.post('/billing/razorpay/webhook', raw, wrap((req) => billing.razorpayWebhook(req.body.toString('utf8'), req.get('x-razorpay-signature'), req.get('x-razorpay-event-id'))));

  r.use(express.json({ limit: '1mb' }), identify, metered);
  const human = rateLimiter({ max: cfg.NODE_ENV === 'test' ? 1000 : 20, windowMs: 5 * 60e3 });       // password guessing, mail flooding
  const userWrites = rateLimiter({ key: (req) => req.user?.id || req.apiKey?.id || req.ip, max: 120 });
  r.use((req, res, next) => (req.method === 'GET' ? next() : userWrites(req, res, next)));

  // ------------------------------------------------------------------ public
  r.get('/plans', wrap(() => ({ plans: Object.entries(PLANS).map(([k, p]) => ({ id: k, ...p })), checkout: billing.providers })));
  r.get('/standards', wrap(() => STANDARDS));

  // ------------------------------------------------------------------ account
  const pw = (req, res, next) => human(req, res, next);
  r.post('/auth/signup', pw, wrap(async (req) => { await auth.signup(parse(z.strictObject({ email, password, name: text(120), org_name: text(120, 2), country: z.string().regex(/^[A-Z]{2}$/), standard: z.enum(['who', 'bis']).optional(), lang, accept_terms: z.literal(true) }), req.body)); return { check_email: true }; }, 202));
  r.post('/auth/verify', pw, wrap(async (req) => { await auth.verifyEmail(parse(z.strictObject({ token }), req.body).token); }));
  r.post('/auth/login', pw, wrap(async (req, res) => { setCookie(res, await auth.login(parse(z.strictObject({ email, password, code: z.string().max(20).optional() }), req.body)), cfg.SESSION_DAYS); }));
  r.post('/auth/logout', wrap(async (req, res) => { await auth.logout(readCookie(req, name)); res.clearCookie(name, { path: '/', secure: cfg.prod, httpOnly: true, sameSite: 'lax' }); }));
  r.post('/auth/forgot', pw, wrap(async (req) => { await auth.forgot(parse(z.strictObject({ email }), req.body).email); return { check_email: true }; }, 202));
  r.post('/auth/reset', pw, wrap(async (req) => { const b = parse(z.strictObject({ token, password }), req.body); await auth.reset(b.token, b.password); }));
  r.post('/auth/invite/accept', pw, wrap(async (req) => { await auth.acceptInvite(parse(z.strictObject({ token, password, name: text(120).optional(), lang }), req.body)); }));

  r.get('/me', signedIn, wrap(async (req) => ({
    user: { id: req.user.id, email: req.user.email, name: req.user.name, lang: req.user.lang, mfa: !!req.user.mfa_enabled_at, staff: req.user.is_staff },
    organisations: await db.rows('SELECT o.id, o.name, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND o.deleted_at IS NULL ORDER BY m.created_at', [req.user.id]),
    organisation: req.org ? { id: req.org.id, name: req.org.name, country: req.org.country, standard: req.org.standard, role: req.role, plan: effectivePlan(req.org), plan_name: PLANS[effectivePlan(req.org)].name, plan_status: req.org.plan_status, period_end: req.org.current_period_end, billing_provider: req.org.billing_provider, limits: limitsOf(req.org), usage: await service.usage(req.org) } : null })));
  r.post('/me/password', signedIn, pw, wrap(async (req) => { const b = parse(z.strictObject({ current: password, next: password }), req.body); await auth.changePassword(req.user.id, b.current, b.next, readCookie(req, name)); await service.audit(db, req, 'user.password_changed'); }));
  r.post('/me/sessions/revoke', signedIn, wrap((req) => auth.logoutAll(req.user.id).then(() => null)));
  r.post('/me/mfa/setup', signedIn, pw, wrap((req) => auth.mfaSetup(req.user.id, parse(z.strictObject({ password }), req.body).password)));
  r.post('/me/mfa/enable', signedIn, pw, wrap(async (req) => { const codes = await auth.mfaEnable(req.user.id, parse(z.strictObject({ code: z.string().regex(/^\d{6}$/) }), req.body).code); await service.audit(db, req, 'user.mfa_enabled'); return { recovery_codes: codes }; }));
  r.post('/me/mfa/disable', signedIn, pw, wrap(async (req) => { const b = parse(z.strictObject({ password, code: z.string().max(20) }), req.body); await auth.mfaDisable(req.user.id, b.password, b.code); await service.audit(db, req, 'user.mfa_disabled'); }));
  r.post('/me/delete', signedIn, pw, wrap(async (req, res) => {
    await auth.confirmPassword(req.user.id, parse(z.strictObject({ password }), req.body).password);
    await db.tx(async (tx) => {
      const sole = await tx.one(`SELECT o.name FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND m.role = 'owner' AND o.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.org_id = m.org_id AND x.role = 'owner' AND x.user_id <> $1) LIMIT 1`, [req.user.id]);
      if (sole) throw conflict(`You are the only owner of ${sole.name}: delete the organisation or make someone else an owner first`);
      await tx.query('DELETE FROM email_tokens WHERE email = $1', [req.user.email]);
      await tx.query('DELETE FROM users WHERE id = $1', [req.user.id]);
    });
    res.clearCookie(name, { path: '/', secure: cfg.prod, httpOnly: true, sameSite: 'lax' });
  }));

  // ------------------------------------------------------------------ organisation
  r.patch('/org', can('admin'), wrap(async (req) => { const b = parse(z.strictObject({ name: text(120, 2).optional(), standard: z.enum(['who', 'bis']).optional() }), req.body);
    await db.query('UPDATE organizations SET name = COALESCE($2, name), standard = COALESCE($3, standard) WHERE id = $1', [req.org.id, b.name ?? null, b.standard ?? null]); await service.audit(db, req, 'org.updated', null, b); }));
  r.get('/org/export', can('owner'), wrap(async (req, res) => { const d = await service.exportOrg(req.org); await service.audit(db, req, 'org.exported'); res.attachment('aquora-export.json').json(d); }));
  r.post('/org/delete', can('owner'), pw, wrap(async (req) => {
    const b = parse(z.strictObject({ password, confirm_name: z.string() }), req.body);
    if (b.confirm_name !== req.org.name) throw badRequest('Type the exact name of the organisation to confirm');
    await auth.confirmPassword(req.user.id, b.password);
    if (['stripe', 'razorpay'].includes(req.org.billing_provider) && req.org.plan_status !== 'canceled') throw conflict('Cancel the subscription first, so you are not charged again');
    await db.tx(async (tx) => { await tx.query('UPDATE organizations SET deleted_at = now() WHERE id = $1', [req.org.id]); await tx.query('UPDATE api_keys SET revoked_at = now() WHERE org_id = $1 AND revoked_at IS NULL', [req.org.id]); await service.audit(tx, req, 'org.deleted'); });
  }));
  r.get('/org/audit', can('admin'), wrap((req) => db.rows('SELECT a.id, a.at, a.action, a.target, a.detail, u.name AS by FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.org_id = $1 ORDER BY a.at DESC, a.id DESC LIMIT 200', [req.org.id])));
  r.get('/org/members', can('viewer'), wrap(async (req) => ({ members: await db.rows('SELECT u.id, u.name, u.email, m.role, m.created_at, (u.mfa_enabled_at IS NOT NULL) AS mfa FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.created_at', [req.org.id]),
    invites: ROLE[req.role] >= ROLE.admin ? await db.rows("SELECT email, role, expires_at FROM email_tokens WHERE org_id = $1 AND kind = 'invite' AND used_at IS NULL AND expires_at > now()", [req.org.id]) : [] })));
  r.post('/org/members/invite', can('admin'), pw, wrap(async (req) => { const b = parse(z.strictObject({ email, role: z.enum(['admin', 'analyst', 'tester', 'viewer']), lang }), req.body);
    if (b.role === 'admin' && req.role !== 'owner') throw forbidden('Only an owner can add an administrator');
    await db.tx(async (tx) => { await auth.invite(tx, req.org, b); await service.audit(tx, req, 'member.invited', null, { role: b.role }); }); }, 201));
  const changeMember = (fn) => wrap((req) => db.tx(async (tx) => {
    const uid = parse(id, req.params.id);
    await tx.query('SELECT 1 FROM organizations WHERE id = $1 FOR UPDATE', [req.org.id]);
    const m = await tx.one('SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2', [req.org.id, uid]);
    if (!m) throw notFound('Not a member');
    if (req.role !== 'owner' && ROLE[m.role] >= ROLE.admin && uid !== req.user.id) throw forbidden('Only an owner can change an administrator');
    await fn(tx, req, uid, m);
    if (!(await tx.one("SELECT 1 FROM memberships WHERE org_id = $1 AND role = 'owner'", [req.org.id]))) throw conflict('An organisation needs at least one owner');
  }));
  r.patch('/org/members/:id', can('admin'), changeMember(async (tx, req, uid) => { const { role } = parse(z.strictObject({ role: z.enum(['owner', 'admin', 'analyst', 'tester', 'viewer']) }), req.body);
    if (ROLE[role] >= ROLE.admin && req.role !== 'owner') throw forbidden('Only an owner can do this');
    await tx.query('UPDATE memberships SET role = $3 WHERE org_id = $1 AND user_id = $2', [req.org.id, uid, role]); await service.audit(tx, req, 'member.role_changed', uid, { role }); }));
  r.delete('/org/members/:id', can('admin'), changeMember(async (tx, req, uid) => { await tx.query('DELETE FROM memberships WHERE org_id = $1 AND user_id = $2', [req.org.id, uid]); await service.audit(tx, req, 'member.removed', uid); }));

  r.get('/org/api-keys', can('admin'), wrap((req) => db.rows('SELECT id, name, prefix, scope, created_at, last_used_at FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL ORDER BY created_at', [req.org.id])));
  r.post('/org/api-keys', can('admin'), wrap(async (req) => { const b = parse(z.strictObject({ name: text(80), scope: z.enum(['read', 'write']) }), req.body);
    if ((await db.one('SELECT count(*)::int AS n FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL', [req.org.id])).n >= 20) throw conflict('At most 20 API keys');
    const key = `aq_${randomToken(32)}`;
    const k = await db.one('INSERT INTO api_keys (org_id, name, prefix, key_hash, scope, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, prefix, scope, created_at', [req.org.id, b.name, key.slice(0, 9), sha256(key), b.scope, req.user.id]);
    await service.audit(db, req, 'api_key.created', k.id, { scope: b.scope }); return { ...k, key }; }, 201));
  r.delete('/org/api-keys/:id', can('admin'), wrap(async (req) => { if (!(await db.query('UPDATE api_keys SET revoked_at = now() WHERE org_id = $1 AND id = $2 AND revoked_at IS NULL', [req.org.id, parse(id, req.params.id)])).rowCount) throw notFound(); await service.audit(db, req, 'api_key.revoked', req.params.id); }));

  r.get('/org/channels', can('admin'), wrap((req) => db.rows('SELECT id, kind, target, min_level, lang, created_at FROM channels WHERE org_id = $1 ORDER BY created_at', [req.org.id])));
  r.post('/org/channels', can('admin'), wrap((req) => { const b = parse(z.strictObject({ kind: z.enum(['email', 'sms', 'webhook']), target: z.string().trim().max(500), min_level: z.enum(['boil', 'unsafe']).default('boil'), lang }), req.body);
    if (b.kind === 'email') b.target = parse(email, b.target);
    if (b.kind === 'sms' && !/^\+[1-9]\d{7,14}$/.test(b.target)) throw badRequest('Write the number with the country code, like +919876543210');
    if (b.kind === 'webhook') { const p = checkWebhookUrl(b.target); if (p) throw badRequest(p); }
    return service.addChannel(req, b); }, 201));
  r.delete('/org/channels/:id', can('admin'), wrap(async (req) => { if (!(await db.query('DELETE FROM channels WHERE org_id = $1 AND id = $2', [req.org.id, parse(id, req.params.id)])).rowCount) throw notFound(); await service.audit(db, req, 'channel.removed', req.params.id); }));

  r.post('/billing/checkout', can('owner'), wrap(async (req) => billing.checkout(req.org, req.user, parse(z.strictObject({ plan: z.enum(['team', 'pro']), provider: z.enum(['stripe', 'razorpay']) }), req.body))));
  r.post('/billing/manage', can('owner'), wrap((req) => billing.manage(req.org)));

  // ------------------------------------------------------------------ water points, tests, alerts, reports
  const K = { key: true };
  r.get('/sites', can('viewer', K), wrap((req) => service.listSites(req.org)));
  r.post('/sites', can('analyst'), wrap(async (req) => (await service.createSites(req, [parse(site, req.body)]))[0], 201));
  r.post('/sites/import', can('analyst'), wrap((req) => service.createSites(req, parse(z.strictObject({ sites: z.array(site).min(1).max(500) }), req.body).sites), 201));
  r.get('/sites/:id', can('viewer', K), wrap((req) => service.getSite(req.org, parse(id, req.params.id))));
  r.patch('/sites/:id', can('analyst'), wrap((req) => service.updateSite(req, parse(id, req.params.id), parse(site.omit({ code: true }).partial(), req.body))));
  r.delete('/sites/:id', can('admin'), wrap((req) => service.archiveSite(req, parse(id, req.params.id))));
  r.get('/readings', can('viewer', K), wrap((req) => service.listReadings(req.org, parse(z.object({ ...paging, site_id: id.optional(), status: z.enum(['pending', 'verified', 'rejected']).optional(), from: day.optional(), to: day.optional() }), req.query))));
  r.post('/readings', can('tester', K), wrap(async (req, res) => { const d = await service.addReading(req, parse(reading, req.body)); res.status(d.duplicate ? 200 : 201).json({ success: true, data: d }); }));
  r.post('/readings/:id/review', can('analyst'), wrap((req) => service.reviewReading(req, parse(id, req.params.id), parse(z.strictObject({ status: z.enum(['verified', 'rejected']) }), req.body).status)));
  r.get('/alerts', can('viewer', K), wrap((req) => service.listAlerts(req.org, parse(z.object({ ...paging, status: z.enum(['open', 'acknowledged', 'resolved']).optional() }), req.query))));
  r.post('/alerts/:id/acknowledge', can('tester'), wrap((req) => service.acknowledgeAlert(req, parse(id, req.params.id))));

  r.get('/assess', can('viewer', K), wrap(async (req) => { const q = parse(z.object({ lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180), source_type: z.enum(SOURCES).optional() }), req.query);
    const a = await pub(() => engine.assess(q.lat, q.lon, { sourceType: q.source_type || null })); return { ...a, guide: guidance(a) }; }));
  r.post('/check', can('viewer', K), wrap((req) => { const b = parse(z.strictObject({ readings: measured, standard: z.enum(['who', 'bis']).optional(), disinfected: z.boolean().default(false) }), req.body);
    return { verdict: verdict(b.readings), hazards: chemicalHazards(b.readings), compliance: checkCompliance(b.readings, b.standard || req.org.standard, { disinfected: b.disinfected }) }; }));

  r.get('/reports/compliance', can('viewer', K), wrap(async (req, res) => {
    const q = parse(period, req.query), end = new Date(Date.parse(q.to) + 86400e3);
    if (Date.parse(q.from) > Date.parse(q.to)) throw badRequest('"from" must be before "to"');
    const rep = await service.complianceReport(req.org, { from: new Date(q.from), to: end, standard: q.standard || req.org.standard });
    if (q.format === 'json') return rep;
    const params = Object.keys(STANDARDS[rep.standard].limits);
    const rows = [['site_code', 'site_name', 'taken_at', 'method', 'lab_ref', 'status', ...params, 'failed', 'warnings', 'missing'],
      ...rep.tests.map((t) => [t.site_code, t.site_name, t.taken_at.toISOString(), t.method, t.lab_ref, t.status, ...params.map((p) => t.readings[p]), t.checks.filter((c) => c.status === 'fail').map((c) => c.parameter).join(' '), t.checks.filter((c) => c.status === 'warning').map((c) => c.parameter).join(' '), t.missing.join(' ')])];
    res.attachment(`aquora-compliance-${q.from}-${q.to}.csv`).type('text/csv').send(`\ufeff${rows.map((x) => x.map(csvCell).join(',')).join('\r\n')}\r\n`);
  }));

  r.use((req, res, next) => next(notFound('No such endpoint')));
  return r;
}
