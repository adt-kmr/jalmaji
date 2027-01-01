// A customer's whole journey against a running stack whose mail goes to Mailpit (CI, or a local copy of production).
//   node scripts/e2e.js <base-url> <mailpit-url>      Creates test data: never point it at the live service.
import assert from 'node:assert/strict';
const [base, mail] = process.argv.slice(2); if (!mail) { console.error('usage: e2e.js <base-url> <mailpit-url>'); process.exit(2); }
const email = `e2e-${Date.now()}@example.org`, password = 'quiet river stone lamp'; let cookie = '';
const call = async (m, p, body) => { const r = await fetch(`${base}/api/v1${p}`, { method: m, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const c = r.headers.getSetCookie()[0]; if (c) cookie = c.split(';')[0]; const j = await r.json(); assert.ok(r.ok, `${m} ${p}: ${JSON.stringify(j)}`); return { data: j.data, set: c }; };
const until = async (what, fn, s = 60) => { for (let i = 0; i < s * 2; i++) { const r = await fn(); if (r) return r; await new Promise((x) => setTimeout(x, 500)); } throw new Error(`${what} did not happen in ${s} s`); };
const inbox = (text) => until(`e-mail "${text}"`, async () => { const l = await (await fetch(`${mail}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json(); for (const m of l.messages) { const b = await (await fetch(`${mail}/api/v1/message/${m.ID}`)).json(); if (b.Text.includes(text) || b.Subject.includes(text)) return b; } return null; });
await call('POST', '/auth/signup', { email, password, name: 'E2E', org_name: 'E2E Water', country: 'IN', accept_terms: true });
await call('POST', '/auth/verify', { token: /#verify=([\w-]+)/.exec((await inbox('#verify=')).Text)[1] }); console.log('ok    sign-up and e-mail confirmation');
const { set } = await call('POST', '/auth/login', { email, password }); if (base.startsWith('https:')) { assert.match(set, /^__Host-/); assert.match(set, /Secure/); assert.match(set, /HttpOnly/); } console.log('ok    sign-in with a protected cookie');
const s = (await call('POST', '/sites', { code: 'E2E-1', name: 'Test well', lat: 12.97, lon: 77.59, source_type: 'well' })).data;
await call('POST', '/org/channels', { kind: 'email', target: email });
await call('POST', '/readings', { site_id: s.id, readings: { ecoli_cfu_100ml: 3 } }); await inbox('BOIL BEFORE DRINKING'); console.log('ok    a bad test sends an alert e-mail');
const a = await until('assessment', async () => { const d = (await call('GET', `/sites/${s.id}`)).data; return d.assessment && d; }, 90); assert.ok(['boil', 'unsafe'].includes(a.status.level)); console.log(`ok    assessed from live data: ${a.status.level}, ${a.assessment.sources.filter((x) => x.ok).length}/${a.assessment.sources.length} sources`);
const [al] = (await call('GET', '/alerts?status=open')).data.items; await call('POST', `/alerts/${al.id}/acknowledge`, {}); console.log('ok    alert acknowledged');
await call('POST', '/org/delete', { password, confirm_name: 'E2E Water' }); await call('POST', '/me/delete', { password }); console.log('ok    organisation and account deleted');
