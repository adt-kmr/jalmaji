import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hmacHex } from '../lib/core/crypto.js';
import { needsDb, platform } from './helpers.js';

describe('billing', needsDb, () => {
  let p, o; const subs = {};
  const billingFetch = async (url, init) => {
    const body = url.includes('/checkout/sessions') ? { url: 'https://checkout.stripe.com/c/x', form: init.body } : /subscriptions\/(\w+)$/.test(url) ? subs[/(\w+)$/.exec(url)[1]] : null;
    return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 404, json: async () => ({ error: { code: 'x' } }) };
  };
  before(async () => { p = await platform({ billingFetch, env: { COMMERCIAL_USE: 'true', OPEN_METEO_API_KEY: 'test', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_PRICE_TEAM: 'price_team', STRIPE_PRICE_PRO: 'price_pro', RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'x', RAZORPAY_WEBHOOK_SECRET: 'rz', RAZORPAY_PLAN_TEAM: 'plan_team', RAZORPAY_PLAN_PRO: 'plan_pro' } }); o = await p.owner('pay@example.org', 'Pay Org'); });
  after(() => p?.close());
  const stripe = (e, secret = 'whsec_x', t = Math.floor(Date.now() / 1000)) => { const raw = JSON.stringify(e); return p.client().post('/api/v1/billing/stripe/webhook', raw, { 'stripe-signature': `t=${t},v1=${hmacHex(secret, `${t}.${raw}`)}` }); };
  const plan = async () => (await o.get('/api/v1/me')).data.organisation;

  test('checkout goes to the provider page', async () => { assert.match((await o.post('/api/v1/billing/checkout', { plan: 'team', provider: 'stripe' })).data.url, /^https:\/\/checkout\.stripe\.com/); });
  test('forged and old webhooks are refused', async () => {
    const e = { id: 'evt_0', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
    assert.equal((await stripe(e, 'wrong')).status, 400); assert.equal((await stripe(e, 'whsec_x', Math.floor(Date.now() / 1000) - 1000)).status, 400); assert.equal((await plan()).plan, 'free');
  });
  test('the plan follows the provider state, whatever the event claims or how often it comes', async () => {
    subs.sub_1 = { id: 'sub_1', status: 'active', customer: 'cus_1', metadata: { org_id: o.org }, items: { data: [{ price: { id: 'price_team' }, current_period_end: Math.floor(Date.now() / 1000) + 86400 * 30 }] } };
    const e = { id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'canceled' } } };
    for (let i = 0; i < 3; i++) assert.equal((await stripe(e)).status, 200);
    assert.equal((await plan()).plan, 'team'); assert.equal((await p.db.one("SELECT count(*)::int AS n FROM audit_log WHERE action = 'billing.updated'")).n, 1);
    assert.equal((await o.post('/api/v1/billing/checkout', { plan: 'pro', provider: 'stripe' })).status, 409);
    subs.sub_1.items.data[0].price.id = 'price_pro'; await stripe({ ...e, id: 'evt_2' }); assert.equal((await plan()).plan, 'pro');
    subs.sub_1.status = 'canceled'; subs.sub_1.ended_at = Math.floor(Date.now() / 1000) - 30 * 86400; await stripe({ ...e, id: 'evt_3', type: 'customer.subscription.deleted' }); assert.equal((await plan()).plan, 'free');
  });
  test('a provider outage makes the webhook fail, so the provider sends it again', async () => {
    const e = { id: 'evt_9', type: 'customer.subscription.updated', data: { object: { id: 'sub_missing' } } };
    assert.equal((await stripe(e)).status, 503); assert.equal((await p.db.one("SELECT count(*)::int AS n FROM billing_events WHERE event_id = 'evt_9'")).n, 0);
  });
  test('Razorpay subscription', async () => {
    subs.sub_rz = { id: 'sub_rz', plan_id: 'plan_team', status: 'active', customer_id: 'c', notes: { org_id: o.org }, current_end: Math.floor(Date.now() / 1000) + 86400 };
    const raw = JSON.stringify({ event: 'subscription.charged', payload: { subscription: { entity: { id: 'sub_rz' } } } }), h = { 'x-razorpay-event-id': 'e1' };
    assert.equal((await p.client().post('/api/v1/billing/razorpay/webhook', raw, { ...h, 'x-razorpay-signature': 'bad' })).status, 400);
    assert.equal((await p.client().post('/api/v1/billing/razorpay/webhook', raw, { ...h, 'x-razorpay-signature': hmacHex('rz', raw) })).status, 200);
    assert.deepEqual([(await plan()).plan, (await plan()).billing_provider], ['team', 'razorpay']);
  });
});
