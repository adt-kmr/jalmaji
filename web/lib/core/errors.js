// Errors that are safe to show to a client. Anything else becomes a plain 500 with a request id.
export class AppError extends Error {
  constructor(status, code, message, details) { super(message); this.name = 'AppError'; this.status = status; this.code = code; this.details = details; }
}
export const badRequest = (m, d) => new AppError(400, 'VALIDATION_ERROR', m, d);
export const unauthorized = (m = 'Sign in to continue') => new AppError(401, 'UNAUTHENTICATED', m);
export const forbidden = (m = 'You do not have access to this') => new AppError(403, 'FORBIDDEN', m);
export const notFound = (m = 'Not found') => new AppError(404, 'NOT_FOUND', m);
export const conflict = (m) => new AppError(409, 'CONFLICT', m);
export const planLimit = (m) => new AppError(402, 'PLAN_LIMIT', m);
export const tooMany = (m = 'Too many requests, please wait a minute') => new AppError(429, 'RATE_LIMITED', m);
export const unavailable = (m, code = 'SERVICE_UNAVAILABLE') => new AppError(503, code, m);
