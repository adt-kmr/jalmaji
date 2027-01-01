// All configuration in one place: read from the environment, validated once at start-up.
// A missing or unsafe value stops the process with a readable list, never a half-configured server.
// docs/ENVIRONMENT_VARIABLES.md describes every variable; keep the two in step.
import { z } from 'zod';

const bool = (def) => z.enum(['true', 'false', '1', '0']).default(def ? 'true' : 'false').transform((v) => v === 'true' || v === '1');
const optBool = z.enum(['true', 'false', '1', '0']).optional().transform((v) => (v == null ? undefined : v === 'true' || v === '1'));
const int = (min, max, def) => z.coerce.number().int().min(min).max(max).default(def);
const str = z.string().trim().min(1).optional();
const httpUrl = z.string().trim().refine((v) => { try { return ['http:', 'https:'].includes(new URL(v).protocol); } catch { return false; } }, 'must be an http(s) URL').transform((v) => v.replace(/\/+$/, ''));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PROCESS_ROLE: z.enum(['all', 'web', 'worker']).default('all'),
  PORT: int(1, 65535, 3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  PUBLIC_URL: httpUrl.default('http://localhost:3000'),
  TRUST_PROXY_HOPS: int(0, 5, 0),
  SHUTDOWN_TIMEOUT_MS: int(1000, 120000, 15000),
  REQUEST_TIMEOUT_MS: int(5000, 300000, 90000),

  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must start with postgres://').optional(),
  DATABASE_SSL: z.enum(['disable', 'require', 'verify']).default('disable'),
  DB_POOL_MAX: int(1, 100, 10),
  DB_STATEMENT_TIMEOUT_MS: int(100, 120000, 10000),
  DB_CONNECT_TIMEOUT_MS: int(100, 60000, 5000),

  APP_SECRET: z.string().min(32, 'needs at least 32 characters (openssl rand -hex 32)').optional(),
  SESSION_DAYS: int(1, 90, 14),
  SIGNUPS_ENABLED: bool(true),
  METRICS_TOKEN: z.string().min(16).optional(),

  // who runs this server: shown on the terms and privacy pages
  OPERATOR_NAME: str, OPERATOR_ADDRESS: str, OPERATOR_EMAIL: z.email().optional(),

  // licensing: see docs/ENVIRONMENT_VARIABLES.md
  COMMERCIAL_USE: optBool,
  OPEN_METEO_API_KEY: str,
  WHO_DATA_LICENSED: bool(false),
  CHEMISTRY_MODEL_RIGHTS_CONFIRMED: bool(false),
  OVERPASS_URLS: z.string().default('https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter')
    .transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(httpUrl).min(1).max(5)),

  // who may open the simulated Ops and Drone Command consoles
  SIMULATION_ACCESS: z.enum(['public', 'staff', 'off']).optional(),

  SMTP_URL: z.string().regex(/^smtps?:\/\//, 'must start with smtp:// or smtps://').optional(),
  MAIL_FROM: z.string().default('Aquora <no-reply@localhost>'),
  SMS_PROVIDER: z.enum(['none', 'twilio', 'msg91', 'africastalking']).default('none'),
  TWILIO_ACCOUNT_SID: str, TWILIO_AUTH_TOKEN: str, TWILIO_FROM: str,
  MSG91_AUTH_KEY: str, MSG91_TEMPLATE_ID: str,
  AT_USERNAME: str, AT_API_KEY: str, AT_SENDER_ID: str,

  STRIPE_SECRET_KEY: str, STRIPE_WEBHOOK_SECRET: str, STRIPE_PRICE_TEAM: str, STRIPE_PRICE_PRO: str,
  RAZORPAY_KEY_ID: str, RAZORPAY_KEY_SECRET: str, RAZORPAY_WEBHOOK_SECRET: str, RAZORPAY_PLAN_TEAM: str, RAZORPAY_PLAN_PRO: str,

  TELEGRAM_BOT_TOKEN: str, TELEGRAM_WEBHOOK_URL: httpUrl.optional(),
  IVR_WEBHOOK_SECRET: z.string().min(16).optional(),
  VOICE_AGENT_TOKEN: z.string().min(16).optional(),
  LLM_URL: str, LLM_MODEL: str, LLM_API: z.enum(['ollama', 'openai']).optional(), LLM_KEY: str, LLM_TIMEOUT_MS: int(1000, 120000, 25000),

  ML_API_URL: httpUrl.optional(), ML_API_KEY: str,
  DATA_DIR: str, PILOT_SITES: str,
  RETENTION_ASSESSMENT_DAYS: int(30, 3650, 730),
  RETENTION_AUDIT_DAYS: int(90, 3650, 730),
});

export class ConfigError extends Error {
  constructor(problems) { super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`); this.name = 'ConfigError'; this.problems = problems; }
}

export function loadConfig(env = process.env) {
  // an empty line in an .env file (KEY=) means "not set"
  const clean = Object.fromEntries(Object.entries(env).filter(([k, v]) => k in schema.shape && v !== undefined && String(v).trim() !== ''));
  const r = schema.safeParse(clean);
  if (!r.success) throw new ConfigError(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const c = r.data, prod = c.NODE_ENV === 'production' || c.NODE_ENV === 'staging', bad = [];
  const need = (ok, msg) => { if (!ok) bad.push(msg); };
  const together = (keys) => { const set = keys.filter((k) => c[k]); if (set.length && set.length < keys.length) bad.push(`${keys.filter((k) => !c[k]).join(', ')}: required because ${set[0]} is set`); return set.length === keys.length; };

  if (prod) {
    need(c.DATABASE_URL, 'DATABASE_URL: required in production (the JSON file store is for local development only)');
    need(c.APP_SECRET, 'APP_SECRET: required in production');
    need(c.PUBLIC_URL.startsWith('https://'), 'PUBLIC_URL: must be https:// in production');
    need(c.METRICS_TOKEN, 'METRICS_TOKEN: required in production');
    need(c.COMMERCIAL_USE !== undefined, 'COMMERCIAL_USE: say true or false explicitly; it decides which data sources may be used');
    if (c.PROCESS_ROLE !== 'web' || c.SIGNUPS_ENABLED) need(c.SMTP_URL, 'SMTP_URL: required in production (sign-up, password reset and alerts send e-mail)');
    for (const k of ['OPERATOR_NAME', 'OPERATOR_ADDRESS', 'OPERATOR_EMAIL']) need(c[k], `${k}: required in production (the legal pages must say who runs the service)`);
    if (c.ML_API_URL) need((c.ML_API_KEY || '').length >= 32, 'ML_API_KEY: 32+ characters required when ML_API_URL is set');
    if (c.TELEGRAM_WEBHOOK_URL) need(c.TELEGRAM_WEBHOOK_URL.startsWith('https://'), 'TELEGRAM_WEBHOOK_URL: must be https://');
  }
  const stripe = together(['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_TEAM', 'STRIPE_PRICE_PRO']);
  const razorpay = together(['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'RAZORPAY_PLAN_TEAM', 'RAZORPAY_PLAN_PRO']);
  if (c.COMMERCIAL_USE) need(c.OPEN_METEO_API_KEY, 'OPEN_METEO_API_KEY: required when COMMERCIAL_USE=true (the free Open-Meteo API is for non-commercial use only)');
  if (stripe || razorpay) need(c.COMMERCIAL_USE, 'COMMERCIAL_USE: must be true when billing is configured');
  const smsKeys = { twilio: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'], msg91: ['MSG91_AUTH_KEY', 'MSG91_TEMPLATE_ID'], africastalking: ['AT_USERNAME', 'AT_API_KEY'] }[c.SMS_PROVIDER] || [];
  for (const k of smsKeys) need(c[k], `${k}: required when SMS_PROVIDER=${c.SMS_PROVIDER}`);
  if (bad.length) throw new ConfigError(bad);

  return Object.freeze({ ...c, prod, commercial: !!c.COMMERCIAL_USE, simulationAccess: c.SIMULATION_ACCESS || (prod ? 'staff' : 'public'),
    // the licence gates: outside commercial use everything runs as before
    whoAllowed: !c.COMMERCIAL_USE || c.WHO_DATA_LICENSED, chemistryAllowed: !c.COMMERCIAL_USE || c.CHEMISTRY_MODEL_RIGHTS_CONFIRMED,
    stripe, razorpay });
}
