// Structured JSON logs. Secrets and personal data are redacted by path; never log request bodies.
import pino from 'pino';

export function createLogger({ level = 'info', env = 'development', role = 'all', stream } = {}) {
  return pino({
    level, base: { service: 'aquora-web', env, role }, timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: ['password', 'token', 'secret', 'authorization', 'cookie', 'email', 'phone', '*.password', '*.token', '*.secret', '*.authorization', '*.cookie', '*.email', '*.phone',
      'req.headers.authorization', 'req.headers.cookie'], censor: '[redacted]' },
  }, stream);
}
// console-shaped wrapper for modules that expect console (assistant, telegram, pilot)
export const asConsole = (log) => ({ log: (m) => log.info(m), info: (m) => log.info(m), warn: (m) => log.warn(m), error: (m) => log.error(m) });
