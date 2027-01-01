// E-mail, SMS and webhook delivery. Each sender throws on failure, so the job queue retries it; none pretends to have sent.
import nodemailer from 'nodemailer';
import { hmacHex } from '../core/crypto.js';
import { postPublic } from '../core/net.js';

export function createMailer(cfg, log) {
  if (!cfg.SMTP_URL) return { enabled: false, async send(m) {
    if (cfg.prod) throw new Error('e-mail is not configured');
    log?.warn({ subject: m.subject }, `no SMTP_URL: e-mail not sent. Development copy:\n${m.text}`);
  } };
  const t = nodemailer.createTransport(cfg.SMTP_URL, { connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000, disableFileAccess: true, disableUrlAccess: true });
  return { enabled: true, send: ({ to, subject, text }) => t.sendMail({ from: cfg.MAIL_FROM, to, subject, text }), check: () => t.verify() };
}

export function createSms(cfg, fetchImpl = globalThis.fetch) {
  const post = async (url, headers, body) => {
    const r = await fetchImpl(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    if (!r.ok) throw new Error(`SMS provider answered HTTP ${r.status}`);
    try { return JSON.parse(text); } catch { return {}; }
  };
  const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null)).toString();
  const FORM = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  const send = {
    twilio: (to, text) => post(`https://api.twilio.com/2010-04-01/Accounts/${cfg.TWILIO_ACCOUNT_SID}/Messages.json`,
      { ...FORM, authorization: `Basic ${Buffer.from(`${cfg.TWILIO_ACCOUNT_SID}:${cfg.TWILIO_AUTH_TOKEN}`).toString('base64')}` }, form({ To: to, From: cfg.TWILIO_FROM, Body: text })),
    // India: TRAI's DLT rules allow only pre-registered templates; ours has one variable, "message"
    msg91: async (to, text) => { const j = await post('https://control.msg91.com/api/v5/flow', { authkey: cfg.MSG91_AUTH_KEY, 'content-type': 'application/json', accept: 'application/json' },
      JSON.stringify({ template_id: cfg.MSG91_TEMPLATE_ID, recipients: [{ mobiles: to.slice(1), message: text }] })); if (j.type === 'error') throw new Error('MSG91 refused the message'); },
    africastalking: async (to, text) => { const j = await post('https://api.africastalking.com/version1/messaging', { ...FORM, apiKey: cfg.AT_API_KEY }, form({ username: cfg.AT_USERNAME, to, message: text, from: cfg.AT_SENDER_ID }));
      const s = j.SMSMessageData?.Recipients?.[0]?.statusCode; if (![100, 101, 102].includes(s)) throw new Error(`Africa's Talking refused the message (${s ?? 'no recipient'})`); },
  }[cfg.SMS_PROVIDER];
  return { enabled: !!send, send: async (to, text) => { if (!send) throw new Error('SMS is not configured'); await send(to, text.slice(0, 300)); } };
}

/** Signed like Stripe's: X-Aquora-Signature: t=<unix>,v1=<hmac of "t.body">. docs/API.md shows how to verify it. */
export async function sendWebhook(url, secret, id, event, post = postPublic) {
  const body = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
  const status = await post(url, body, { 'x-aquora-event-id': id, 'x-aquora-signature': `t=${t},v1=${hmacHex(secret, `${t}.${body}`)}` });
  if (status < 200 || status >= 300) throw new Error(`webhook answered HTTP ${status}`);
}
