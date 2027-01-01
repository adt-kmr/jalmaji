// Accounts, sessions, MFA and invitations. Tokens are random, stored only as SHA-256; passwords use scrypt.
import { checkTotp, createBox, hashPassword, newTotpSecret, randomToken, sha256, verifyPassword } from '../core/crypto.js';
import { AppError, badRequest, conflict, forbidden, planLimit, unauthorized } from '../core/errors.js';
import { enqueue } from './jobs.js';
import { limitsOf } from './plans.js';

const HOUR = 3600e3, MAX_FAILS = 10, LOCK_MIN = 15;
const COMMON = /^(password|qwerty|letmein|welcome|admin|aquora|iloveyou|123456|abc123)/i;
export function checkPasswordRules(pw, email) {
  if (pw.length < 12) throw badRequest('Use at least 12 characters for the password');
  if (new Set(pw).size < 5 || (COMMON.test(pw) && pw.length < 18) || pw.toLowerCase().includes(email.split('@')[0]) && email.split('@')[0].length > 3) throw badRequest('That password is too easy to guess');
}

const MAIL = {
  verify: { en: ['Confirm your Aquora account', 'Open this link to confirm your e-mail address (valid for 24 hours). If you did not create an account, ignore this message and do not open the link:'], fr: ['Confirmez votre compte Aquora', 'Ouvrez ce lien pour confirmer votre adresse e-mail (valable 24 heures). Si vous n\'avez pas créé de compte, ignorez ce message et n\'ouvrez pas le lien :'], path: 'verify', hours: 24 },
  reset: { en: ['Reset your Aquora password', 'Open this link to choose a new password (valid for 1 hour). If you did not ask for this, ignore this message:'], fr: ['Réinitialisez votre mot de passe Aquora', "Ouvrez ce lien pour choisir un nouveau mot de passe (valable 1 heure). Si vous n'avez rien demandé, ignorez ce message :"], path: 'reset', hours: 1 },
  invite: { en: ['You are invited to Aquora', 'Open this link to join the team (valid for 7 days):'], fr: ['Vous êtes invité sur Aquora', "Ouvrez ce lien pour rejoindre l'équipe (valable 7 jours) :"], path: 'invite', hours: 168 },
};
const LEGIT = { en: ['Your Aquora account', 'Someone tried to create an account with this address, but you already have one. Sign in, or use "Forgot password". If it was not you, no action is needed.'],
  fr: ['Votre compte Aquora', "Quelqu'un a essayé de créer un compte avec cette adresse, mais vous en avez déjà un. Connectez-vous ou utilisez « Mot de passe oublié ». Si ce n'était pas vous, il n'y a rien à faire."] };

export function createAuth({ db, cfg, metrics }) {
  const box = createBox(cfg.APP_SECRET || 'development-only-secret-not-for-production');
  const ev = (event) => metrics?.auth.inc({ event });

  async function mailToken(q, kind, { email, lang = 'en', org_id = null, role = null }) {
    const token = randomToken(), m = MAIL[kind], [subject, line] = m[lang] || m.en;
    if (kind !== 'invite') await q.query('UPDATE email_tokens SET used_at = now() WHERE email = $1 AND kind = $2 AND used_at IS NULL', [email, kind]);
    await q.query("INSERT INTO email_tokens (token_hash, kind, email, org_id, role, expires_at) VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 hour')", [sha256(token), kind, email, org_id, role, m.hours]);
    // the token is in the URL fragment: browsers never send it to a server or in a Referer
    await enqueue(q, 'email', { to: email, subject, text: `${line}\n\n${cfg.PUBLIC_URL}/app#${m.path}=${token}\n\nAquora` });
  }
  const takeToken = (tx, kind, token) => tx.one('UPDATE email_tokens SET used_at = now() WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now() RETURNING *', [sha256(token), kind]);
  const badLink = () => new AppError(400, 'INVALID_TOKEN', 'This link is not valid any more. Ask for a new one.');

  async function newSession(q, user) {
    const token = randomToken();
    await q.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')", [sha256(token), user.id, cfg.SESSION_DAYS]);
    return token;
  }

  return {
    /** Always looks the same from outside, whether or not the address already has an account. */
    async signup({ email, password, name, org_name, country, standard, lang }) {
      if (!cfg.SIGNUPS_ENABLED) throw forbidden('Sign-up is closed. Contact us for an account.');
      checkPasswordRules(password, email);
      const hash = await hashPassword(password);
      await db.tx(async (tx) => {
        const u = await tx.one('INSERT INTO users (email, password_hash, name, lang) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING id', [email, hash, name, lang]);
        if (!u) {
          const old = await tx.one('SELECT email_verified_at, lang FROM users WHERE email = $1', [email]);
          if (old.email_verified_at) { const [subject, text] = LEGIT[old.lang]; await enqueue(tx, 'email', { to: email, subject, text: `${text}\n\n${cfg.PUBLIC_URL}/app\n\nAquora` }); } else await mailToken(tx, 'verify', { email, lang: old.lang });
          return;
        }
        const org = await tx.one('INSERT INTO organizations (name, country, standard) VALUES ($1, $2, $3) RETURNING id', [org_name, country, standard || (country === 'IN' ? 'bis' : 'who')]);
        await tx.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')", [org.id, u.id]);
        await tx.query("INSERT INTO audit_log (org_id, user_id, action) VALUES ($1, $2, 'org.created')", [org.id, u.id]);
        await mailToken(tx, 'verify', { email, lang });
      });
      ev('signup');
    },

    async verifyEmail(token) {
      await db.tx(async (tx) => {
        const t = await takeToken(tx, 'verify', token); if (!t) throw badLink();
        await tx.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE email = $1', [t.email]);
      });
    },

    async login({ email, password, code }) {
      const u = await db.one('SELECT * FROM users WHERE email = $1', [email]);
      const ok = await verifyPassword(password, u?.password_hash);
      const bad = () => unauthorized('Wrong e-mail or password');
      if (u?.locked_until && u.locked_until > new Date()) { ev('login_locked'); throw bad(); }
      const fail = async () => {
        if (u) await db.query(`UPDATE users SET failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
          locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + $3 * interval '1 minute' ELSE locked_until END WHERE id = $1`, [u.id, MAX_FAILS, LOCK_MIN]);
        ev('login_failed');
      };
      if (!ok) { await fail(); throw bad(); }
      if (!u.email_verified_at) { await db.tx((tx) => mailToken(tx, 'verify', { email, lang: u.lang })); throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your e-mail address first: we have sent you a new link'); }
      if (u.mfa_enabled_at) {
        if (!code) throw new AppError(401, 'MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app');
        if (!(await this.checkSecondFactor(u, code))) { await fail(); throw new AppError(401, 'MFA_INVALID', 'That code is not valid'); }
      }
      await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
      ev('login_ok');
      return newSession(db, u);
    },

    /** A TOTP code (each step usable once) or a one-time recovery code. */
    async checkSecondFactor(u, code) {
      const c = String(code).replace(/\s/g, '');
      if (/^\d{6}$/.test(c)) {
        const step = checkTotp(box.open(u.mfa_secret), c);
        return step != null && (await db.query('UPDATE users SET mfa_last_step = $2 WHERE id = $1 AND mfa_last_step < $2', [u.id, step])).rowCount === 1;
      }
      return (await db.query('UPDATE users SET recovery_hashes = array_remove(recovery_hashes, $2) WHERE id = $1 AND $2 = ANY(recovery_hashes)', [u.id, sha256(c.toLowerCase())])).rowCount === 1;
    },

    async session(token) {
      if (!token || token.length > 100) return null;
      const h = sha256(token);
      const u = await db.one(`SELECT u.id, u.email, u.name, u.lang, u.is_staff, u.mfa_enabled_at, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`, [h]);
      if (u && Date.now() - u.last_seen_at > HOUR) await db.query('UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1', [h]);
      return u;
    },
    logout: (token) => db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token || '')]),
    logoutAll: (userId) => db.query('DELETE FROM sessions WHERE user_id = $1', [userId]),

    async forgot(email) {
      const u = await db.one('SELECT lang FROM users WHERE email = $1', [email]);
      if (u) await db.tx((tx) => mailToken(tx, 'reset', { email, lang: u.lang }));
    },
    async reset(token, password) {
      const peek = await db.one("SELECT email FROM email_tokens WHERE token_hash = $1 AND kind = 'reset' AND used_at IS NULL AND expires_at > now()", [sha256(token)]);
      if (!peek) throw badLink();
      checkPasswordRules(password, peek.email);
      const hash = await hashPassword(password);
      await db.tx(async (tx) => {
        const t = await takeToken(tx, 'reset', token); if (!t) throw badLink();
        // receiving the link also proves the address; every existing session ends
        const u = await tx.one('UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()), failed_logins = 0, locked_until = NULL WHERE email = $1 RETURNING id', [t.email, hash]);
        await tx.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
      });
      ev('password_reset');
    },
    async confirmPassword(userId, password) {
      const u = await db.one('SELECT * FROM users WHERE id = $1', [userId]);
      if (!(await verifyPassword(password, u?.password_hash))) throw forbidden('Wrong password');
      return u;
    },
    async changePassword(userId, current, next, keepToken) {
      const u = await this.confirmPassword(userId, current);
      checkPasswordRules(next, u.email);
      const hash = await hashPassword(next);
      await db.tx(async (tx) => { await tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, hash]); await tx.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, sha256(keepToken)]); });
    },

    async mfaSetup(userId, password) {
      const u = await this.confirmPassword(userId, password);
      if (u.mfa_enabled_at) throw conflict('Two-step sign-in is already on');
      const secret = newTotpSecret();
      await db.query('UPDATE users SET mfa_secret = $2 WHERE id = $1', [userId, box.seal(secret)]);
      return { secret, uri: `otpauth://totp/Aquora:${encodeURIComponent(u.email)}?secret=${secret}&issuer=Aquora` };
    },
    async mfaEnable(userId, code) {
      const u = await db.one('SELECT * FROM users WHERE id = $1', [userId]);
      if (!u.mfa_secret || u.mfa_enabled_at) throw badRequest('Start the set-up first');
      const step = checkTotp(box.open(u.mfa_secret), code);
      if (step == null) throw badRequest('That code is not valid');
      const codes = Array.from({ length: 8 }, () => randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 10));
      await db.query('UPDATE users SET mfa_enabled_at = now(), mfa_last_step = $2, recovery_hashes = $3 WHERE id = $1', [userId, step, codes.map(sha256)]);
      ev('mfa_enabled');
      return codes;
    },
    async mfaDisable(userId, password, code) {
      const u = await this.confirmPassword(userId, password);
      if (!u.mfa_enabled_at) return;
      if (!(await this.checkSecondFactor(u, code))) throw badRequest('That code is not valid');
      await db.query("UPDATE users SET mfa_enabled_at = NULL, mfa_secret = NULL, recovery_hashes = '{}' WHERE id = $1", [userId]);
      ev('mfa_disabled');
    },

    async invite(tx, org, { email, role, lang }) {
      await tx.query('SELECT 1 FROM organizations WHERE id = $1 FOR UPDATE', [org.id]);
      if (await tx.one('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND u.email = $2', [org.id, email])) throw conflict('This person is already in your team');
      await tx.query("UPDATE email_tokens SET used_at = now() WHERE org_id = $1 AND email = $2 AND kind = 'invite' AND used_at IS NULL", [org.id, email]);
      const { n } = await tx.one("SELECT (SELECT count(*) FROM memberships WHERE org_id = $1) + (SELECT count(*) FROM email_tokens WHERE org_id = $1 AND kind = 'invite' AND used_at IS NULL AND expires_at > now()) AS n", [org.id]);
      if (+n >= limitsOf(org).members) throw planLimit('Your plan has no free team seats left');
      await mailToken(tx, 'invite', { email, lang, org_id: org.id, role });
    },
    /** New people choose a password; people with an account prove it with theirs. The link itself proves the address. */
    async acceptInvite({ token, name, password, lang }) {
      const t = await db.one("SELECT email FROM email_tokens WHERE token_hash = $1 AND kind = 'invite' AND used_at IS NULL AND expires_at > now()", [sha256(token)]);
      if (!t) throw badLink();
      const old = await db.one('SELECT * FROM users WHERE email = $1', [t.email]);
      let hash = null;
      if (old?.email_verified_at) { if (!(await verifyPassword(password, old.password_hash))) throw unauthorized('You already have an account: enter its password'); }
      else { checkPasswordRules(password, t.email); hash = await hashPassword(password); }
      await db.tx(async (tx) => {
        const used = await takeToken(tx, 'invite', token); if (!used) throw badLink();
        const u = hash ? await tx.one('INSERT INTO users (email, password_hash, name, lang, email_verified_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, email_verified_at = now() RETURNING id', [t.email, hash, name || t.email.split('@')[0], lang]) : old;
        await tx.query('INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [used.org_id, u.id, used.role]);
        await tx.query("INSERT INTO audit_log (org_id, user_id, action, detail) VALUES ($1, $2, 'member.joined', $3)", [used.org_id, u.id, { role: used.role }]);
      });
    },
    box,
  };
}
