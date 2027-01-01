# Security

To report a problem, write to the operator address on the service's `/terms` page. Please do not open a public issue.

| Threat | Protection | Checked by |
|---|---|---|
| One customer reads another's data | `org_id` in every query; composite foreign keys; other organisations' ids answer 404 | `platform.test.js` |
| Role misuse | Five roles, enforced on the server. Only owners manage administrators; the last owner cannot leave | `platform.test.js` |
| Password guessing | scrypt; 12 characters; lock for 15 minutes after 10 failures; 20 attempts per address in 5 minutes | Tests, and probes with a forged `X-Forwarded-For` |
| Stolen password | Two-step sign-in (TOTP), codes work once, recovery codes hashed, secret encrypted | `platform.test.js` |
| Account discovery | Sign-up and password reset answer the same for known and unknown addresses | `platform.test.js` |
| Stolen session | `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax` cookie; only a hash is stored; password change ends other sessions | `e2e.js` |
| Cross-site requests | `SameSite`, plus refusal of foreign `Sec-Fetch-Site` or `Origin` when a cookie is present | Probe: 403 |
| Script injection | CSP `script-src 'self'`, escaping, no third-party scripts | Header check in `smoke.js` |
| SQL injection | Parameters only | Review |
| Customer webhooks reaching internal addresses | https only; the address is checked again at connection time; no redirects | `core.test.js` |
| Forged payment or webhook events | Signature on the raw body, time window, each event once | `billing.test.js` |
| Overload | Body limits, rate limits, bounded queues, timeouts, bulkheads | Load tests, `resilience.test.js` |
| Spreadsheet formulas in CSV | Cells starting with `= + - @` are neutralised | Tests |
| Tampered model | SHA-256 from the registry. Python loads its joblib file only when it matches `MODEL_SHA256` | Tests |
| Container break-out | Non-root, read-only, no capabilities; the database is on a network without internet | Running stack |
| Vulnerable packages | npm audit, pip-audit, Trivy, gitleaks, Dependabot in CI | Run 1 January 2027, below |

## Scan results, 1 January 2027

Web npm packages: 0. Python lock file: 0. Images (web, model API, backup): 0 fixable high or critical. Git history: no secrets. Voice agent: 7 moderate advisories in LiveKit's own dependencies (file-name patterns, not reachable from a call), no high ones after overriding `sharp` and `adm-zip`.

## Known gaps

- No outside penetration test. Get one before selling to governments.
- Rate limits are per process: with several web containers the limits multiply.
- `style-src 'unsafe-inline'` remains, because pages use inline styles. Scripts are strict.
- Two-step sign-in is optional for customers. It is required for staff.
- The database disk is not encrypted by Aquora: use your provider's disk encryption.
- Backups from before a deletion still hold the deleted data until they expire.
