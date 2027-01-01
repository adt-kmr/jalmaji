# API reference

Aquora exposes two HTTP APIs:

- **Web API** (`web/`, Node, port 3000) serves the pilot snapshot and stores field data.
- **Intelligence API** (`api/`, FastAPI, port 8000) provides live scoring and models. Interactive docs are at `http://localhost:8000/docs`.

The web app can proxy the intelligence API under `/api/ml/*` when `ML_API_URL` is set.

## Customer API (`/api/v1`)

Create a key under Settings > API keys and send `Authorization: Bearer aq_…`. A *read* key reads; a *write* key can also add tests. Calls count against the plan, per minute and per month.

```bash
curl https://DOMAIN/api/v1/readings -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"site_id":"…","readings":{"ph":7.1,"ecoli_cfu_100ml":0},"method":"lab","client_id":"lims-2027-00042"}'
```

Success is `{"success":true,"data":…}`. Failure is `{"success":false,"error":{"code","message","details","request_id"}}` with codes such as `VALIDATION_ERROR` (400), `UNAUTHENTICATED` (401), `PLAN_LIMIT` (402), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `RATE_LIMITED` (429) and `DATABASE_UNAVAILABLE` (503). Wait and repeat after 429 and 503. Send your own `client_id` (8–64 letters, digits, `-`, `_`) with each test: repeating it never stores a second one.

| Method | Path | Key | |
|---|---|---|---|
| GET | `/sites`, `/sites/:id` | read | Water points with status; one with its history |
| GET | `/readings?site_id=&status=&from=&to=&limit=&cursor=` | read | Tests, newest first. Pass the returned cursor for the next page |
| POST | `/readings` | write | Adds a test. It waits for review by an analyst |
| GET | `/alerts?status=open` | read | |
| GET | `/assess?lat=&lon=&source_type=` | read | Live assessment of any place; takes seconds |
| POST | `/check` | read | Judges values without storing: `{"readings":{…},"standard":"bis"}` |
| GET | `/reports/compliance?from=&to=&format=json\|csv` | read | Team plan and above |
| GET | `/plans`, `/standards` | none | |

Everything else under `/api/v1` (accounts, team, channels, billing) belongs to the console and needs a signed-in person.

### Webhooks

Events `alert.opened`, `alert.escalated` and `alert.resolved` arrive as JSON with `X-Aquora-Event-Id` and `X-Aquora-Signature: t=<unix>,v1=<hex>`. Verify before trusting:

```js
const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header) ?? [];
const want = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
const ok = v1 && Math.abs(Date.now() / 1000 - t) < 300 && crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(want));
```

Answer 2xx within 10 seconds. Failures are repeated up to five times, so ignore ids you have already seen.

## Web API (`http://localhost:3000`)

The original public API. Its paths and answers have not changed, except: tests from the public are marked unreviewed, notes and positions are not returned, and in production `/api/ml/*` and the simulation consoles need staff rights.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | `{ ok, sites, as_of, ml_api }` |
| GET | `/api/summary` | Snapshot date, country, disclaimer, totals, model metrics |
| GET | `/api/sites` | All water points (id, name, city, region, basin, lat/lon, source type, population, score, level) |
| GET | `/api/sites/:id` | Full site record: score breakdown, forecast, chemistry, field tests, flow and allocation, plus the latest `community_readings` |
| GET | `/api/alerts?lang=en\|fr` | Active alerts with localised advice |
| GET | `/api/field-readings?site=ID` | Latest 50 Field Kit submissions |
| POST | `/api/field-readings` | Submit a field test; returns the stored row with its `assessment` |
| GET | `/api/community-reports` | Latest 50 anonymous reports |
| POST | `/api/community-reports` | `{ site_id, kind, note? }`, where `kind` is one of `smell, colour, illness, broken, dry, other` |
| GET | `/api/live/point?lat=&lon=&name=` | The whole live pipeline for any point on Earth: `score`, `inputs`, `signals` (rain, river, sanitation, water access, cholera, outbreak news, floods, field test), `chemistry` with `credibility`, 16-day `forecast`, 52-week `history`, and per-source `sources` status and timing |
| GET | `/api/live/stream?lat=&lon=&src=river\|spring\|well\|tap` | The same, as Server-Sent Events: `source` (start/done per public source), `stage` (sense → predict → verify → act), then `result` or `failure` |
| GET | `/api/live/search?q=` | Place search (GeoNames via Open-Meteo): name, region, country, lat/lon, population |
| GET | `/api/live/waterpoints?lat=&lon=&r=3000` | Mapped water points from OpenStreetMap within `r` metres (500–8000) |
| GET | `/api/live/world` | Globe layers: World Bank basic water and sanitation by country, WHO water-borne outbreak news, GDACS floods, the model's training sites and metrics |
| POST | `/api/ivr` | Phone line, one turn: `{ session?, digits? \| text?, lat?, lon? }` → `{ session, say[], lang, expect, end?, sms?, report? }` |
| GET | `/api/ivr/codes` | Keypad codes of the pilot water points (`DLA-WOU` → `352968`) |
| GET | `/api/command/plan?pads=KOU` | Drone agents (simulation): Watch ranking, live flying weather per hub and site, missions (`go`, `hold`, `out_of_range`, `queued`) with assigned scout / sampler / relay, link type, energy, a bilingual agent log, and forward-pad `proposals`. `pads` adds approved forward pads |
| POST | `/api/command/sample` | `{ site_id, drone_id? }` → a **simulated** sonde dip (`simulated: true`) built from the site's live data: readings, field WQI, Safety Score before → after, conductivity check against the satellite model, and the Response agent's proposed actions. Same site and day give the same reading. Nothing is stored |
| GET | `/api/command/terrain` | Elevation every 0.5° over Cameroon (Copernicus DEM via Open-Meteo), cached for a year |
| GET | `/api/command/rivers` | Main rivers of Cameroon from OpenStreetMap (Overpass), thinned to ~1.5 km, cached for a year |
| POST | `/api/ivr/voice` | Africa's Talking voice callback (`sessionId`, `dtmfDigits`, form-encoded) → voice XML (`<Say>`, `<GetDigits>`) |
| GET | `/api/guide?site=ID` | Plain-language guidance for a pilot site (site code or keypad number): `kind` (safe, caution, boil, unsafe, chemical), `headline`, `why`, `uses[]` (drink, cook, baby, teeth, dishes, bathe, laundry, animals, garden → yes / treat / boil / no, with a note), `steps[]`, `warnings[]`, `sms{en,fr}`, `voice{en,fr}[]`, `boil_helps`. `/api/sites/:id`, `/api/live/point` and the stream's `result` carry the same object as `guide` |
| POST | `/api/assistant` | The public assistant (web chat, voice agent; Telegram uses it in-process): `{ user, text? \| location:{lat,lon}? \| action?, lang?, channel?: "web"\|"voice" }` → `{ lang, messages:[{ text, buttons?:[[{label, action}]], location?, points? }] }`. Actions: `use`, `forecast`, `nearby`, `report`, `kind:<smell\|colour\|illness\|broken\|dry>`, `alerts`, `alerts_off`, `sites`, `site:<ID>`, `at:<lat>,<lon>`, `lang`, `help` |
| GET | `/api/assistant/features` | The public features (one list drives the Telegram menu, the web chat and the voice tools), the model in use and the bot's username |
| POST | `/api/telegram/:secret` | Telegram webhook (only when `TELEGRAM_WEBHOOK_URL` is set; checks `X-Telegram-Bot-Api-Secret-Token`) |
| GET | `/api/ops/state?since=SEQ` | Ops console state: simulated clock, scenario timeline, every site (risk, decision, latest reading, sparklines, advisory, pending, faults), approvals waiting, jobs, agent log entries after `since`, device-bus messages, hub inventory, KPIs |
| GET | `/api/ops/site/:id` | One site's pipeline: `sense` (indicators, probability, confidence, insights), `forecast` (p24/p72, excess cases, cost of illness), `decision` (type, plan with cost / cases averted / benefit-cost / approval), actions with verification, 12 h telemetry |
| POST | `/api/ops/control` | `{ action?: play\|pause\|step\|reset, speed?: 1\|5\|15\|60, scenario?: day\|storm\|doser\|cholera\|drought\|sensor\|calm, autonomy?: advisory\|supervised\|autonomous }` |
| POST | `/api/ops/run` | `{ site: ID \| "all" }` runs the agents now |
| POST | `/api/ops/approve` | `{ id, decision: approve\|reject, by? }` (written to the audit store) |
| GET | `/api/ops/report` | Summary of the replay: scenario, autonomy, KPIs, actions |
| ANY | `/api/ml/v1/...` | Pass-through to the intelligence API (503 if not configured) |

POST endpoints, `/api/live/point`, `/api/live/stream` and `/api/ivr` are limited to 30 requests per minute per IP. Pilot endpoints (`/api/sites`, `/api/summary`, `/api/alerts`) serve the latest live refresh (every 3 h) and return 503 only before the very first one has finished. Bodies are capped at 32 kB.

**Field reading example**

```bash
curl -X POST http://localhost:3000/api/field-readings \
  -H 'content-type: application/json' \
  -d '{"site_id":"DLA-WOU","readings":{"ph":7.1,"turbidity_ntu":12,"ecoli_cfu_100ml":4},"note":"after storm"}'
```

```json
{ "id": "…", "created_at": "…", "site_id": "DLA-WOU",
  "readings": { "ph": 7.1, "turbidity_ntu": 12, "ecoli_cfu_100ml": 4 },
  "assessment": { "level": "boil", "wqi": { "score": 45, "band": "fair", "limiting": "ecoli_cfu_100ml", "sub_indices": { … } } },
  "source": "field-kit" }
```

Accepted reading keys and ranges: `ph` (0–14), `turbidity_ntu` (0–4000), `conductivity_us_cm` (0–100000), `nitrate_mg_l` (0–1000), `ecoli_cfu_100ml` (0–100000), `free_chlorine_mg_l` (0–20), `dissolved_oxygen_mg_l` (0–25), `water_temp_c` (−5–60). Optional `lat`/`lon` are rounded to 4 decimals.

## Intelligence API (`http://localhost:8000`)

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/health` | none | Status, whether the model is loaded |
| GET | `/v1/summary` | none | Snapshot summary |
| GET | `/v1/sites?region=&level=` | none | Filtered site list |
| GET | `/v1/sites/{id}` | none | Full site record |
| GET | `/v1/alerts?lang=` | none | Alerts |
| POST | `/v1/wqi` | `Readings` | `{ score, band, sub_indices, limiting }` |
| POST | `/v1/score` | `ScoreRequest` | `{ score, level, drivers[], advice{en,fr}, confidence, disclaimer }` |
| POST | `/v1/predict/chemistry` | `SatelliteObservation[]` (1–500) | Predicted alkalinity, conductivity, phosphorus per row |
| POST | `/v1/anomaly` | `{ reading, site_id \| history[≥6] }` | `{ is_anomaly, anomaly_score, driver }` |
| POST | `/v1/allocation/simulate` | `{ flow_p50, doe, dcr, actors? }` (requires `dcr < doe`) | Crisis level, quotas, fines/rewards, ecological and economic outcome |
| GET | `/v1/model/card` | none | Model metadata and cross-validation metrics |

**Schemas**

- `Readings`: `ph, turbidity_ntu, conductivity_us_cm, alkalinity_mg_l, phosphorus_ug_l, nitrate_mg_l, ecoli_cfu_100ml, free_chlorine_mg_l, dissolved_oxygen_mg_l, water_temp_c`. All are optional.
- `SatelliteObservation`: `blue, green, red, nir08, swir16` (reflectance 0–1) and `ppt, pet, q, soil, tmax, tmin, ws` (TerraClimate monthly).
- `ScoreRequest`: `wqi, ecoli_cfu_100ml, rain_7d_mm, rain_norm_7d_mm, sanitation_coverage (0–1), outbreak_cases_14d, anomaly, days_since_test`. All are optional.

**Score example**

```bash
curl -X POST http://localhost:8000/v1/score -H 'content-type: application/json' \
  -d '{"wqi":72,"ecoli_cfu_100ml":3,"rain_7d_mm":90,"rain_norm_7d_mm":40,"sanitation_coverage":0.35,"outbreak_cases_14d":2}'
```
