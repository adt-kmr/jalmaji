# Production readiness, 1 January 2027

**Verdict.** The software is ready to be put on a server for a free pilot. It is **not ready to take money** until the data rights, one payment provider and the legal pages are settled.

## Implemented and verified

Everything here was run locally, on the production images where that matters.

| Area | Evidence |
|---|---|
| Original features and API | The original 43 Node and 29 Python tests still pass (now 87 and 34) |
| Accounts, roles, two-step sign-in, tenant isolation, API keys, plan limits, audit log | Automated tests; journey through the running stack |
| Water points, tests with review, alerts, e-mail delivery, compliance reports | Same; e-mail went to a local test mailbox |
| Safety rules: untested is never "safe", public tests only tighten, poisons persist | Tests and browser |
| Console in English and French, offline recording, phone width | Browser; Chromium only |
| Containers (web, worker, model API, backup): non-root, read-only, no fixable high or critical findings | Built, run and scanned |
| Backup, encryption, restore | Restored; wrong passphrase and overwriting refused |
| Deploy, upgrade, failed release with automatic return, rollback | Drilled |
| Clean stop, database outage, worker crash, failing sources | Drills and tests |
| Load, spike, stress, one-minute soak | [TESTING.md](TESTING.md) |
| Metrics scraped, alert rules valid, Grafana starts | Checked in the stack |

## Implemented but not fully verified

- **CI and release workflows:** checked by a linter; never run on GitHub.
- **Grafana panels** were not reviewed with real traffic, and no alert has reached a person.
- **Long running:** one minute shows no fast leak, not the absence of a slow one.
- **Limits in the standards file**, several from memory: a laboratory must check them.
- **French texts of the console and legal pages:** not reviewed by a native speaker or a lawyer.
- **Accessibility and other browsers:** no audit with a screen reader, none in Safari or Firefox.
- **Voice agent:** its image builds (2.9 GB), starts as non-root and loads; it passes its 4 tests on a newer LiveKit release. No call has been made. LiveKit announces that the turn detector it uses is deprecated.

## Configured, waiting for accounts or infrastructure

| What | Needs |
|---|---|
| Public server, domain, TLS certificate | Hosting account |
| Off-site backup | Storage bucket |
| Razorpay, Stripe | Accounts. Tested only with signed sample events |
| Real e-mail | SMTP account with SPF, DKIM, DMARC |
| SMS (MSG91, Twilio, Africa's Talking) | Accounts; DLT registration in India |
| Commercial weather data | Open-Meteo Professional key. Paid host names are partly unconfirmed |
| Telegram, phone line, voice, language model | Tokens |

## Not implemented

- Hindi or other Indian languages
- GST or VAT invoices, in-app upgrade between paid plans (cancel, then subscribe again)
- Single sign-on, IP allow-lists, contractual uptime
- Terraform, several servers, automatic failover, point-in-time recovery
- Distributed tracing; canary or A/B model serving
- Connection to government systems, or real drones and sensors: `/ops` and `/command` remain labelled simulations

## Known risks

1. **Data rights.** The chemistry model's rights are unknown, and WHO data is non-commercial. Both are off in commercial use, so paying customers get verdicts without them.
2. **Liability.** People act on this water advice. Get insurance and a lawyer's review.
3. **The chemistry model is weak** (R² about 0.2, South African rivers). Do not sell on it.
4. **One server.** An outage lasts until someone acts; up to a day of data can be lost.
5. **Community and pilot tests are few**, so the accuracy of the whole score has never been measured against laboratory results. Do this with the first customers.
