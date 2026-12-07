<div align="center">

<img src="web/public/favicon.svg" width="72" alt="JalMaji logo">

# JalMaji

**Every drop, known.** Water-safety intelligence for Cameroon and Africa.

*Jal* (Hindi) + *Maji* (Swahili): two words for water, one mission.

[![SDG 6](https://img.shields.io/badge/UN%20SDG-6%20Clean%20Water%20%26%20Sanitation-26BDE2)](https://sdgs.un.org/goals/goal6)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB)
![Node](https://img.shields.io/badge/node-20%2B-339933)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Languages](https://img.shields.io/badge/UI-English%20%C2%B7%20Fran%C3%A7ais-0b7285)

</div>

---

JalMaji gives every water point on Earth a **Safety Score** with plain-language reasons, in English and French, computed **live from public data**. Four stages run in sequence:

1. **Sense.** Nine public sources are queried live, with no API keys:
   - ERA5 climate and rain climatology, plus the GFS 31-member rain ensemble (Open-Meteo);
   - GloFAS river discharge: 10 years of history and a 30-day forecast;
   - World Bank / WHO-UNICEF JMP water and sanitation coverage;
   - WHO cholera reports and Disease Outbreak News;
   - GDACS flood alerts.
2. **Predict.** The JalMaji XGBoost model estimates river chemistry from this month's climate. Live inputs are bias-corrected to the training data, and every estimate reports how much to trust it.
3. **Verify.** A community field test (pH, turbidity, E. coli) always outranks the model. OpenStreetMap shows the mapped water points nearby.
4. **Act.** The verdict (*safe / caution / boil / unsafe*) comes with a 16-day outlook band from the rain ensemble. People get it on a 3D globe, on the dashboard, by **phone call** (no internet, no reading) or by SMS.

The pilot follows **16 real water points in all 10 regions of Cameroon**, refreshed every 3 hours. Any other place on Earth is one click away.

> 📄 **The full project brief is in [PROJECT_BRIEF.md](PROJECT_BRIEF.md).** It covers the problem statement, solution and MVP, data, AI models and honest metrics, tech stack, business model and the X-factor.

## What's inside

| Part | What it does | Where |
|---|---|---|
| **Chemistry model** | XGBoost that estimates alkalinity, conductivity and phosphorus from satellite and climate features. It is validated on rivers it has never seen. | [`jalmaji/models/water_quality.py`](jalmaji/models/water_quality.py) |
| **Water Quality Index** | A transparent 0–100 index, weighted by WHO guidelines. Any E. coli caps it at 45. | [`jalmaji/wqi.py`](jalmaji/wqi.py) |
| **Safety Score** | Combines chemistry, microbiology, rain shocks, sanitation, outbreaks and anomalies into *safe / caution / boil / unsafe*, with the reasons and EN/FR advice. | [`jalmaji/risk.py`](jalmaji/risk.py) |
| **Anomaly detection** | A per-site IsolationForest that flags unusual readings, such as an illegal discharge, and names the parameter that drove the flag. | [`jalmaji/models/anomaly.py`](jalmaji/models/anomaly.py) |
| **Live engine** | Runs the pipeline for any latitude and longitude from public APIs. Each source is optional and its status is reported; responses are cached on disk; results stream to the browser as each source answers. | [`web/lib/live.js`](web/lib/live.js) |
| **Model in the browser server** | The same XGBoost trees, exported to JSON and evaluated in Node.js (tests check the predictions match Python), plus a credibility report: inputs imputed, inputs outside the training range, distance to the nearest training river. | [`scripts/export_model_js.py`](scripts/export_model_js.py), [`web/lib/xgb.js`](web/lib/xgb.js) |
| **16-day outlook** | The Safety Score re-run on each of the 31 GFS rain-ensemble members and the GloFAS flow forecast gives an honest P10 / P50 / P90 band. | [`web/lib/live.js`](web/lib/live.js) |
| **Phone line (IVR)** | A bilingual voice menu: type the code painted on the pump (T9: `DLA-WOU` = `352968`), press 0 for your location, or say a town. You hear the verdict, can get an SMS, and can report a problem. The same flow drives the browser call simulator and a real Africa's Talking voice line. | [`web/lib/ivr.js`](web/lib/ivr.js) |
| **Streamflow and drought allocation** | Quantile streamflow forecasts, crisis levels, and a quota-and-incentive game that protects drinking water first. | [`jalmaji/models/streamflow.py`](jalmaji/models/streamflow.py), [`jalmaji/allocation.py`](jalmaji/allocation.py) |
| **Intelligence API** | A typed FastAPI service with OpenAPI docs. | [`api/`](api/) |
| **Web app** | Landing page, operations dashboard, offline Field Kit, Community Alerts and the *Safe Water Lab* game. Node.js, no build step, bilingual, light and dark themes. | [`web/`](web/) |
| **Research** | The original notebooks: EY water-quality challenge, streamflow forecasting, allocation game theory and a satellite pollution pipeline. | [`research/`](research/) |

## Quick start

**Requirements:** Python 3.10+ and Node.js 20+.

```bash
# 1. Python: core package, API and tests
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -e ".[xgboost,api,dev]"

# 2. Train the chemistry model (≈1 min; writes models/water_quality.joblib + metrics)
python scripts/train_water_quality.py

# 3. Export the model for the web server (writes web/lib/model/water_quality.json; already committed)
python scripts/export_model_js.py

# 4. Web app → http://localhost:3000 (needs internet: it fetches live public data)
cd web && npm install && npm start

# 5. (optional) Intelligence API → http://localhost:8000/docs
uvicorn api.main:app --reload --port 8000
#    and let the web app proxy it under /api/ml/*:
ML_API_URL=http://localhost:8000 npm start
```

The exported model is committed, so step 4 works without steps 1–3. The first refresh of the 16 pilot sites takes about 30 seconds. Long-lived answers, such as climate history, are cached in `web/data-runtime/cache/`, so restarts are fast and the free APIs are not overused.

Run everything with Docker instead:

```bash
docker compose up --build      # web on :3000, API on :8000
```

### Tests

```bash
pytest                 # 29 Python tests: features, WQI, safety rules, models, allocation, API
cd web && npm test     # 26 Node tests: JS↔Python model parity, Safety Score rules, live engine (offline fixtures), API, phone line, drone agents
```

