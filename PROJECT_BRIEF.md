# JalMaji: Project Brief

**Every drop, known.** An AI water-safety early-warning system for Cameroon, built to scale across Africa.

| | |
|---|---|
| **Theme** | UN Sustainable Development Goal 6: Clean Water and Sanitation (targets 6.1, 6.3, 6.4, 6.5) |
| **Name** | *Jal* (जल, Hindi) + *Maji* (Swahili): both mean "water". The name comes from an India–Africa partnership and points to one shared goal. |
| **Pilot country** | Cameroon: 16 water points, 10 regions, 6 river basins |
| **Stage** | Working MVP. Models, API, web app and offline Field Kit work end to end; the 16-site pilot runs on live public data (the research series in `jalmaji/cameroon.py` stay synthetic) |
| **Users** | Water utilities, district health teams, NGOs and donors, community testers, households |

---

## 1. Problem statement

### The exact problem

> **People in Cameroon, and across sub-Saharan Africa, drink water that nobody has tested, and they learn it was unsafe only when people fall sick.**
>
> Water-quality monitoring is slow, expensive and concentrated in a few cities. A rural district may wait weeks for a single laboratory result. Rain-driven contamination and cholera outbreaks move in days. No single tool turns the scattered signals that already exist into a timely, trusted, local decision of the form *"is this water point safe today, and what should we do?"* Those signals are satellite imagery, rainfall, field tests and clinic reports.

### Why it matters in Cameroon

Figures below are approximate. Exact values, years and links are in [§12 Sources](#12-sources).

- **Access gap.** A large share of Cameroonians, and most rural households, rely on rivers, springs, unprotected wells and kiosks. Coverage of *safely managed* drinking water and *basic* sanitation is far below the SDG 6 target, and the rural–urban gap is wide (WHO/UNICEF JMP).
- **Cholera keeps returning.** Cameroon had a major cholera outbreak in 2021–2023, with **more than 20,000 reported cases and several hundred deaths** across the Littoral, Centre, South-West and the Far North (WHO). Outbreaks follow the rains, when the first heavy downpours wash latrine and market waste into sources.
- **Climate and conflict pressure.** In the Far North, Lake Chad's open-water area has **shrunk dramatically since the 1960s** (often cited as ~90%; UNEP/FAO). Farmers, herders and towns compete for the water that is left, and displacement concentrates people around fragile sources.
- **Monitoring is thin.** Laboratory capacity is concentrated in Yaoundé and Douala. Utilities monitor piped networks, but the rivers, springs and wells that most rural people use are rarely tested.
- **Two official languages.** Any public-health message must work in **English and French**, on basic phones, often offline.

### Why it matters across Africa

Sub-Saharan Africa has **the largest number of people without basic drinking water of any region, roughly 400 million people** (JMP). Diarrhoeal disease from unsafe water, sanitation and hygiene remains a leading cause of death in children under five. The same pattern of rain, contamination, outbreak and late response repeats from the Lake Chad basin to the Great Lakes. The same data that JalMaji uses exists everywhere: free satellite imagery, global climate grids, DHIS2 health reporting and community volunteers.

### Who feels the problem

| Stakeholder | Today | With JalMaji |
|---|---|---|
| **Household** | Guesses from colour and smell. Clear water can still carry cholera. | Types the water-point code, or receives an SMS: *"Boil first, because heavy rain and bacteria were found."* |
| **Community tester / health volunteer** | Paper forms, no feedback, results lost | Instant verdict on the phone, even offline; readings sync when the network returns |
| **District health officer** | Learns of contamination from clinic admissions | Sees ranked alerts **before** cases rise, with reasons they can audit |
| **Utility / basin authority** | Monitors its network, has no view of raw sources; drought rationing is political | National map, forecasts, anomaly alerts, and a transparent drought-allocation model |
| **NGO / donor** | Hard to target WASH spending or prove impact | Risk-ranked sites to target and a monitoring record to report impact |

---

## 2. The solution

JalMaji is a **water-safety intelligence layer**. It reads four kinds of signal, turns them into one explainable **Safety Score** per water point, and delivers a clear action to the people who need it.

```
 SENSE                      PREDICT                     VERIFY                    ACT
 Landsat / Sentinel-2  ──►  Chemistry model (XGBoost)   Community field tests ──► Safety Score + reasons
 TerraClimate rainfall ──►  30-day WQI forecast    ──►  (pH, turbidity, E. coli)  ──► Dashboard · SMS · radio
 River gauges          ──►  Streamflow quantiles        Anomaly detection         ──► Drought allocation
 District health data  ──►  Outbreak signal                                       ──► Boil / avoid advice EN·FR
```

**Design principles**

1. **Grounded.** Field tests outrank predictions. Satellites cannot see bacteria, so a satellite estimate is only a first screen.
2. **Cautious by rule.** If E. coli is found, the point can never be shown as safe, whatever the averages say. Without a microbiology test, a point can show *caution* at best.
3. **Explainable.** Every score lists its *drivers* and how many points each one cost.
4. **Honest.** Every score shows its confidence, and the system says when data is old or missing.
5. **Local and offline-first.** Bilingual EN/FR, alerts that fit in one SMS, and a Field Kit that works with no signal.
6. **Private by design.** Community reports are anonymous; health data is used only as district totals.

---

## 3. MVP: what works today

| Component | Status | Detail |
|---|---|---|
| Chemistry model | ✅ trained | XGBoost, 3 targets, 9,319 samples, grouped CV by location ([`jalmaji/models/water_quality.py`](jalmaji/models/water_quality.py)) |
| Water Quality Index | ✅ | 9 parameters, weighted by WHO guidance, E. coli cap ([`jalmaji/wqi.py`](jalmaji/wqi.py)) |
| Safety Score | ✅ | 6 signals, 4 levels, drivers, EN/FR advice, confidence, hard safety rules ([`jalmaji/risk.py`](jalmaji/risk.py)) |
| Anomaly detection | ✅ | Per-site IsolationForest that names the parameter behind each flag ([`jalmaji/models/anomaly.py`](jalmaji/models/anomaly.py)) |
| WQI forecaster | ✅ | Quantile GBM, P10/P50/P90 out to 30 days ([`jalmaji/models/forecaster.py`](jalmaji/models/forecaster.py)) |
| Streamflow + allocation | ✅ | Quantile flow model, crisis levels, quota + incentive game ([`jalmaji/models/streamflow.py`](jalmaji/models/streamflow.py), [`jalmaji/allocation.py`](jalmaji/allocation.py)) |
| Cameroon pilot | ✅ synthetic | 16 real sites, simulated series, a simulated discharge event at Edéa ([`jalmaji/cameroon.py`](jalmaji/cameroon.py)) |
| Intelligence API | ✅ | FastAPI: `/v1/wqi`, `/v1/score`, `/v1/predict/chemistry`, `/v1/anomaly`, `/v1/allocation/simulate`, `/v1/sites`, `/v1/alerts`, `/v1/model/card` |
| Operations dashboard | ✅ | Map, table, score breakdown, forecast chart, chemistry, field tests, drought slider, SMS preview |
| Field Kit (offline) | ✅ | Same assessment rules on the phone; local queue; sync when back online |
| Community Alerts | ✅ | Water-point lookup, advice, anonymous problem reports |
| Safe Water Lab | ✅ | Educational mini-game on household water treatment |
| Live data engine | ✅ | Nine public sources, any point on Earth, streamed to the browser |
| Explore the planet | ✅ | 3D globe with real water-access, flood and training-site layers |
| Phone line (IVR) | ✅ | Bilingual voice menu, keypad codes, SMS, reports by phone; real-line adapter |
| Drone command (simulation) | ✅ | Five agents plan from live data; drones and readings simulated in 3D; a person approves warnings |
| Tests | ✅ | 29 Python + 26 Node tests |

**The pilot today** is computed live, every 3 hours, from public data (see `/dashboard` → *Live sources*):

- 16 water points in towns of about 6 million people (GeoNames)
- Each site's verdict comes from that day's rain against its 2010–2024 normal, GloFAS river flow against 10 years of record, urban or rural sanitation coverage, WHO outbreak reports and the chemistry model. Untested river and lake water is never rated "safe".
- A Field Kit test or a phone report changes the site's verdict within seconds.

---

## 4. Data

| Dataset | Use | Notes |
|---|---|---|
| **EY AI & Data Challenge: water quality (South Africa)** | Training data for the chemistry model | 9,319 samples, 162 river locations, 2011–2015. Targets: total alkalinity, electrical conductance, dissolved reactive phosphorus. Joined with Landsat and TerraClimate features. Found in `data/south_africa/`. |
| **Landsat 8/9 Collection 2 L2** (USGS, via Microsoft Planetary Computer) | Spectral features | Bands blue, green, red, NIR, SWIR1, SWIR2 → MNDWI, NDTI, NDSSI, NDVI, chlorophyll proxies |
| **Sentinel-2 L2A** (ESA Copernicus) | Higher-resolution alternative | Band mapping to Landsat in [`jalmaji/features.py`](jalmaji/features.py) (`SENTINEL2_TO_LANDSAT`) |
| **TerraClimate** (monthly, ~4 km) | Climate features | Precipitation, PET, runoff, soil moisture, Tmax/Tmin, wind |
| **Streamflow time series** | Research for the streamflow model and allocation thresholds | See `research/02_streamflow_forecasting` |
| **Community field tests** | Ground truth and override | pH, turbidity, E. coli (H2S strip / Colilert), free chlorine, conductivity, nitrate, DO, temperature |
| **District health data (DHIS2)** | Outbreak signal | Weekly totals of acute watery diarrhoea and cholera per health district only; no individual records |
| **WHO/UNICEF JMP** | Sanitation coverage priors | Share of the population with at least basic sanitation |
| **Cameroon pilot (synthetic)** | Demonstration | Real site names and coordinates; series, tests, populations and cases generated by `jalmaji/cameroon.py` |

Deployment path for Cameroon: replace the synthetic generator with (a) live Landsat/Sentinel-2 extraction, already prototyped in `research/01` and `research/04`; (b) Field Kit submissions; (c) a DHIS2 export from the Ministry of Public Health (MINSANTE); (d) gauge data from the water ministry (MINEE) and the utility (CAMWATER).

---

## 5. AI and models

### 5.1 Chemistry from space: `WaterQualityModel`

- **Task.** Regress three water-chemistry targets from satellite and climate features. Modelling is done in `log1p` space because the targets are heavily skewed.
- **Features (23).**
  - 3 Landsat bands (blue, NIR, SWIR1).
  - 7 TerraClimate variables.
  - 13 engineered indices: NDMI, MNDWI, NDTI, NDSSI, NDVI, chlorophyll proxy, red/blue ratio, water balance and water deficit (ppt vs. PET), temperature range, runoff ratio, soil-wash, and rain vs. vegetation.
- **Algorithm.** XGBoost (700 trees, learning rate 0.03, max depth 6, subsampling and L1/L2 regularisation). Falls back to scikit-learn's HistGradientBoosting when XGBoost is not installed.
- **Validation.** `GroupKFold(5)` **by location**. Every test fold contains only rivers the model never saw. This is deliberately harder than a random split, which leaks information between nearby samples of the same river and inflates scores.

| Target | R² (log) | R² | RMSE |
|---|---|---|---|
| Total alkalinity | **0.263** | 0.211 | 66.3 mg/L |
| Electrical conductance | **0.218** | 0.200 | 305.8 µS/cm |
| Dissolved reactive phosphorus | **0.053** | −0.034 | 51.8 µg/L |

**What this means.** Satellites can explain about a quarter of the variance in alkalinity and conductivity on unseen rivers, enough to rank sites and spot trends. Phosphorus is close to unpredictable from space at this resolution. JalMaji therefore **never uses the chemistry model alone**: it is one 22%-weighted signal in the Safety Score, it is labelled "satellite-based", and field tests override it. The most important features are temperature range, soil moisture, soil-wash and turbidity indices, which is physically plausible: run-off brings dissolved solids.

### 5.2 Water Quality Index

A weighted arithmetic index from 0 to 100. Each parameter gets a sub-index between 0 and 100 based on WHO / national guideline ranges.

- **Weights:** E. coli 0.30, turbidity 0.15, pH 0.10, nitrate 0.10, conductivity 0.09, phosphorus 0.09, free chlorine 0.08, alkalinity 0.05, dissolved oxygen 0.04.
- **Rule:** any detectable E. coli caps the WQI at 45.
- **Bands:** excellent ≥ 80, good ≥ 60, fair ≥ 40, poor ≥ 20, very poor below 20.

### 5.3 JalMaji Safety Score

The Safety Score fuses six signals, each scored 0–1 for risk:

| Signal | Weight | Source |
|---|---|---|
| Microbial (E. coli) | 0.30 | Field test |
| Chemistry (WQI) | 0.22 | Field test, lab or satellite estimate |
| Rain shock (7-day rain vs. seasonal normal) | 0.14 | TerraClimate / rain gauges |
| Sanitation gap upstream | 0.14 | JMP / census |
| Outbreak pressure (cases in last 14 days) | 0.12 | DHIS2 |
| Anomaly | 0.08 | IsolationForest |

- **Score:** 100 × (1 − weighted risk).
- **Levels:** **safe** ≥ 75, **caution** ≥ 58, **boil** ≥ 40, **unsafe** below 40.
- **Hard rules, which override the average:**
  - any E. coli → at least *boil*;
  - E. coli ≥ 100 CFU/100 mL, or E. coli together with ≥ 5 nearby cases → *unsafe*.
- **Each score returns:** its drivers (points lost per signal, with EN/FR text), advice in EN/FR, a confidence level that drops with missing signals and stale tests, and a disclaimer.

### 5.4 Anomaly detection: `SensorAnomalyDetector`

- An IsolationForest is trained on each site's own history, with 5% expected contamination.
- It returns an anomaly flag, a score, and the **driver**: the parameter furthest from that site's normal, as a z-score.
- The goal is to catch illegal discharges, pipe bursts and failing treatment plants that a fixed national threshold would miss.

### 5.5 Forecasting: `WQIForecaster`

- Quantile gradient boosting (P10/P50/P90) using lagged WQI, rolling statistics, rain and seasonality.
- Horizons are 1, 7, 14 and 30 days, interpolated to daily values.
- Hold-out results on the pilot series:

| Horizon | MAE (WQI points) | P10–P90 coverage |
|---|---|---|
| 1 day | 5.4 | 0.70 |
| 7 days | 7.0 | 0.65 |
| 14 days | 7.1 | 0.67 |
| 30 days | 7.5 | 0.63 |

The nominal P10–P90 coverage is 0.80; the observed 0.63–0.70 means the intervals are slightly too narrow. This is documented, and conformal calibration is on the roadmap. These numbers come from **synthetic** pilot series, so they show that the pipeline works, not how it performs in the field.

### 5.6 Streamflow and drought allocation

- **Streamflow.** A quantile GBM forecasts river flow 7 days ahead. The flow is mapped to crisis levels (normal, alert, crisis, severe) using two thresholds: the alert-level low-flow target (**DOE**, *débit objectif d'étiage*) and the crisis flow (**DCR**, *débit de crise*).
- **Allocation game** (ported from the research notebooks):
  - Quotas shrink by priority as the crisis level rises.
  - Vital uses (drinking water, clinics) are never cut or fined.
  - Over-users pay fines proportional to their income; under-users are rewarded when the river is stressed.
  - The simulation reports both ecological and economic impact, which a basin authority needs to defend a decision publicly.
- **In the dashboard:** a slider lets an operator ask "what if the flow were X?" and see the effect live.
- **Evidence from the research simulations** (216 scenarios per policy, varying forecast bias, uncertainty and scarcity):
  - Ecological score: priority quotas + incentives **0.95**, uniform restrictions **0.81**.
  - Economic score: **0.87** vs **0.07**.
  - Drinking-water priority respected: **84%** of scenarios vs **61%**.

  See `research/03_water_allocation_game_theory`.

### 5.7 Responsible AI

- Pilot data is labelled synthetic everywhere.
- Every score carries a "decision support" disclaimer.
- No personal data: reports are anonymous, the GPS position is attached only if the tester opts in, and health data is used only as aggregates.
- The safety rules are deterministic and testable, and they are pinned by unit tests in Python and JavaScript.
- The model card ([docs/MODEL_CARD.md](docs/MODEL_CARD.md)) states the limits: training data is South African, so transfer to Cameroon is not yet validated; satellites cannot detect pathogens; cloud cover limits imagery in the wet season.

---

## 6. Tech stack

| Layer | Technology | Why |
|---|---|---|
| Earth observation | Microsoft Planetary Computer STAC, `pystac-client`, `odc-stac`, `rioxarray` | Free, global, analysis-ready Landsat / Sentinel-2 / TerraClimate |
| ML | Python 3.10+, pandas, NumPy, scikit-learn, **XGBoost**, joblib | Proven on tabular EO data; runs on a laptop CPU |
| Research | Jupyter, Optuna, SHAP-style importance, Snowflake notebooks (EY starter kit) | Reproducible experiments |
| Intelligence API | **FastAPI**, Pydantic v2, Uvicorn | Typed, self-documenting (OpenAPI), fast |
| Web app | **Node.js 20 + Express**, vanilla ES modules, hand-drawn SVG charts and map | No build step and no framework, so it is small enough for 2G/3G; runs on a district-office laptop |
| Offline | `localStorage` queue, shared JS assessment rules | The Field Kit works without signal |
| i18n | EN/FR dictionary, `lang` toggle | Cameroon's two official languages |
| Security | Strict CSP (no inline scripts, no third-party code), rate limiting, input validation, atomic JSON store | Safe for a public demo |
| Delivery (roadmap) | Africa's Talking / Orange SMS API, WhatsApp Business, community radio scripts | Reaches basic phones |
| Data (roadmap) | PostgreSQL + PostGIS, DHIS2 API connector | Scale beyond the JSON store |
| DevOps | Docker, docker-compose, GitHub Actions (pytest + node test + ruff) | One command to run, CI on every push |

---

## 7. Business model and revenue

JalMaji is designed as a **public-good core with paid services on top**. Communities never pay to see whether their water is safe; institutions pay for monitoring, integration and insight.

### Customers and offers

| # | Revenue stream | Customer | Offer | Indicative pricing (assumption) |
|---|---|---|---|---|
| 1 | **B2G SaaS: national / regional water-safety platform** | Water ministry (MINEE), utility (CAMWATER), municipal councils, MINSANTE health districts | Dashboard, alerts, forecasts, allocation, integration with DHIS2 and SCADA | Annual licence per region, e.g. US$15–40k per region per year |
| 2 | **Per-site monitoring subscription** | Utilities, private water operators, mining and agro-industry (compliance), hotels, hospitals | Continuous satellite + field monitoring per water point, compliance reports | US$10–50 per site per month |
| 3 | **Programme monitoring for NGOs and donors** | UNICEF, WHO, World Bank, AfDB, USAID-successor programmes, WaterAid, Red Cross | Targeting of WASH spending, outbreak early warning, **impact measurement and verification** | Fee per programme or 2–5% of the monitoring and evaluation budget |
| 4 | **Field Kit bundles** | NGOs, schools, community-health programmes | Low-cost test kits + training + app; can be sponsored or social-enterprise priced | Margin on kits (e.g. ~US$5–15 per kit), training fees |
| 5 | **Data and API licensing** | Insurers, agritech, researchers, climate-risk analytics | Water-risk indices, historical scores and forecasts via API | Usage-based tiers |
| 6 | **Industrial discharge and ESG reporting** | Breweries, palm oil, mining, textiles | Upstream/downstream monitoring, anomaly alerts, ESG / CSRD-style water disclosures | Enterprise subscription |
| 7 | **Parametric insurance and climate-finance triggers** | Insurers, the African Risk Capacity model, adaptation funds | Drought and contamination indices as objective payout triggers | Licence + revenue share |
| 8 | **Results-based financing** | Water-quality and health outcome bonds | An independent verification layer for "safe water days delivered" | Verification fee |

### Why customers pay

- **Cost avoided.** A single cholera outbreak response (treatment centres, oral vaccine campaigns, lost workdays) costs far more than year-round monitoring. Earlier alerts mean smaller outbreaks.
- **Compliance.** Industry needs to show it is not polluting; utilities need to show their water meets standards.
- **Accountability.** Donors increasingly require measured outcomes, not just counts of wells built.

### Go-to-market

1. **Pilot (0–6 months):** one region, e.g. Littoral (Douala) or the Far North (cholera hotspot), with a health district + CAMWATER + an NGO partner; grant-funded.
2. **National (6–18 months):** all 10 regions through MINEE/MINSANTE; train community testers through existing community-health-worker networks.
3. **Regional (18–36 months):** expand to the Lake Chad basin (Chad, Niger, Nigeria) via the Lake Chad Basin Commission, then to CEMAC/ECOWAS countries. The models and app are country-agnostic: add a site registry and a language file.

### Funding path

Grants and challenge prizes (water, climate and health innovation funds) for the pilot. Next, B2G and donor contracts. Then enterprise and data revenue for sustainability.

### Cost structure (lean)

- Satellite and climate data are free; compute runs on CPU.
- The main costs are field kits, tester stipends, SMS and local staff.
- The software is deliberately light: one small server can serve a country-scale pilot.

---

## 8. X-factor: why JalMaji is different

1. **Space, people and clinics in one score.** Most tools do only one of these: remote sensing, sensor networks or disease surveillance. JalMaji fuses all three into one explainable number with a clear action.
2. **Safety rules no model can override.** Bacteria always win. A model can never call water safe when E. coli is present. That makes the system trustworthy for public health, not just accurate on average.
3. **Honest AI.** Validated on rivers it has never seen, metrics published as they are, uncertainty bands on every forecast, confidence on every score. Many demos inflate accuracy with leaky random splits; JalMaji does not.
4. **Built for the last mile.** Works offline, bilingual EN/FR, alerts that fit in 160 characters, no app-store install, no heavy framework. It runs on a district laptop and a basic phone.
5. **From alert to fair decision.** Beyond "is it safe?", JalMaji also answers "who gets water in a drought?" with a transparent game-theory model that protects drinking water and clinics first. This matters in the Lake Chad basin, where water scarcity drives conflict.
6. **Community ownership.** Local testers are the ground truth, and their readings override the AI. The *Safe Water Lab* game teaches treatment at home, so the system builds capacity instead of dependency.
7. **India–Africa DNA.** The name and the approach bring South–South lessons, such as India's Jal Jeevan Mission field-test-kit model and its community water committees, to African water challenges.

---

## 9. Impact and metrics

| Metric | How it is measured |
|---|---|
| Lead time of warnings | Days between a JalMaji alert and the rise in district cases or a lab-confirmed contamination |
| Coverage | Water points with a fresh score (≤ 30 days) / total water points |
| Tests logged | Field Kit submissions per tester per month |
| Action rate | Alerts followed by an action (chlorination, notice, repair) within 48 h |
| Household reach | SMS and alert-page views per alert |
| Outcomes (long term) | Change in diarrhoea / cholera incidence in pilot districts vs. comparison districts |

SDG indicators served: **6.1.1** (safely managed drinking water), **6.3.2** (ambient water quality), **6.4.2** (water stress), **6.5.1** (integrated water resources management), and health target **3.9.2** (deaths from unsafe WASH).

---

## 10. Roadmap

| Phase | Deliverables |
|---|---|
| **Now (MVP)** | Models, Safety Score, API, dashboard, offline Field Kit, alerts, synthetic Cameroon pilot |
| **Next 3 months** | Live Landsat/Sentinel-2 extraction for the 16 sites; SMS gateway (Africa's Talking / Orange); PostgreSQL/PostGIS; tester accounts and supervisor review |
| **3–9 months** | Field pilot with a health district: collect labelled Cameroonian samples and **re-train / fine-tune** the chemistry model on local data; conformal prediction intervals; DHIS2 connector |
| **9–18 months** | National roll-out; WhatsApp bot; community-radio scripts; vernacular-language audio alerts (e.g. Pidgin, Fulfulde, Ewondo, Duala); low-cost IoT sensors at key intakes |
| **18 months+** | Lake Chad basin and CEMAC expansion; parametric-insurance indices; open data portal |

---

## 11. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Model trained on South African rivers may not transfer | Treated as a first screen only; field tests override; re-training on Cameroonian data is the first pilot goal |
| Cloud cover in the rainy season blocks imagery | Sentinel-2 + Landsat fusion, climate-only fallback, more weight on field tests |
| False reassurance | Hard rules: no "safe" without a microbiology test; any E. coli → boil |
| Alert fatigue | Ranked alerts, confidence levels, thresholds tuned with health officers |
| Data access (health, gauges) | Partnership agreements with MINSANTE / MINEE; aggregated data only |
| Tester retention | Stipends, recognition, feedback loop in the app, integration with existing community-health-worker programmes |
| Connectivity | Offline-first app, SMS fallback, small page weight |
| Sustainability after grants | Diversified B2G, NGO, enterprise and data revenue (§7) |

---

## 12. Sources

Figures quoted in this brief are approximate and should be checked against the latest editions before external use:

- WHO/UNICEF Joint Monitoring Programme (JMP): *Progress on household drinking water, sanitation and hygiene*, country file for Cameroon and regional estimates for sub-Saharan Africa. https://washdata.org
- WHO: Disease Outbreak News and AFRO situation reports on cholera in Cameroon (2021–2023). https://www.who.int/emergencies/disease-outbreak-news
- UNEP / FAO and the Lake Chad Basin Commission: assessments of Lake Chad surface-area change since the 1960s.
- UN SDG 6 indicator metadata. https://sdgs.un.org/goals/goal6
- EY AI & Data Challenge: water-quality dataset and starter notebooks (see `research/01_water_quality_prediction`).
- USGS Landsat Collection 2, ESA Copernicus Sentinel-2, TerraClimate (Abatzoglou et al., 2018), via the Microsoft Planetary Computer.
- WHO *Guidelines for Drinking-water Quality*, 4th edition with addenda (parameter ranges used in the WQI).

---

*JalMaji is decision support. It does not replace laboratory confirmation or the instructions of the health authorities.*
