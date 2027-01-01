// Subscriptions through Stripe (worldwide) and Razorpay (India). Card details never touch this server: customers
// pay on the provider's page. A webhook only says "something changed"; the state we store is fetched from the
// provider, so late, repeated or out-of-order events cannot set a wrong plan.
import { hmacHex, safeEqual } from '../core/crypto.js';
import { badRequest, conflict, unavailable } from '../core/errors.js';

export function createBilling({ db, cfg, fetchImpl = globalThis.fetch, log }) {
  const call = async (url, opts) => {
    let r; try { r = await fetchImpl(url, { ...opts, signal: AbortSignal.timeout(15000) }); } catch { throw unavailable('The payment provider did not answer, try again', 'BILLING_UNAVAILABLE'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { log?.error({ provider_status: r.status, provider_code: j.error?.code }, 'payment provider refused a request'); throw unavailable('The payment provider refused the request', 'BILLING_UNAVAILABLE'); }
    return j;
  };
  const stripe = (method, path, form, idem) => call(`https://api.stripe.com/v1/${path}`, { method, headers: { authorization: `Bearer ${cfg.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded', ...(idem ? { 'idempotency-key': idem } : {}) }, body: form && new URLSearchParams(form).toString() });
  const razor = (method, path, body) => call(`https://api.razorpay.com/v1/${path}`, { method, headers: { authorization: `Basic ${Buffer.from(`${cfg.RAZORPAY_KEY_ID}:${cfg.RAZORPAY_KEY_SECRET}`).toString('base64')}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const PRICE = { stripe: { team: cfg.STRIPE_PRICE_TEAM, pro: cfg.STRIPE_PRICE_PRO }, razorpay: { team: cfg.RAZORPAY_PLAN_TEAM, pro: cfg.RAZORPAY_PLAN_PRO } };
  const planOf = (provider, priceId) => Object.entries(PRICE[provider]).find(([, id]) => id && id === priceId)?.[0] || null;
  const uuid = (s) => (/^[0-9a-f-]{36}$/.test(s || '') ? s : null);

  async function apply(provider, orgId, { sub, customer = null, plan, status, end }) {
    await db.tx(async (tx) => {
      const org = await tx.one('SELECT * FROM organizations WHERE id = $1 FOR UPDATE', [orgId]);
      if (!org) { log?.error({ provider }, 'billing event for an unknown organisation'); return; }
      // an old subscription ending must not cancel a newer one
      if (org.billing_subscription_id && org.billing_subscription_id !== sub && status === 'canceled') return;
      await tx.query('UPDATE organizations SET plan = $2, plan_status = $3, billing_provider = $4, billing_customer_id = COALESCE($5, billing_customer_id), billing_subscription_id = $6, current_period_end = $7 WHERE id = $1', [orgId, plan, status, provider, customer, sub, end]);
      await tx.query("INSERT INTO audit_log (org_id, action, detail) VALUES ($1, 'billing.updated', $2)", [orgId, { provider, plan, status }]);
    });
  }
  async function syncStripe(subId) {
    const s = await stripe('GET', `subscriptions/${encodeURIComponent(subId)}`);
    const item = s.items?.data?.[0], plan = planOf('stripe', item?.price?.id), orgId = uuid(s.metadata?.org_id);
    if (!orgId || !plan) { log?.error({ sub: subId }, 'Stripe subscription without a known organisation or price'); return; }
    const end = item.current_period_end || s.current_period_end;
    const status = { active: 'active', trialing: 'active', past_due: 'past_due', unpaid: 'past_due' }[s.status] || (s.status === 'canceled' ? 'canceled' : null);
    if (!status) return;   // incomplete: nothing has been paid yet
    await apply('stripe', orgId, { sub: s.id, customer: typeof s.customer === 'string' ? s.customer : s.customer?.id, plan, status, end: end ? new Date((s.ended_at ? Math.min(end, s.ended_at) : end) * 1000) : null });
  }
  async function syncRazorpay(subId) {
    const s = await razor('GET', `subscriptions/${encodeURIComponent(subId)}`);
    const plan = planOf('razorpay', s.plan_id), orgId = uuid(s.notes?.org_id);
    if (!orgId || !plan) { log?.error({ sub: subId }, 'Razorpay subscription without a known organisation or plan'); return; }
    const status = { active: 'active', pending: 'past_due', halted: 'past_due', cancelled: 'canceled', completed: 'canceled', expired: 'canceled' }[s.status];
    if (!status || !s.current_end) return;   // created / authenticated: not charged yet
    await apply('razorpay', orgId, { sub: s.id, customer: s.customer_id || null, plan, status, end: new Date(s.current_end * 1000) });
  }
  /** Handle an event once. If handling fails the record is rolled back with an error status, so the provider retries. */
  async function once(provider, id, fn) {
    if (!id) throw badRequest('Missing event id');
    if (await db.one('SELECT 1 FROM billing_events WHERE provider = $1 AND event_id = $2', [provider, id])) return;
    await fn();
    await db.query('INSERT INTO billing_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [provider, id]);
  }

  return {
    providers: { stripe: cfg.stripe, razorpay: cfg.razorpay },
    async checkout(org, user, { plan, provider }) {
      if (!cfg[provider]) throw unavailable('This payment method is not available yet. Contact us to subscribe.', 'BILLING_NOT_CONFIGURED');
      if (org.billing_subscription_id && org.plan !== 'free' && org.plan_status !== 'canceled') throw conflict('You already have a subscription: change or cancel it first');
      if (provider === 'stripe') {
        const s = await stripe('POST', 'checkout/sessions', { mode: 'subscription', 'line_items[0][price]': PRICE.stripe[plan], 'line_items[0][quantity]': '1', client_reference_id: org.id,
          'subscription_data[metadata][org_id]': org.id, ...(org.billing_provider === 'stripe' && org.billing_customer_id ? { customer: org.billing_customer_id } : { customer_email: user.email }),
          success_url: `${cfg.PUBLIC_URL}/app#billing=done`, cancel_url: `${cfg.PUBLIC_URL}/app#billing`, allow_promotion_codes: 'true' });
        return { url: s.url };
      }
      const s = await razor('POST', 'subscriptions', { plan_id: PRICE.razorpay[plan], total_count: 120, customer_notify: 1, notes: { org_id: org.id } });
      return { url: s.short_url };
    },
    /** Stripe: their portal (invoices, card, cancel). Razorpay has no portal: cancel at the end of the period. */
    async manage(org) {
      if (!org.billing_subscription_id) throw badRequest('There is no subscription to manage');
      if (org.billing_provider === 'stripe') return { url: (await stripe('POST', 'billing_portal/sessions', { customer: org.billing_customer_id, return_url: `${cfg.PUBLIC_URL}/app#billing` })).url };
      if (org.billing_provider === 'razorpay') { await razor('POST', `subscriptions/${encodeURIComponent(org.billing_subscription_id)}/cancel`, { cancel_at_cycle_end: 1 }); return { cancelled_at_period_end: true }; }
      throw badRequest('Your plan is invoiced: contact us to change it');
    },
    async stripeWebhook(raw, header) {
      if (!cfg.stripe) throw unavailable('Not configured');
      const parts = String(header || '').split(',').map((x) => x.split('=')), t = parts.find(([k]) => k === 't')?.[1];
      const good = t && Math.abs(Date.now() / 1000 - +t) < 300 && parts.some(([k, v]) => k === 'v1' && safeEqual(v, hmacHex(cfg.STRIPE_WEBHOOK_SECRET, `${t}.${raw}`)));
      if (!good) throw badRequest('Bad signature');
      const e = JSON.parse(raw), o = e.data?.object || {};
      const sub = e.type?.startsWith('customer.subscription.') ? o.id : e.type === 'checkout.session.completed' ? o.subscription : e.type?.startsWith('invoice.') ? o.subscription || o.parent?.subscription_details?.subscription : null;
      await once('stripe', e.id, async () => { if (sub) await syncStripe(typeof sub === 'string' ? sub : sub.id); });
    },
    async razorpayWebhook(raw, signature, eventId) {
      if (!cfg.razorpay) throw unavailable('Not configured');
      if (!signature || !safeEqual(signature, hmacHex(cfg.RAZORPAY_WEBHOOK_SECRET, raw))) throw badRequest('Bad signature');
      const e = JSON.parse(raw), sub = e.payload?.subscription?.entity?.id;
      await once('razorpay', eventId, async () => { if (sub) await syncRazorpay(sub); });
    },
  };
}
