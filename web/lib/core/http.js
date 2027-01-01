// Cross-cutting HTTP middleware: request ids, access log + metrics, security headers, rate limits, origin checks.
import { randomUUID } from 'node:crypto';
import { forbidden, tooMany } from './errors.js';

export function requestContext({ log, metrics }) {
  return (req, res, next) => {
    const given = req.get('x-request-id');
    req.id = given && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
    res.set('X-Request-Id', req.id);
    const t0 = process.hrtime.bigint();
    let logged = false;
    const done = () => {
      if (logged) return; logged = true;
      const s = Number(process.hrtime.bigint() - t0) / 1e9;
      // the matched pattern keeps ids and tokens in paths out of logs and metrics
      const route = req.route?.path ? `${req.baseUrl || (req.originalUrl.startsWith('/api/v1/') ? '/api/v1' : '')}${typeof req.route.path === 'string' ? req.route.path : 'pattern'}` : req.path.startsWith('/api') ? 'unmatched' : 'static';
      metrics?.http.observe({ method: req.method, route, status: res.statusCode }, s);
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : route === 'static' ? 'debug' : 'info';
      log?.[level]({ request_id: req.id, method: req.method, route, status: res.statusCode, ms: Math.round(s * 1000), org: req.org?.id, user: req.user?.id, error_code: res.locals.code, aborted: res.writableEnded ? undefined : true }, 'request');
    };
    res.on('finish', done); res.on('close', done);
    next();
  };
}

export function securityHeaders({ prod }) {
  return (req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      ...(prod ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
    });
    next();
  };
}

/** Fixed-window limiter with bounded memory. Per process: with N web instances the effective limit is up to N times this. */
export function rateLimiter({ max, windowMs = 60_000, key = (req) => req.ip, maxKeys = 50_000, message }) {
  const hits = new Map();
  return (req, res, next) => {
    const k = key(req), now = Date.now();
    let w = hits.get(k);
    if (!w || now >= w.reset) { hits.delete(k); if (hits.size >= maxKeys) hits.delete(hits.keys().next().value); w = { n: 0, reset: now + windowMs }; hits.set(k, w); }
    const limit = typeof max === 'function' ? max(req) : max;
    if (++w.n > limit) { res.set('Retry-After', String(Math.ceil((w.reset - now) / 1000))); return next(tooMany(message)); }
    next();
  };
}

/** CSRF: a browser request that changes something with a cookie must come from our own pages. */
export function sameOrigin(publicUrl) {
  const allowed = new URL(publicUrl).origin;
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.headers.cookie) return next();
    const site = req.get('sec-fetch-site'), origin = req.get('origin');
    if (site ? site === 'same-origin' : !origin || origin === allowed) return next();
    next(forbidden('Cross-site request refused'));
  };
}

/** Bulkhead: at most `max` running and `queue` waiting; beyond that, fail fast. */
export function bulkhead(max, queue, makeError) {
  let active = 0; const waiting = [];
  return async (fn) => {
    if (active >= max) { if (waiting.length >= queue) throw makeError(); await new Promise((r) => waiting.push(r)); } else active++;
    try { return await fn(); } finally { const n = waiting.shift(); if (n) n(); else active--; }
  };
}
