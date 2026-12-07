# Architecture

How JalMaji turns pixels, rain, field tests and clinic reports into a plain-language alert.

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
| `jalmaji/features.py` | Spectral indices (MNDWI, NDTI, NDSSI, NDVI, NDMI, chlorophyll proxy …) and climate interactions (water balance, runoff ratio, soil-wash). Includes the Sentinel-2 → Landsat band mapping. |
| `jalmaji/models/` | Chemistry regressor, anomaly detector, WQI forecaster and streamflow quantile model. Every model has `fit` / `predict` (or `score`) and, where useful, `save` / `load`. |
| `jalmaji/wqi.py` | Deterministic Water Quality Index. |
| `jalmaji/risk.py` | Safety Score: weighted risk fusion, hard rules, drivers, EN/FR advice, confidence. |
| `jalmaji/allocation.py` | Quota-and-incentive drought game. |
| `jalmaji/cameroon.py` | Pilot site registry and synthetic data generator (replace with live connectors in production). |
| `scripts/build_cameroon_demo.py` | Runs the whole pipeline per site and writes the snapshot the web app serves. |
| `api/` | Stateless FastAPI service. It loads the model and the snapshot lazily. |
| `web/app.js` | Express server: JSON API, validation, rate limit, CSP, static pages, optional proxy to the ML API. |
| `web/lib/assess.js` | JS port of the WQI and the hard safety rules, shared by the server and the offline Field Kit. Tests keep it in step with Python. |
| `web/lib/store.js` | Append-only JSON store with atomic writes (stand-in for PostgreSQL). |
| `web/lib/live.js` | Live engine: public-data fetchers (rate-limited, retried, cached on disk), bias correction, river snapping, the four pipeline stages, event streaming. |
| `web/lib/xgb.js` | Evaluates the exported XGBoost trees (float32 comparisons, as in xgboost) and reports credibility. |
| `web/lib/risk.js` | JS port of `jalmaji/risk.py` (kept in step by tests), with a WHO-outbreak signal and the surface-water rule. |
| `web/lib/pilot.js` | Keeps the 16 pilot sites live and builds the shapes the dashboard and alerts pages read. |
| `web/lib/ivr.js` | The phone-line state machine (language, keypad codes, verdict, SMS, reports). |
| `web/lib/geo.js` | Offline country lookup from Natural Earth polygons. |
| `web/lib/command.js` | Drone agents for the simulated swarm: hubs, drone specs, weather limits, planning, simulated sonde dip, response proposals. |
| `web/public/command-scene.js` | three.js theatre: relief, rivers, border, hubs, beacons, drones, relay links, chase camera. |
| `web/public/command.js` | Simulation clock, flight legs, battery and link, agent feed, approvals, sortie report. |

## Key design decisions

- **Snapshot plus live API.** The web app serves a precomputed snapshot, so it works with no Python runtime (cheap hosting, fast pages). Live scoring is available through the ML API when it is deployed.
- **Same rules everywhere.** The safety rules exist in Python (`risk.py`, `wqi.py`) and JavaScript (`assess.js`). Both are pinned by tests, so offline and online verdicts agree.
- **No build step, no third-party scripts.** This keeps pages light for 2G/3G and allows a strict Content-Security-Policy (`script-src 'self'`).
- **Fail safe.** Missing microbiology data can never produce a "safe" verdict; the system shows lower confidence instead of guessing.

## Production path

| Today | Production |
|---|---|
| JSON file store | PostgreSQL + PostGIS |
| Synthetic pilot series | Scheduled STAC extraction (Planetary Computer) + Field Kit + DHIS2 connector |
| SMS preview | Africa's Talking / Orange SMS API, WhatsApp Business |
| Single server | Containers (see `docker-compose.yml`) behind a reverse proxy with TLS |
