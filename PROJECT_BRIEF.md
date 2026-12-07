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

