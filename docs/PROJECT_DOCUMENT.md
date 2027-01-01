# Aquora — Comprehensive Project Document

**Project name:** Aquora  
**Tagline:** *Every drop, known.*  
**Team:** Blue Ripples  
**Theme:** UN SDG 6 — Clean Water and Sanitation (targets 6.1, 6.3, 6.4, 6.5; also supports health target 3.9.2)  
**Pilot geography:** Cameroon (16 real water points across all 10 regions, 6 river basins)  
**Stage:** Working MVP (end-to-end models, APIs, web app, offline Field Kit, live public-data pipeline, simulated Ops/Command demos)  
**Document purpose:** This is a single, detailed reference for someone new to the project. It explains the problem, solution, business context, research/experiments, data, models, system design, implementation, interfaces, limitations, and roadmap — grounded in the actual code repository.  
**Code-change note:** This document describes the repository as-is; no application code was changed to produce it.

> *Decision support only.* Aquora does not replace laboratory confirmation or instructions from health authorities.

---

## Table of contents

1. Executive summary
2. Problem statement and context
3. Goals, users, and value proposition
4. Solution overview (what Aquora does)
5. What is implemented vs. simulated vs. planned
6. Repository structure and technology stack
7. Data assets and external data sources
8. Research and experiments performed before building the project (detailed)
9. Production/ML design distilled from research
10. Core Python package (`aquora/`) — implementation details
11. Model training and export pipeline (`scripts/`, `models/`)
12. Intelligence API (`api/`, FastAPI)
13. Web application (`web/`) — live engine, server, pages, and channels
14. Aquora Ops (simulated autonomous operations pipeline)
15. Aquora Command (simulated drone-swarm planning)
16. Voice agent (`voice/`)
17. Security, privacy, and responsible-AI measures
18. Testing, quality checks, and reproducibility
19. Deployment and operations
20. Business model, go-to-market, and impact
21. Limitations, risks, and mitigations
22. Roadmap
23. Sources, licences, and third-party notices
24. Appendix A — key metrics and facts (from repo artifacts)

---

## 1. Executive summary

Aquora is a water-safety intelligence system that gives a water point a clear, explainable **Safety Score** and a plain-language action (*safe / caution / boil / unsafe*), in **English and French**. It is built for Cameroon first, but the architecture is country-agnostic.

The core idea is to fuse signals that already exist but are scattered:
- **Public/environmental signals** (rain, climate, river discharge, floods, sanitation/outbreak context) sensed live from open data.
- **A machine-learning chemistry screen** (XGBoost) that estimates river chemistry from climate/satellite-style features, with an explicit credibility report.
- **Ground truth from people** (Field Kit tests and community reports) that can override model estimates.
- **Transparent rules** that convert evidence into a score, drivers, confidence, and household advice.

The product is delivered through multiple channels: a web dashboard, a 3D explore globe, an offline-capable Field Kit, a phone/IVR flow for non-smartphone users, a web chat, a Telegram bot, and a voice agent. Two admin-facing simulations show how the same intelligence can drive operations: **Aquora Ops** (Sense→Forecast→Decide→Execute→Verify loop for treatment/logistics) and **Aquora Command** (agentic drone mission planning). The drones/sensor devices/readings in these demos are simulated; the planning context (sites, scores, weather, terrain, rivers) is live.

The project is deliberately honest about uncertainty: the chemistry model is validated by location-grouped cross-validation (modest R²), satellites cannot see bacteria, confidence is shown, and hard safety rules prevent unsafe "safe" verdicts.

---

## 2. Problem statement and context

### 2.1 The exact problem

People in Cameroon, and across much of sub-Saharan Africa, often drink water that nobody has tested. Contamination is discovered late — when illness appears — because monitoring is slow, expensive, and concentrated in a few cities. Rural districts may wait weeks for laboratory results, while rain-driven contamination and cholera outbreaks move in days.

The missing capability is a local, timely, trusted decision: **“Is this water point safe today, and what should we do?”** That decision must combine scattered signals (satellite/climate, rainfall, river conditions, field tests, clinic/outbreak signals) and communicate action clearly.

### 2.2 Why it matters in Cameroon (from project brief; figures approximate)

- **Access gap:** Many households rely on rivers, springs, unprotected wells, and kiosks; safely managed drinking water and basic sanitation lag SDG 6 targets, with a large rural–urban gap (JMP).
- **Cholera recurrence:** Major 2021–2023 outbreak with >20,000 reported cases and several hundred deaths across Littoral, Centre, South-West, Far North (WHO). Outbreaks follow rains ("first flush" washes waste into sources).
- **Climate and conflict pressure:** Lake Chad shrinkage since the 1960s (often cited ~90%) concentrates people around fragile sources in the Far North.
- **Thin monitoring:** Lab capacity concentrated in Yaoundé/Douala; utilities monitor piped networks but rural rivers/springs/wells are rarely tested.
- **Language/last mile:** Public health messages must work in **English and French**, on basic phones, often offline.

### 2.3 Why it matters across Africa

Sub-Saharan Africa has the largest population without basic drinking water (roughly ~400 million, JMP). Unsafe WASH remains a leading cause of under‑5 diarrhoeal disease. The same contamination pattern (rain → runoff → outbreak → late response) repeats across basins. The data Aquora uses (global climate/satellite/public health/open maps) exists broadly.

### 2.4 Stakeholders and pain points

| Stakeholder | Today | With Aquora |
|---|---|---|
| Household | Guesses from colour/smell; clear water can carry cholera | Gets a plain verdict and treatment steps by phone/SMS/web; can report problems |
| Community tester / health volunteer | Paper forms, no feedback | Offline Field Kit gives instant verdict; readings sync later |
| District health officer | Learns contamination from clinic admissions | Ranked alerts before cases rise, with auditable drivers |
| Utility / basin authority | Limited view of raw sources; drought rationing is political | Map, forecasts, anomaly signals, transparent allocation model |
| NGO / donor | Hard to target/prove impact | Risk-ranked sites, monitoring record, impact framing |

---

## 3. Goals, users, and value proposition

### 3.1 Product goals

1. **Early warning, not just measurement:** detect rising risk before illness spikes.
2. **Actionable guidance:** tell people what to do (drink/cook/baby/wash; boil/chlorinate/store) in plain EN/FR.
3. **Grounded trust:** field evidence overrides models; rules are deterministic and auditable.
4. **Honesty about uncertainty:** show confidence, data freshness, source status, and model credibility.
5. **Last-mile reach:** works on basic phones (IVR/SMS), low-bandwidth web, offline field capture.
6. **Scalable foundation:** country-agnostic pipeline; add site registries/connectors/languages.

### 3.2 Primary users

- **Public/households:** need a simple safe/unsafe answer and steps.
- **Community monitors / CHWs:** collect field readings and get immediate feedback.
- **District health teams / utilities / NGOs (admins):** monitor many sites, prioritize response, plan resources.
- **Researchers/policy teams:** inspect model behavior, data provenance, and assumptions.

### 3.3 Value proposition

- **Faster than lab-only workflows:** a first screen from live public data + immediate field-test interpretation.
- **Cheaper than dense sensor networks:** uses free public data; sensors are optional/future.
- **Safer than black-box scoring:** hard microbiology/untested-surface-water rules.
- **More useful than a dashboard-only tool:** includes phone/SMS/chat/voice channels and household guidance.

---

## 4. Solution overview (what Aquora does)

Aquora runs a four-stage pipeline:

```text
SENSE  ->  PREDICT  ->  VERIFY  ->  ACT
```

### 4.1 Sense (live public signals)

For a location (pilot site or any lat/lon), Aquora fetches:
- ERA5 climate archive (Open-Meteo archive): rain, ET0, Tmax/Tmin, wind, soil moisture (last ~13 months).
- Rain climatology (ERA5 2010–2024) for "is this week unusually wet?"
- Recent weather + 16-day forecast (Open-Meteo forecast).
- 31-member GFS rain ensemble (Open-Meteo ensemble) for uncertainty.
- GloFAS river discharge history (10 years) and 30-day forecast (Open-Meteo flood API), snapped to the likely river cell for surface-water sites.
- World Bank WDI/JMP indicators (water/sanitation context).
- WHO GHO cholera indicator and WHO Disease Outbreak News (water-borne outbreaks).
- GDACS flood alerts.
- OpenStreetMap nearby mapped water points (for "near me").
- GeoNames/Open-Meteo place search.

Each source is optional, timed, cached, and reported in `sources` (ok/error/latency). Failures degrade confidence rather than crashing the whole assessment.

### 4.2 Predict (chemistry model + credibility)

- Builds monthly climate features from ERA5 daily data.
- Applies bias correction (ERA5 → training-scale / TerraClimate-like) using fitted linear/power-law coefficients (`CAL` in `web/lib/live.js`).
- Runs the exported **XGBoost** chemistry model in Node (`web/lib/xgb.js`) to predict:
  - total alkalinity (mg/L)
  - electrical conductance (µS/cm)
  - dissolved reactive phosphorus (µg/L)
- Computes a WQI from predicted chemistry.
- Reports **credibility**: support score, imputed inputs, out-of-range inputs, nearest training river distance.

### 4.3 Verify (ground truth)

- Latest Field Kit reading for the site (if present and recent) is used.
- Field WQI/microbiology can override model/satellite estimate.
- Community reports are stored and surfaced; reports can influence ops workflows.
- "Untested surface water is never called safe" rule applies.

### 4.4 Act (score, forecast, guidance, channels)

- `risk.js` / `aquora/risk.py` compute Safety Score (0–100), level, confidence, drivers, advice.
- 16-day outlook: re-scores using GFS ensemble rain quantiles and GloFAS forecast signal (P10/P50/P90 style band).
- 52-week history: weekly re-score from observed rain/river/chemistry context.
- `guide.js` translates verdict into household uses and treatment steps (WHO/CDC-informed), including chemical-water case ("boiling does not help").
- Delivery channels: dashboard, explore globe, alerts page, IVR/phone simulator/voice XML, web chat, Telegram, voice agent, SMS text payloads.

---

## 5. What is implemented vs. simulated vs. planned

This distinction is important for honest demos and stakeholder trust.

### 5.1 Implemented (working in code)

**Data/ML core (Python):**
- Feature engineering (`aquora/features.py`): spectral indices + climate interactions + seasonal encoding.
- WQI (`aquora/wqi.py`): transparent weighted sub-index model with E. coli cap.
- Safety Score (`aquora/risk.py`): 6-signal fusion, hard rules, drivers, EN/FR advice, confidence.
- Models: `WaterQualityModel` (XGBoost/sklearn HGB fallback), `SensorAnomalyDetector` (IsolationForest), `WQIForecaster` (quantile GBM), `StreamflowQuantileModel` (quantile GBM).
- Drought allocation game (`aquora/allocation.py`): quotas/incentives, crisis levels.
- Cameroon synthetic generator (`aquora/cameroon.py`) and site registry metadata.
- Training/export scripts: `scripts/train_water_quality.py`, `scripts/export_model_js.py`, `scripts/build_cameroon_demo.py`.

**API (Python/FastAPI):**
- `/health`, `/v1/summary`, `/v1/sites`, `/v1/sites/{id}`, `/v1/alerts`.
- `/v1/wqi`, `/v1/score`, `/v1/predict/chemistry`, `/v1/anomaly`, `/v1/allocation/simulate`, `/v1/model/card`.
- CORS config, lazy model/demo loading.

**Web app (Node/Express, no build):**
- Live engine (`web/lib/live.js`) fetching/caching public sources and running full pipeline.
- JS ports/evaluators: `xgb.js` (exported XGBoost trees), `risk.js`, `assess.js`, `guide.js`.
- Pilot refresh service (`web/lib/pilot.js`) for 16 Cameroon sites, disk snapshot, rescore on new field reading.
- API endpoints for sites/summary/alerts/live/field-readings/community-reports/IVR/command/assistant/ops/guide/telegram webhook.
- Offline Field Kit page + local queue behavior (client-side) using shared assessment logic.
- Bilingual EN/FR UI structure, static pages, CSP, rate limiting, JSON store.

**Assistant/channels:**
- Shared public service (`web/lib/public.js`) and assistant (`web/lib/assistant.js`).
- Optional LLM routing (`web/lib/llm.js`, Ollama/OpenAI-compatible), rule fallback.
- Telegram bot integration (`web/lib/telegram.js`, polling/webhook).
- IVR flow (`web/lib/ivr.js`) with simulator and Africa's Talking voice XML endpoint.

**Ops/Command demos:**
- Aquora Ops simulated sensor nodes, device bus, agent loop, approvals, replay scenarios.
- Aquora Command simulated drone planning/sampling/mission logic with live weather/terrain/rivers context.

**Testing:**
- Python tests: `tests/test_core.py`, `tests/test_api.py` (29 collected per README/pytest run context in repo docs).
- Node tests: `web/test/*.test.js` (43 tests reported in README; covers parity/rules/live/ivr/assistant/telegram/ops etc.).
- Voice tests: `voice/test/client.test.js` (4 tests reported).

### 5.2 Simulated (explicitly labeled / demo-only)

- `data/cameroon/demo.json` and `aquora/cameroon.py` generated series/values (synthetic) for offline Python API demo/tests.
- `/command` drone fleet, flights, and sonde dips/readings are simulated (never stored as real field tests).
- `/ops` sensor nodes, device bus, dosing/valves/stock/courier actions are simulated.
- Ops cost/health impact figures use stated assumptions (`ASSUMPTIONS` in `web/lib/ops/agents.js`).
- Telegram/web chat "alerts" are app-level notifications based on stored subscriptions (not a national SMS gateway integration).

### 5.3 Planned / roadmap (not fully implemented)

- Live Landsat/Sentinel-2 spectral extraction in production path (bands currently not live; model uses medians/derived handling where missing).
- Real SMS/WhatsApp gateway integration (Africa's Talking/Orange/WhatsApp Business) beyond current IVR/webhook scaffolding.
- PostgreSQL/PostGIS replacing JSON store; auth/roles for testers/supervisors.
- DHIS2 connector, CAMWATER/MINEE gauge connectors, local retraining/fine-tuning on Cameroonian samples.
- Conformal calibration of forecast intervals.
- Real IoT sensor nodes/controllers on MQTT (same topic design intended).
- Wider language/audio support (Pidgin/Fulfulde/Ewondo/Duala etc.).

---

## 6. Repository structure and technology stack

### 6.1 Top-level layout (actual repo)

```text
JalMaji/
├── aquora/                  # Python package: features, WQI, risk score, models, allocation, Cameroon generator
│   ├── models/              # water_quality, anomaly, forecaster, streamflow
│   ├── risk.py, wqi.py, features.py, allocation.py, cameroon.py, config.py
├── api/                     # FastAPI intelligence API
│   ├── main.py, state.py
│   └── routers/             # intelligence.py, sites.py
├── web/                     # Node/Express web app + static pages + JS libs + tests
│   ├── app.js, server.js
│   ├── lib/                 # live engine, xgb, risk, assess, guide, assistant, telegram, ivr, ops, command...
│   ├── public/              # dashboard/field/alerts/explore/call/chat/ops/command/lab pages + assets
│   ├── test/                # node:test suites
│   └── data-runtime/        # runtime JSON state (gitignored in normal use; present locally)
├── voice/                   # LiveKit voice agent (Node) calling web assistant
├── scripts/                 # train_water_quality.py, export_model_js.py, build_cameroon_demo.py
├── data/
│   ├── south_africa/        # EY challenge CSV feature/target files (local)
│   └── cameroon/            # pilot_sites.json, demo.json, sites.geojson
├── models/                  # water_quality.joblib, water_quality.metrics.json
├── research/                # 4 research tracks (notebooks/prototypes/utilities)
├── docs/                    # ARCHITECTURE, API, MODEL_CARD, DATA, PROJECT_DOCUMENT
├── tests/                   # Python tests
├── Dockerfile.api, docker-compose.yml, Makefile
├── pyproject.toml, requirements.txt, README.md, PROJECT_BRIEF.md
└── LICENSE, NOTICE, THIRD_PARTY_NOTICES.md, CONTRIBUTING.md
```

### 6.2 Technology stack

| Layer | Technology | Role in project |
|---|---|---|
| Language/runtime | Python 3.10+ | ML, scoring, data generation, FastAPI service |
| ML/tabular | NumPy, pandas, scikit-learn, XGBoost, joblib | Feature prep, models, persistence |
| API | FastAPI, Pydantic v2, Uvicorn | Typed intelligence endpoints (`/v1/*`) |
| Web backend | Node.js 20+, Express (ESM) | Static app + JSON API + live orchestration + channels |
| Frontend | Vanilla JS, HTML/CSS, SVG, Three.js, anime.js | No-build pages, globe/3D scenes, charts/maps |
| Geo/data libs (web) | topojson-client, world-atlas, i18n-iso-countries | Globe/country rendering and lookups |
| Voice | LiveKit Agents JS SDK (`@livekit/agents`), OpenAI realtime plugin (voice package) | Real-time voice interface grounded in Aquora assistant |
| LLM (optional) | Ollama local or OpenAI-compatible chat server (Qwen3 8B default) | Intent parsing + natural-language wording only |
| Messaging | Telegram Bot API via fetch | Public chatbot channel |
| Storage (MVP) | JSON files (`web/lib/store.js`, atomic writes) | Field readings, reports, prefs, subs, audit |
| Packaging/dev | pytest, ruff, node --test, Docker Compose, Makefile, GitHub Actions CI | Tests/lint/build/run |

### 6.3 Design constraints reflected in implementation

- **No build step for web UI**: static files served directly by Express.
- **Low-bandwidth/robustness**: small server-renderless pages, cached public-data calls, snapshot fallback.
- **Strict browser policy**: CSP set in `web/app.js` (`default-src 'self'`, no third-party scripts).
- **Same rules across channels**: WQI/risk logic ported to JS and tested against Python behavior.
- **Graceful degradation**: missing sources -> nulls + lower confidence; LLM unavailable -> rule-based assistant.

---

## 7. Data assets and external data sources

### 7.1 Local repository data assets

| Path | What it is | Role | Nature |
|---|---|---|---|
| `data/south_africa/water_quality_training_dataset.csv` | 9,319 river samples (SA, 2011–2015) with targets | Chemistry model training/evaluation | Real (challenge dataset; terms apply) |
| `data/south_africa/landsat_*` / `terraclimate_*` | Extracted satellite/climate features | Input features for model | Real/extracted |
| `data/south_africa/train_features.csv`, `val_features.csv` | Joined engineered tables | Training/validation workflows | Derived |
| `data/cameroon/pilot_sites.json` | 16 pilot water points (real names/coords/IDs, source types) + 4 allocation scenarios | Pilot registry for live/demo systems | Real metadata + planning scenario values |
| `data/cameroon/demo.json` | Prebuilt Cameroon snapshot | Python API offline `/sites` demo and tests | Synthetic (generated) |
| `data/cameroon/sites.geojson` | Site points | Mapping/export convenience | Mixed (real coords/names, synthetic attrs possible) |
| `models/water_quality.joblib` | Trained Python model artifact | FastAPI prediction / local inference | Derived model |
| `models/water_quality.metrics.json` | CV metrics + feature importances | Model card/API/web summary | Derived |
| `web/lib/model/water_quality.json` | Exported XGBoost trees + ranges + medians + train sites | Node-side live prediction (no Python runtime) | Derived model export |

### 7.2 Live public sources used by web engine (`web/lib/live.js`)

| Source | Data used | Refresh/cache behavior (code) | Notes |
|---|---|---|---|
| Open-Meteo Archive (ERA5/ERA5-Land) | Daily precip, ET0, Tmax/Tmin, wind, soil moisture (last ~13 months) | 1 day TTL | Bias-corrected before model |
| Open-Meteo Archive climatology | 2010–2024 daily rain normals | 90 day TTL, long timeout | Used for rain-shock baseline |
| Open-Meteo Forecast | Recent + 16-day precip/temp | 1 hour TTL | Recent rain and forecast context |
| Open-Meteo Ensemble (GFS 0.25°, 31 members) | 16-day precipitation ensemble | 3 hour TTL | Uncertainty band for outlook |
| Open-Meteo Flood / GloFAS | River discharge history (10y) + 30-day forecast | 14 day / 3 hour TTL | River snapping around point; flood/low-flow signals |
| World Bank WDI (JMP-derived indicators) | Basic/safely managed water, sanitation, open defecation | 7 day TTL | Country/urban/rural context |
| WHO GHO | Cholera case indicator (latest) | 7 day TTL | Country-level risk context |
| WHO Disease Outbreak News | Recent water-borne outbreak reports | 6 hour TTL | Country-name matched, water-borne filtered |
| GDACS | Orange/red flood alerts | 3 hour TTL | Nearby flood proximity signal |
| GeoNames via Open-Meteo geocoding | Place search + populations | 7 day TTL in engine usage | Pilot population enrichment |
| OpenStreetMap Overpass | Nearby drinking-water points/springs/wells/taps | 7 day TTL | ODbL attribution required |
| world-atlas / Natural Earth | Country boundaries for globe/offline lookup | bundled | Public domain |

### 7.3 Bias correction and geospatial handling (important implementation detail)

- **ERA5→TerraClimate-like correction (`CAL` in `live.js`):** linear transforms for precip/ET0/Tmax/Tmin/wind; power-law for soil moisture. This aligns live inputs closer to model training distribution.
- **River snapping:** for river/lake/reservoir/stream/canal (and some default cases), engine samples nearby GloFAS cells (~0.1° radius grid search) and picks the highest-flow cell to avoid missing the actual river.
- **Country/settlement context:** offline polygon country lookup (`web/lib/geo.js`) + population-based urban/rural heuristic for sanitation indicator selection.

### 7.4 Runtime/stored data (web)

`web/data-runtime/` stores runtime state (JSON): field readings, community reports, chat users, alert subscriptions, ops audit, pilot live snapshot, and cache. This is a demo/local-store pattern; production target is PostgreSQL/PostGIS.

### 7.5 Data governance notes

- No personal account data collected by design.
- Community reports anonymous; location optional/rounded in field-kit validation logic.
- Health context used as aggregate/public indicators (not individual records).
- Challenge/licensing constraints apply to South Africa training data and some third-party sources (see `docs/DATA.md`, `THIRD_PARTY_NOTICES.md`).

---

## 8. Research and experiments performed before building the project (detailed)

The `research/` folder contains the exploratory/prototyping work that Aquora's production package (`aquora/`) distills. The research is kept for transparency and reproducibility. Notebook outputs are stripped, and some notebooks require external data/cloud accounts.

### 8.1 Research Track 01 — Water quality prediction from satellite + climate (South Africa, EY challenge)

**Location:** `research/01_water_quality_prediction/`  
**Core question:** Can satellite reflectance and climate variables predict river chemistry well enough to screen/prioritize where labs are missing?

#### Data engineering experiments
- **Landsat extraction notebook** (`data-engineering/landsat_extraction.ipynb`): queried Microsoft Planetary Computer STAC for Landsat surface reflectance bands matching training coordinates/dates. Outputs base Landsat feature CSVs.
- **TerraClimate extraction notebook** (`data-engineering/terraclimate_extraction.ipynb`): pulled monthly climate/water-balance variables (TerraClimate). Outputs base TerraClimate CSVs.
- **Feature engineering notebook** (`data-engineering/feature_engineering.ipynb`): spatial-temporal joins/merges of water samples with Landsat/TerraClimate features to produce `train_features.csv` / `val_features.csv`.
- **Deprecated/experimental extraction attempts** (`data-engineering/deprecated/`):
  - `open_meteo_extraction.ipynb` (fine-grained hourly meteo exploration)
  - `soilgrids_extraction.ipynb` (soil texture/properties exploration)
  These indicate the team explored richer/alternative covariates but the production path standardized on Landsat + TerraClimate + engineered indices.

#### Exploration / QA experiments
- `exploration/check_data_quality.py` performed pre-model checks: missing/null counts, outliers, duplicates, coordinate validity (South Africa bounds), and baseline stats for targets. This supports data reliability before training.

#### Modeling experiments (benchmark notebook)
- `data-science/benchmark_model.ipynb` established baseline predictive performance:
  - loaded engineered train/validation datasets
  - preprocessing (missing values, standardization/outlier handling as needed)
  - trained separate estimators per target:
    - Total Alkalinity
    - Electrical Conductance
    - Dissolved Reactive Phosphorus
  - evaluated with R² and produced submission-style inference/export.

#### What was carried into production
- `aquora/features.py` implements the spectral/climate/index feature engineering used by the model.
- `aquora/models/water_quality.py` implements the production regressor with log-target training and grouped CV.
- `scripts/train_water_quality.py` trains and writes model + metrics.
- `data/south_africa/*` holds the training/validation feature tables used by the pipeline.

#### Key experimental finding (and why it shaped the product)
- Grouped-by-location validation (rivers unseen in test folds) gave modest but honest performance:
  - Alkalinity R²(log)=0.263 / RMSE 66.3 mg/L
  - Conductivity R²(log)=0.218 / RMSE 305.8 µS/cm
  - Phosphorus R²(log)=0.053 / RMSE 51.8 µg/L
- A regularisation sweep (depth/L1/L2/feature-count changes) did not beat defaults under grouped CV (per model card).
- **Product consequence:** chemistry predictions are only a **first screen** (22% weight in Safety Score), labeled as satellite/model estimate, with credibility shown; field tests override; no "safe" from chemistry alone.

#### Evidence/artifacts
- `models/water_quality.metrics.json` (CV metrics + top features)
- `docs/MODEL_CARD.md` (validation design, limitations)
- `research/01_water_quality_prediction/*` notebooks/scripts

---

### 8.2 Research Track 02 — Streamflow forecasting (drought/flood driver)

**Location:** `research/02_streamflow_forecasting/`  
**Core question:** How well can river discharge be forecast ahead of time, and how should validation be done to avoid leakage across space/time?

#### Experiments performed
1. **Model selection (`notebooks/00_preprocessing/00_model_selection/initial_model.ipynb`)**
   - Compared candidate regressors including Random Forest / LightGBM / quantile-capable variants.
   - Goal: choose a model family suitable for non-linear hydrologic response and uncertainty.

2. **Feature importance / feature-combination experiments (`notebooks/00_preprocessing/01_feature_importance/`)**
   - Evaluated which lags and meteorological/basin features matter.
   - Produced `feature_combination_performance.csv` (train/test R² by feature count and feature set).
   - Produced plots (`importance_factors.jpg`, `validation_r2_vs_num_columns.jpg`).

   **Observed result (from CSV):** best test R² in the recorded sweep was ~0.921 with 14 features (`Train_Rsq=0.9816, Test_Rsq=0.921`), including lagged flow, soil moisture, precipitation/evaporation/temperature aggregates across region/zone/sector scales. Larger feature sets did not improve test R² much (e.g., 40–49 features around 0.913–0.919 test), indicating diminishing returns/overfit risk.

3. **Hyperparameter tuning (`notebooks/00_preprocessing/02_hyperparameter_tuning/`)**
   - QRF hyperparameter search (`qrf_hyperparameter_search.ipynb`) and plots.
   - `hyperparametrization.csv` records validation R² over `n_estimators`, `max_depth`, `min_samples_leaf`.

   **Observed result (from CSV):** top validation R² around ~0.735 for shallow/moderate configs (e.g., `n_estimators=100, max_depth=10-25, min_samples_leaf=15` gave Validation_R2 ~0.7350–0.7351). Larger forests did not materially improve validation in this sweep.

4. **Training (`notebooks/01_training/`)**
   - Trained final Quantile Random Forest (QRF) models per lead time (`qrf_model_training.ipynb`, `submission.ipynb`).

5. **Performance assessment (`notebooks/02_performance_assessment/`)**
   - Evaluated QRF: skill scores, interval coverage, maps/hydrographs (`qrf_evaluation.ipynb`).
   - Compared regression baselines (`regression_baselines.ipynb`).

6. **Validation methodology experiment (critical)**
   - `utils/SpatioTemporalSplit.py` implemented a scikit-learn-compatible splitter holding out both stations and time blocks to avoid leakage. This is an explicit methodological experiment: naive random splits can overstate skill in hydrology.

#### What was carried into production
- `aquora/models/streamflow.py`: compact quantile GBM (P10/P50/P90) for 7-day flow forecast using lagged flow + rain/PET/soil/seasonality.
- `aquora/allocation.py` uses crisis levels derived from flow vs DOE/DCR thresholds.
- Live web uses GloFAS public discharge history/forecast (operational proxy) and applies the same crisis/threshold logic conceptually in dashboards/command decisions.

#### Why this mattered
- Drought/low-flow drives scarcity and allocation; high flow/flood drives contamination risk. The research established both the predictive approach and the need for leakage-safe validation.

---
