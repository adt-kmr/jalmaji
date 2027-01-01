// What each plan includes. Enforced on the server (service.js); the pricing page and the console read this same list.
// Prices here are for display: the amount charged is the one configured at Stripe / Razorpay, so change both.
export const PLANS = {
  free: { name: 'Community', usd: 0, inr: 0, limits: { sites: 2, members: 3, api_calls: 500, sms: 0, assess_hours: 24, api_per_min: 20, webhooks: false, reports: false } },
  team: { name: 'Team', usd: 79, inr: 4999, limits: { sites: 15, members: 10, api_calls: 10000, sms: 200, assess_hours: 12, api_per_min: 60, webhooks: true, reports: true } },
  pro: { name: 'Pro', usd: 299, inr: 19999, limits: { sites: 75, members: 50, api_calls: 100000, sms: 1000, assess_hours: 6, api_per_min: 300, webhooks: true, reports: true } },
  enterprise: { name: 'Enterprise & Government', usd: null, inr: null, limits: { sites: 5000, members: 1000, api_calls: 2000000, sms: 20000, assess_hours: 6, api_per_min: 1200, webhooks: true, reports: true } },
};
const GRACE_MS = 7 * 86400e3;

/** The plan in force now. A failed payment keeps the plan for 7 days after the paid period; then the free limits apply. No data is deleted. */
export function effectivePlan(org, now = Date.now()) {
  if (org.plan === 'free' || org.billing_provider === 'invoice') {
    const lapsed = org.plan !== 'free' && org.current_period_end && +new Date(org.current_period_end) + GRACE_MS < now;
    return lapsed ? 'free' : org.plan;
  }
  const end = org.current_period_end ? +new Date(org.current_period_end) : 0;
  if (org.plan_status === 'active') return !end || end + GRACE_MS > now ? org.plan : 'free';
  if (org.plan_status === 'canceled') return end > now ? org.plan : 'free';
  return end + GRACE_MS > now ? org.plan : 'free';
}
export const limitsOf = (org) => PLANS[effectivePlan(org)].limits;
