<div align="center">

<img src="web/public/favicon.svg" width="72" alt="Aquora logo">

# Aquora

**Every drop, known.** Water-safety intelligence for Cameroon and Africa.

*Aqua* (water) + *aurora* (dawn): a new dawn for safe water. Built by team **Blue Ripples**.

[![SDG 6](https://img.shields.io/badge/UN%20SDG-6%20Clean%20Water%20%26%20Sanitation-26BDE2)](https://sdgs.un.org/goals/goal6)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB)
![Node](https://img.shields.io/badge/node-22%2B-339933)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Languages](https://img.shields.io/badge/UI-English%20%C2%B7%20Fran%C3%A7ais-0b7285)

</div>

---

Aquora gives every water point on Earth a **Safety Score** with plain-language reasons, in English and French, computed **live from public data**. Four stages run in sequence:

1. **Sense.** Nine public sources are queried live, with no API keys:
   - ERA5 climate and rain climatology, plus the GFS 31-member rain ensemble (Open-Meteo);
   - GloFAS river discharge: 10 years of history and a 30-day forecast;
   - World Bank / WHO-UNICEF JMP water and sanitation coverage;
   - WHO cholera reports and Disease Outbreak News;
   - GDACS flood alerts.
2. **Predict.** The Aquora XGBoost model estimates river chemistry from this month's climate. Live inputs are bias-corrected to the training data, and every estimate reports how much to trust it.
3. **Verify.** A community field test (pH, turbidity, E. coli) always outranks the model. OpenStreetMap shows the mapped water points nearby.
4. **Act.** The verdict (*safe / caution / boil / unsafe*) comes with a 16-day outlook band from the rain ensemble. People get it on a 3D globe, on the dashboard, by **phone call** (no internet, no reading) or by SMS.

The pilot follows **16 real water points in all 10 regions of Cameroon**, refreshed every 3 hours. Any other place on Earth is one click away.

> 📄 **The full project brief is in [PROJECT_BRIEF.md](PROJECT_BRIEF.md).** It covers the problem statement, solution and MVP, data, AI models and honest metrics, tech stack, business model and the X-factor.

## The product

Organisations sign up at `/app`, add their water points, record tests, get e-mail, SMS or webhook alerts and export IS 10500 or WHO reports. The public pilot, chat and phone line work as before.

```bash
docker compose up --build      # everything on http://localhost:3000; sign-up links appear in the log
```

**Start here:** [what is finished and what is not](docs/PRODUCTION_READINESS.md) · [putting it on a server](docs/DEPLOYMENT.md) · [all documents](docs/README.md)

## What's inside

| Part | What it does | Where |
|---|---|---|
| **Chemistry model** | XGBoost that estimates alkalinity, conductivity and phosphorus from satellite and climate features. It is validated on rivers it has never seen. | [`aquora/models/water_quality.py`](aquora/models/water_quality.py) |
| **Water Quality Index** | A transparent 0–100 index, weighted by WHO guidelines. Any E. coli caps it at 45. | [`aquora/wqi.py`](aquora/wqi.py) |
| **Safety Score** | Combines chemistry, microbiology, rain shocks, sanitation, outbreaks and anomalies into *safe / caution / boil / unsafe*, with the reasons and EN/FR advice. | [`aquora/risk.py`](aquora/risk.py) |
| **Anomaly detection** | A per-site IsolationForest that flags unusual readings, such as an illegal discharge, and names the parameter that drove the flag. | [`aquora/models/anomaly.py`](aquora/models/anomaly.py) |
| **Live engine** | Runs the pipeline for any latitude and longitude from public APIs. Each source is optional and its status is reported; responses are cached on disk; results stream to the browser as each source answers. | [`web/lib/live.js`](web/lib/live.js) |
| **Model in the browser server** | The same XGBoost trees, exported to JSON and evaluated in Node.js (tests check the predictions match Python), plus a credibility report: inputs imputed, inputs outside the training range, distance to the nearest training river. | [`scripts/export_model_js.py`](scripts/export_model_js.py), [`web/lib/xgb.js`](web/lib/xgb.js) |
| **16-day outlook** | The Safety Score re-run on each of the 31 GFS rain-ensemble members and the GloFAS flow forecast gives an honest P10 / P50 / P90 band. | [`web/lib/live.js`](web/lib/live.js) |
| **Phone line (IVR)** | A bilingual voice menu: type the code painted on the pump (T9: `DLA-WOU` = `352968`), press 0 for your location, or say a town. You hear the verdict, press 4 to hear what to do with the water, can get an SMS, and can report a problem. The same flow drives the browser call simulator and a real Africa's Talking voice line. | [`web/lib/ivr.js`](web/lib/ivr.js) |
| **What to do with this water** | Plain-language guidance for everyone: drink, cook, baby food, teeth, dishes, bathing, laundry, animals and gardens, each marked *yes / treat first / boil first / no*. Step-by-step treatment (WHO/CDC: boil 1 min, 2 drops of bleach per litre, safe storage, ORS), and the case where boiling does not help (chemical water). Shared by every channel. | [`web/lib/guide.js`](web/lib/guide.js) |
| **Public assistant: Telegram, web chat, voice** | One conversational assistant behind every public channel. Send a location or a town and get the verdict, how to use the water, the 7-day outlook, nearby water points, reports and alerts. A small open-source model (Qwen3 8B on Ollama, or any OpenAI-compatible server) only routes intent and words answers; every verdict comes from the engine. Rules take over when the model is down. Menus and commands are generated from one feature list, so a new feature appears on every channel. | [`web/lib/assistant.js`](web/lib/assistant.js), [`web/lib/public.js`](web/lib/public.js), [`web/lib/telegram.js`](web/lib/telegram.js) |
| **Aquora Ops (agents)** | The SolarSage agent loop brought to water: **Sense → Forecast → Decide → Execute → Verify** for every water point, on simulated sensor nodes (turbidity, conductivity, pH, free chlorine, faecal fluorescence, level) and a device bus. Decisions are costed in diarrhoea cases averted and cost per case; anything public waits for a person; actions are verified by telemetry and escalated if they did not work. | [`web/lib/ops/`](web/lib/ops/) |
| **Voice agent** | The caller module adapted to Cameroon: speak English, French or Pidgin to a phone line or the browser. LiveKit Agents + a realtime voice model, with tools that call the same assistant. | [`voice/`](voice/) |
| **Streamflow and drought allocation** | Quantile streamflow forecasts, crisis levels, and a quota-and-incentive game that protects drinking water first. | [`aquora/models/streamflow.py`](aquora/models/streamflow.py), [`aquora/allocation.py`](aquora/allocation.py) |
| **Intelligence API** | A typed FastAPI service with OpenAPI docs. | [`api/`](api/) |
| **Web app** | Landing page, operations dashboard, offline Field Kit, Community Alerts and the *Safe Water Lab* game. Node.js, no build step, bilingual, light and dark themes. | [`web/`](web/) |
| **Research** | The original notebooks: EY water-quality challenge, streamflow forecasting, allocation game theory and a satellite pollution pipeline. | [`research/`](research/) |

## Quick start

**Requirements:** Python 3.10+ and Node.js 22+.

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
docker compose --profile ml up --build      # with the Python API on :8000
```

### Tests

```bash
pytest                 # 34 Python tests: features, WQI, safety rules, models, allocation, API
cd web && npm test     # 87 Node tests (TEST_DATABASE_URL needed, see docs/TESTING.md): JS↔Python model parity, Safety Score rules, live engine (offline fixtures), API, phone line, drone agents,
                       #   water-use guidance, assistant, Telegram (fake Bot API), Ops agents (replayed scenarios)
cd voice && npm test   # 4 tests for the voice agent's Aquora client 
```

## The pages

| Page | For | Highlights |
|---|---|---|
| `/` | Everyone | The story, the 3-tap demo, the six pilot basins with live status, and live numbers |
| `/explore` | Everyone | A 3D globe coloured by real drinking-water access, with live GDACS floods and the rivers the AI learned from. Tap anywhere and watch the pipeline stream in, then hear the verdict or send it as an SMS |
| `/call` | People without smartphones | A working phone: DTMF tones, the IVR voice in English or French, live captions, speech input, an SMS at the end. Reports filed by phone reach the dashboard |
| `/chat` | Everyone | The same assistant as the Telegram bot, in the browser: send your location or name a place, tap *How to use it*, *7 days*, *Water points near me*, *Report a problem* |
| `/ops` | Utilities, health districts (administrator) | **Aquora Ops, simulated devices.** Replay a day (storm, chlorinator failure, cholera alert, drought, faulty sensor) at 1–60×. Watch the five agents sense, forecast, decide and act on every water point, approve or reject public actions, follow the device bus, stock at the hubs, and the cases averted |
| `/command` | Health districts (administrator) | **Drone swarm command, simulated.** Five rule-based agents (Watch, Planner, Fleet, Analyst, Response) rank the pilot sites, check live flying weather (gusts, rain, visibility) and range, send scouts, samplers, relays and couriers over a 3D Cameroon (Copernicus DEM relief, OpenStreetMap rivers), read a simulated sonde dip on board, and ask a person before any warning or delivery. Ends with a sortie report |
| `/dashboard` | Utilities, health districts, NGOs | Map of Cameroon, filterable site table, Safety Score with reasons, 16-week history and 16-day ensemble forecast, chemistry estimates with a trust meter, field tests, drought allocation on real GloFAS flows, a **Live sources** tab, alerts with SMS preview |
| `/field` | Community testers | Log a test in under a minute and get an instant verdict **offline**. Readings queue on the phone and sync when the network returns. |
| `/alerts` | Households | Type the code painted on the water point (e.g. `DLA-WOU`) to see today's status and advice, or file an anonymous report |
| `/lab` | Schools, families | *Safe Water Lab*: a 2-minute game that teaches household water treatment |

## Telegram bot

The bot is the web app's assistant on Telegram, so it always has the same features as the site.

1. In Telegram, open **@BotFather**, send `/newbot` and pick a name. BotFather gives you a token. Keep it secret.
2. Start the web app with the token:

   ```powershell
   $env:TELEGRAM_BOT_TOKEN = "<token from BotFather>"
   cd web; npm start
   ```

   With no public URL, the bot uses long polling: it works from a laptop and needs no open ports.
3. On a server with HTTPS, also set `TELEGRAM_WEBHOOK_URL=https://your.host`. Telegram then posts to `/api/telegram/<secret>`. The secret is derived from the token and checked against Telegram's secret header.

People send their location 📍 or a town and get: the verdict, *how to use it*, *7 days*, *water points near me*, *report a problem*, and *alert me if it changes* (checked every 3 hours). The commands and menu (`/check`, `/use`, `/forecast`, `/nearby`, `/sites`, `/report`, `/alerts`, `/lang`) come from the feature list in `web/lib/public.js`.

**The model.** By default the assistant uses `qwen3:8b` on a local [Ollama](https://ollama.com) (`ollama pull qwen3:8b`). Set `LLM_MODEL` for another open model, `LLM_API=openai` with `LLM_URL` for an OpenAI-compatible server, or `LLM_URL=off` for rules only. The model never decides whether water is safe.

## Repository layout

```
Aquora/
├── aquora/                 Python package: features, WQI, safety score, models, allocation, Cameroon pilot
├── api/                     FastAPI intelligence service (/v1/...)
├── web/                     Node.js web app (server, offline assessment, static pages, EN/FR, assistant, Telegram, Ops agents)
├── deploy/                  Production: compose, Caddy, backup, monitoring, deploy script
├── voice/                   Voice agent (LiveKit + realtime model), grounded on the web app's assistant
├── scripts/                 train_water_quality.py, build_cameroon_demo.py
├── data/
│   ├── south_africa/        EY challenge training data (Landsat + TerraClimate features, 9,319 samples)
│   └── cameroon/            pilot_sites.json (real names, coordinates, source types)
├── models/                  Trained model metrics (the .joblib is rebuilt locally)
├── research/                Original research notebooks (see research/README.md)
├── docs/                    Architecture, API, model card, data sheet
├── tests/                   Python tests
└── PROJECT_BRIEF.md         Problem, solution, AI, stack, business model, X-factor
```

## Honest numbers

The chemistry model is evaluated with **grouped 5-fold cross-validation by location**. Each test fold contains only rivers the model never saw during training, which is the realistic setting for deploying in a new country.

| Target | R² (log scale) | RMSE |
|---|---|---|
| Total alkalinity | 0.26 | 66 mg/L |
| Electrical conductance | 0.22 | 306 µS/cm |
| Dissolved reactive phosphorus | 0.05 | 52 µg/L |

These scores are modest. They are the reason Aquora treats satellite estimates as a **first screen** and lets community field tests always override them. Satellites cannot see bacteria. See [docs/MODEL_CARD.md](docs/MODEL_CARD.md).

**How far the model travels.** The chemistry model learned from 162 South African rivers. Each live estimate reports its *model support*: the share of the model's attention that rests on live inputs inside the training range. It also lists the inputs that were imputed or outside that range, and the distance to the nearest training river. Spectral bands are not read live yet (next step: Sentinel-2 via the Planetary Computer), so they use training medians. Field tests always win.

> ⚠️ **Live data, honest limits.** Every number in the web app comes from public sources at the time shown, or from Field Kit submissions; nothing is simulated, except on `/command` and `/ops`, where the drones, sensor nodes, devices, stock and their readings are simulated (clearly labelled), and the Ops health-cost figures use stated assumptions (`web/lib/ops/agents.js`, `ASSUMPTIONS`) while the sites, scores, weather, terrain and rivers they plan from are live. Simulated readings are never stored as field tests. Country statistics (sanitation, water access, cholera) are national or urban/rural, not local. Outbreak news is country-level. Aquora supports decisions; it does not replace laboratory confirmation or the health authorities. `data/cameroon/demo.json` (synthetic) is kept only for the Python API's offline `/sites` endpoints and its tests.

## Documentation

- [PROJECT_BRIEF.md](PROJECT_BRIEF.md): problem statement, solution, MVP, AI, tech stack, business model, X-factor, roadmap
- [docs/README.md](docs/README.md): index of all documents, by task
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how data flows from pixels to an SMS
- [docs/API.md](docs/API.md): REST endpoints for the web app and the intelligence API
- [docs/MODEL_CARD.md](docs/MODEL_CARD.md): models, metrics, limits and intended use
- [docs/DATA.md](docs/DATA.md): datasets, provenance and licences
- [CONTRIBUTING.md](CONTRIBUTING.md) · [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## License

[Apache License 2.0](LICENSE). Parts of `research/01_water_quality_prediction` come from the EY AI & Data Challenge starter kit and keep their original licence and notices. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
