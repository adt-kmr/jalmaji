# Architecture

How Aquora turns pixels, rain, field tests and clinic reports into a plain-language alert. Reasons for the main choices: [adr/](adr/README.md).

## Platform (accounts, customers, operations)

```mermaid
flowchart LR
  B[Browser, phone, API client] -->|https| C[Caddy: TLS, size limit]
  C --> W[web: pages, /api, /api/v1]
  W --> P[(PostgreSQL)]
  K[worker: jobs] --> P
  K --> S[Public data sources]
  W --> S
  K --> N[E-mail, SMS, webhooks]
  R[Stripe, Razorpay] -->|signed events| C
  D[backup: daily, verified, encrypted] --> P
  M[Prometheus, Alertmanager, Grafana] -.-> W & K
```

Layers in `web/lib`: `core/` (configuration, logs, errors, crypto, HTTP), `db/` (pool, transactions, migrations), `saas/` (`routes` validates and authorises, `service` holds the rules, `jobs`, `notify`, `billing` talk to the outside), and the original engine (`live`, `risk`, `assess`, `xgb`), which knows nothing about customers.

**A bad test becomes an alert**

```mermaid
sequenceDiagram
  Tester->>web: POST /api/v1/readings
  web->>PostgreSQL: one transaction: test, alert, job "notify", audit entry
  web-->>Tester: 201 with the verdict
  worker->>PostgreSQL: claim job
  worker->>Channel: e-mail, SMS or signed webhook
  Note over worker: failure: retry with back-off, then "dead" and an alert to the operator
```

**When something fails**

| Dependency | Timeout and retry | What happens |
|---|---|---|
| PostgreSQL | 5 s connect, 10 s query | 503 with a clear message; public pages continue from memory |
| A public data source | Per source, bounded retries, cache | The assessment continues and says how many sources answered; repeated once after 30 minutes |
| All sources | | The last assessment stays, marked with its age. Never "safe" by default |
| Chemistry model | Checksum at start | Assessment without chemistry |
| E-mail, SMS, webhook | 10–20 s, 5 attempts | Dead job, alert to the operator |
| Payment provider | 7 days of grace | Then the free limits; no data is deleted |
| Language model | 25 s | Rules answer |
| Worker crash | 10 min lease | Another attempt picks the job up |
| Wrong configuration | | The process does not start |

## Live pipeline (web app)

```
 any lat/lon ─► web/lib/live.js
   SENSE    ERA5 climate + climatology · GFS 31-member ensemble · GloFAS history + forecast (snapped to the river)
            World Bank / JMP · WHO GHO cholera · WHO outbreak news · GDACS floods          (each optional, timed, cached)
   PREDICT  monthly climate ─► ERA5→TerraClimate bias correction ─► XGBoost trees in JS (lib/xgb.js) ─► chemistry + credibility
   VERIFY   latest Field Kit test for the site (outranks the model) · OpenStreetMap water points nearby
   ACT      lib/risk.js Safety Score + hard rules ─► 16-day P10/P50/P90 band (score per ensemble member) ─► advice EN/FR
        │
        ├── lib/pilot.js    16 Cameroon sites, refreshed every 3 h on a background lane, snapshot saved to disk
        ├── /api/live/*     on demand for the globe (/explore), streamed with Server-Sent Events
        ├── lib/ivr.js      phone line: browser simulator (/call) and Africa's Talking voice XML (/api/ivr/voice)
        └── lib/command.js  drone agents (simulation, /command): Watch ranks sites, Planner checks live weather + range and
                            assigns scout/sampler/relay, Analyst turns a simulated dip into a re-score, Response proposes
                            advisory/courier/lab and waits for a person. The browser (public/command*.js) flies the plan in 3D.
```

## Public channels: one assistant, every channel

```
                         web/lib/public.js   FEATURES (check, use, forecast, nearby, sites, report, alerts, lang)
                                │            checkPoint / checkPlace / checkSite → engine + pilot, + guide.js
 Telegram (lib/telegram.js) ─┐  │
 web chat (/chat)  ──────────┼─►  web/lib/assistant.js ──► rules (always) ─► optional open model (lib/llm.js: Ollama qwen3:8b,
 voice agent (voice/) ───────┘     handle(user, text|location|action)        or any OpenAI-compatible server) routes intent
 phone keypad (lib/ivr.js) ──────► guide.js voice lines + SMS                and words answers from FACTS only
```

- **One feature list.** The Telegram command menu, the help text, the web chat buttons and the voice tools all come from `FEATURES` and the assistant's actions. A feature added there reaches every channel.
- **The model never decides.** Verdicts, numbers and places come from the engine. The model routes intent and words answers from a facts block. It may not file a report the rules did not see, or turn a question into a canned card. When the model is cold or down, the rules answer.
- **What to do, not values.** `guide.js` turns any assessment into uses (*yes / treat / boil / no*), steps and warnings in EN/FR. Chemical water gets "boiling does not help". The phone line reads the steps (option 4) and the SMS carries the short form.

## Aquora Ops: the agent loop (simulated devices, live sites)

Built by analogy with SolarSage (solar panel cleaning):

| SolarSage | Aquora Ops | Where |
|---|---|---|
| Image analysis of dust on the panel | **Sense**: sensor node readings against the site's own baseline, sensor self-checks (flat-line, impossible pH, battery), contamination probability with the live Safety Score as prior | `lib/ops/agents.js` `sense` |
| Power and money lost if not cleaned | **Forecast**: risk in 24 h and 72 h from the live forecast and trend → people affected, diarrhoea cases, cost of illness | `forecast` |
| Clean now / schedule / monitor, with ROI | **Decide**: ACT_NOW / SCHEDULE / VERIFY_FIRST / CONTAINED / MONITOR, each action costed: cases averted, cost per case averted, benefit/cost | `decide`, `ACTIONS` |
| Spray pump and water tank | **Execute**: commands on an MQTT-style device bus (chlorinator dose, valves), crews, courier drones, stock transfers between hubs | `lib/ops/index.js` `execute`, `lib/ops/sim.js` `createBus` |
| (no closed loop) | **Verify**: telemetry after the action (chlorine residual back? dispenser full?), escalate if not | `verify`, `checkVerifications` |

Human in the loop by autonomy level: *advisory* (everything waits), *supervised* (devices and crews act; logistics and anything public waits), *autonomous* (everything except public advisories and closing a source). Approvals and rejections go to an audit store. The sensor nodes (`lib/ops/sim.js`) are simulated: 5-minute steps with rain response, chlorine demand, a faecal fluorescence proxy (tryptophan-like fluorescence, Sorensen et al. 2018), level, flow and battery. Scenarios replay storms, a chlorinator failure, a cholera alert, a drought and a faulty probe.

## Offline / research pipeline (Python)

```
                 ┌───────────────────────── offline / batch ─────────────────────────┐
 Landsat / S-2 ─►│ features.py ──► WaterQualityModel ──► predicted chemistry          │
 TerraClimate  ─►│   (spectral + climate indices)        (alkalinity, EC, DRP)        │
 River gauges  ─►│ StreamflowQuantileModel ──► crisis level ──► allocation.simulate   │
 Field tests   ─►│ wqi.compute_wqi ──► SensorAnomalyDetector ──► WQIForecaster        │
 DHIS2 totals  ─►│ risk.safety_score  (fuses all signals + hard safety rules)         │
                 └────────────────────────────────┬──────────────────────────────────┘
                                                  ▼
                         data/cameroon/demo.json (snapshot)   models/*.joblib
                                  │                                   │
                ┌─────────────────┴───────────┐        ┌──────────────┴───────────────┐
                │ web/ (Node + Express)       │ proxy  │ api/ (FastAPI)               │
                │  /api/sites, /api/alerts …  │──────► │  /v1/score, /v1/wqi,         │
                │  /api/field-readings (POST) │/api/ml │  /v1/predict/chemistry …     │
                │  static pages EN/FR         │        │  OpenAPI docs at /docs       │
                └──────────────┬──────────────┘        └──────────────────────────────┘
                               ▼
        Dashboard · Field Kit (offline, lib/assess.js) · Community Alerts · SMS text
```

## Components

| Component | Responsibility |
|---|---|
| `aquora/features.py` | Spectral indices (MNDWI, NDTI, NDSSI, NDVI, NDMI, chlorophyll proxy …) and climate interactions (water balance, runoff ratio, soil-wash). Includes the Sentinel-2 → Landsat band mapping. |
| `aquora/models/` | Chemistry regressor, anomaly detector, WQI forecaster and streamflow quantile model. Every model has `fit` / `predict` (or `score`) and, where useful, `save` / `load`. |
| `aquora/wqi.py` | Deterministic Water Quality Index. |
| `aquora/risk.py` | Safety Score: weighted risk fusion, hard rules, drivers, EN/FR advice, confidence. |
| `aquora/allocation.py` | Quota-and-incentive drought game. |
| `aquora/cameroon.py` | Pilot site registry and synthetic data generator (replace with live connectors in production). |
| `scripts/build_cameroon_demo.py` | Runs the whole pipeline per site and writes the snapshot the web app serves. |
| `api/` | Stateless FastAPI service. It loads the model and the snapshot lazily. |
| `web/app.js` | Express server: JSON API, validation, rate limit, CSP, static pages, optional proxy to the ML API. |
| `web/lib/assess.js` | JS port of the WQI and the hard safety rules, shared by the server and the offline Field Kit. Tests keep it in step with Python. |
| `web/lib/store.js` | Public records: PostgreSQL, or a JSON file in local development without a database. |
| `web/lib/live.js` | Live engine: public-data fetchers (rate-limited, retried, cached on disk), bias correction, river snapping, the four pipeline stages, event streaming. |
| `web/lib/xgb.js` | Evaluates the exported XGBoost trees (float32 comparisons, as in xgboost) and reports credibility. |
| `web/lib/risk.js` | JS port of `aquora/risk.py` (kept in step by tests), with a WHO-outbreak signal and the surface-water rule. |
| `web/lib/pilot.js` | Keeps the 16 pilot sites live and builds the shapes the dashboard and alerts pages read. |
| `web/lib/ivr.js` | The phone-line state machine (language, keypad codes, verdict, SMS, reports). |
| `web/lib/geo.js` | Offline country lookup from Natural Earth polygons. |
| `web/lib/command.js` | Drone agents for the simulated swarm: hubs, drone specs, weather limits, planning, simulated sonde dip, response proposals. |
| `web/public/command-scene.js` | three.js theatre: relief, rivers, border, hubs, beacons, drones, relay links, chase camera. |
| `web/public/command.js` | Simulation clock, flight legs, battery and link, agent feed, approvals, sortie report. |
| `web/lib/guide.js` | What to do with the water: uses, treatment steps, warnings, SMS and voice lines (EN/FR). |
| `web/lib/public.js` | The public service every channel shares: feature list, place/site/point checks, nearby water points, reports, verdict and forecast text. |
| `web/lib/assistant.js` | The conversational assistant: rule reader, optional model routing with guards, answers grounded in facts, alert subscriptions. |
| `web/lib/llm.js` | Client for an open model (Ollama or OpenAI-compatible), warm-up and back-off. |
| `web/lib/telegram.js` | Telegram Bot API over plain `fetch`: long polling or webhook, menus, location keyboard, venues, typing, alert notifications. |
| `web/lib/ops/` | Aquora Ops: simulated sensor nodes and device bus (`sim.js`), the five agents (`agents.js`), the world, logistics, approvals and replay (`index.js`). |
| `web/public/ops.*`, `web/public/chat.*` | The Ops console and the web chat. |
| `voice/` | Voice agent: LiveKit Agents + realtime model, tools that call `/api/assistant`. |

## Key design decisions

- **Snapshot plus live API.** The web app serves a precomputed snapshot, so it works with no Python runtime (cheap hosting, fast pages). Live scoring is available through the ML API when it is deployed.
- **Same rules everywhere.** The safety rules exist in Python (`risk.py`, `wqi.py`) and JavaScript (`assess.js`). Both are pinned by tests, so offline and online verdicts agree.
- **No build step, no third-party scripts.** This keeps pages light for 2G/3G and allows a strict Content-Security-Policy (`script-src 'self'`).
- **Fail safe.** Missing microbiology data can never produce a "safe" verdict; the system shows lower confidence instead of guessing.

## Production path

| Today | Production |
|---|---|
| Synthetic pilot series | Scheduled STAC extraction (Planetary Computer) + Field Kit + DHIS2 connector |
| SMS preview | Africa's Talking / Orange SMS API, WhatsApp Business (the assistant is channel-agnostic: a WhatsApp adapter is the size of `telegram.js`) |
| Simulated Ops devices | Real sensor nodes (turbidity, EC, pH, free chlorine, TLF) and dosing controllers on MQTT; the bus topics stay the same |

