// Operator tasks that have no web page on purpose. Run on the server: node scripts/admin.js <command>
import { loadConfig } from '../lib/core/config.js';
import { createDb } from '../lib/db/index.js';
const HELP = `Commands:
  orgs [text]                               organisations with plan and size
  set-plan <org-id> <plan> <until> [note]   invoice customers; plan free|team|pro|enterprise, until YYYY-MM-DD
  staff <email> on|off                      Aquora staff rights (simulation consoles, review of public tests)
  jobs [dead|queued|running]                recent jobs in a state (default dead)
  retry <job-id|all>                        queue dead jobs again
  review-queue                              public field tests waiting for staff review
  model-performance                         chemistry model against verified laboratory and field tests`;
const [cmd, ...a] = process.argv.slice(2);
if (!cmd || cmd === 'help') { console.log(HELP); process.exit(0); }
const c = loadConfig(), db = createDb({ url: c.DATABASE_URL, ssl: c.DATABASE_SSL, max: 2 });
const fail = (m) => { throw new Error(m); };
const audit = (org, action, detail) => db.query('INSERT INTO audit_log (org_id, action, detail) VALUES ($1, $2, $3)', [org, action, { ...detail, via: 'admin.js' }]);
try {
  if (cmd === 'orgs') console.table(await db.rows(`SELECT o.id, o.name, o.country, o.plan, o.plan_status, o.billing_provider, o.current_period_end, (SELECT count(*)::int FROM sites s WHERE s.org_id = o.id AND archived_at IS NULL) AS sites, (SELECT count(*)::int FROM memberships m WHERE m.org_id = o.id) AS members FROM organizations o WHERE deleted_at IS NULL AND ($1::text IS NULL OR name ILIKE '%' || $1 || '%') ORDER BY created_at DESC LIMIT 200`, [a[0] || null]));
  else if (cmd === 'set-plan') {
    const [org, plan, until, ...note] = a;
    if (!['free', 'team', 'pro', 'enterprise'].includes(plan) || !/^\d{4}-\d\d-\d\d$/.test(until || '') || Number.isNaN(Date.parse(until))) fail(HELP);
    const o = await db.one('SELECT * FROM organizations WHERE id = $1 AND deleted_at IS NULL', [org]) || fail('no such organisation');
    if (['stripe', 'razorpay'].includes(o.billing_provider) && o.plan_status !== 'canceled') fail(`this organisation pays through ${o.billing_provider}: cancel that subscription first`);
    await db.query("UPDATE organizations SET plan = $2, plan_status = 'active', billing_provider = 'invoice', billing_subscription_id = NULL, current_period_end = $3::date + 1 WHERE id = $1", [org, plan, until]);
    await audit(org, 'billing.invoice_plan', { plan, until, note: note.join(' ') }); console.log(`${o.name}: ${plan} until ${until}`);
  } else if (cmd === 'staff') {
    if (!['on', 'off'].includes(a[1])) fail(HELP);
    const u = await db.one('SELECT id, mfa_enabled_at FROM users WHERE email = $1', [String(a[0]).toLowerCase()]) || fail('no such user');
    if (a[1] === 'on' && !u.mfa_enabled_at && c.prod) fail('this person must switch on two-step sign-in first');
    await db.query('UPDATE users SET is_staff = $2 WHERE id = $1', [u.id, a[1] === 'on']); await audit(null, 'user.staff', { user: u.id, staff: a[1] }); console.log('done');
  } else if (cmd === 'jobs') console.table(await db.rows('SELECT id, kind, status, attempts, run_at, left(last_error, 80) AS last_error FROM jobs WHERE status = $1 ORDER BY id DESC LIMIT 50', [a[0] || 'dead']));
  else if (cmd === 'retry') { if (!a[0]) fail(HELP); const r = await db.query("UPDATE jobs SET status = 'queued', attempts = 0, run_at = now(), finished_at = NULL, dedupe_key = NULL WHERE status = 'dead' AND ($1::text = 'all' OR id::text = $1)", [a[0]]); console.log(`${r.rowCount} queued`); }
  else if (cmd === 'review-queue') console.table((await db.rows("SELECT id, created_at, data->>'site_id' AS site, data->'readings' AS readings, data->>'note' AS note FROM public_records WHERE store = 'field-readings' AND data->>'status' = 'unreviewed' ORDER BY created_at DESC LIMIT 50")).map((r) => ({ ...r, readings: JSON.stringify(r.readings) })));
  else if (cmd === 'model-performance') {
    // the model's estimate stored before the test was known, against what the test found
    const out = [];
    for (const k of ['conductivity_us_cm', 'alkalinity_mg_l', 'phosphorus_ug_l']) out.push({ parameter: k, ...(await db.one(`SELECT count(*)::int AS pairs, round(avg(abs(p - m))::numeric, 1) AS mean_abs_error, round(sqrt(avg((p - m) ^ 2))::numeric, 1) AS rmse, round(avg(p - m)::numeric, 1) AS bias FROM (
      SELECT (r.measured->>$1)::float AS m, (SELECT (a.result->'signals'->'chemistry'->>$1)::float FROM assessments a WHERE a.org_id = r.org_id AND a.site_id = r.site_id AND a.as_of < r.created_at ORDER BY a.as_of DESC LIMIT 1) AS p
      FROM readings r WHERE r.status = 'verified' AND r.measured ? $1) x WHERE p IS NOT NULL`, [k])) });
    console.table(out); console.log('Fewer than 30 pairs is too few to judge. docs/MLOPS.md says what to do with these numbers.');
  } else fail(HELP);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.close(); }
