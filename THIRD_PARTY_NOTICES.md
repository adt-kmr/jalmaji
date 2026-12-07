# Third-party notices

JalMaji is licensed under the [Apache License 2.0](LICENSE). It builds on the following third-party work.

## Code and notebooks

| Component | Location | Licence | Notes |
|---|---|---|---|
| EY AI & Data Challenge starter kit (Snowflake notebooks, `utils`, `setup`) | `research/01_water_quality_prediction/` | Apache-2.0 ([LICENSE](research/01_water_quality_prediction/LICENSE)) + [LEGAL.md](research/01_water_quality_prediction/LEGAL.md) | Original notices kept. Workspace names and paths adapted. |

## Data

| Dataset | Licence / terms |
|---|---|
| EY AI & Data Challenge water-quality dataset (South Africa) | Challenge participation terms. Redistribution may be restricted, so check before publishing the `data/south_africa/` folder publicly. |
| USGS Landsat Collection 2 | Public domain (U.S. Government work) |
| ESA Copernicus Sentinel-2 | Free and open (Copernicus data policy); attribution "Contains modified Copernicus Sentinel data" |
| TerraClimate (Abatzoglou et al., 2018) | CC0 |
| Microsoft Planetary Computer | Access platform; each dataset keeps its own licence |
| Open-Meteo (ERA5, GFS ensemble, GloFAS, geocoding/GeoNames), fetched live | CC BY 4.0, "Weather data by Open-Meteo.com" |
| World Bank World Development Indicators (WHO/UNICEF JMP) | CC BY 4.0 |
| WHO Global Health Observatory and Disease Outbreak News | WHO terms of use (CC BY-NC-SA 3.0 IGO) |
| GDACS (European Commission JRC, UN OCHA) | GDACS terms; attribution |
| OpenStreetMap (Overpass API) | ODbL 1.0, "© OpenStreetMap contributors" |
| Natural Earth (via `world-atlas`) | Public domain |

## Runtime dependencies

Python: NumPy, pandas, scikit-learn (BSD-3); XGBoost, FastAPI, Uvicorn, Pydantic (Apache-2.0 / MIT / BSD).
JavaScript: Express (MIT); three.js (MIT); anime.js (MIT); topojson-client and world-atlas (ISC); i18n-iso-countries (MIT); Fraunces and DM Sans fonts via Fontsource (SIL OFL 1.1).
Icons in the web app are hand-written SVG paths in the style of [Lucide](https://lucide.dev) (ISC).
