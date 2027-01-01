// After a deployment: node scripts/smoke.js https://app.example.com     Reads only; exit code 1 on any failure.
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, ''); let bad = 0;
const check = async (name, fn) => { try { const r = await fn(); if (r === false) throw new Error('unexpected answer'); console.log(`ok    ${name}`); } catch (e) { bad++; console.log(`FAIL  ${name}: ${e.cause?.code || e.message}`); } };
const get = (p) => fetch(base + p, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
for (const p of ['/', '/app', '/pricing', '/terms', '/privacy', '/field', '/explore', '/sw.js']) await check(`page ${p}`, async () => (await get(p)).status === 200);
await check('public data is loaded', async () => (await (await get('/api/health')).json()).ok === true);
await check('tenant API needs a login', async () => (await get('/api/v1/sites')).status === 401);
await check('plans', async () => (await (await get('/api/v1/plans')).json()).data.plans.length >= 3);
if (base.startsWith('https:')) {
  await check('metrics are private', async () => [401, 404].includes((await get('/metrics')).status));
  await check('security headers', async () => { const h = (await get('/')).headers; return !!h.get('strict-transport-security') && !!h.get('content-security-policy') && !h.get('x-powered-by'); });
  await check('operator is named', async () => !!(await (await get('/api/v1/operator')).json()).data.name);
  await check('simulation consoles are not public', async () => (await get('/api/ops/state')).status !== 200);
}
process.exitCode = bad ? 1 : 0;
