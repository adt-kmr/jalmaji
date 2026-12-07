# 04 · Satellite + utility pollution pipeline

A data-science prototype that combines a water utility's laboratory results, open satellite and weather products, and river networks to (1) detect anomalous water-quality readings and (2) forecast them. It was first built and tested on European open data (utility lab reports, Copernicus climate, ECMWF open forecasts, EUMETSAT H-SAF soil moisture, river temperature). The same design is used for JalMaji's per-site anomaly alerts in Cameroon.

## Layout

| Path | Purpose |
|---|---|
| `src/ingestion/` | Parsers for utility lab reports (XLSX/RPT), public authority data and IoT sensor feeds |
| `src/european_data/` | Connectors: Copernicus climate, ECMWF open data, EUMETSAT H-SAF, river temperature, rivers and cities |
| `src/features/` | Spectral indices, time-series features, per-utility feature builders |
| `src/models/anomaly.py` | IsolationForest anomaly detection per site, which became `jalmaji/models/anomaly.py` |
| `src/models/forecaster.py` | Time-series forecasting, which became the quantile `jalmaji/models/forecaster.py` |
| `src/export/` | GeoJSON and historical exports for a map front-end |
| `notebooks/` | Exploration notebook (built by `build_notebook.py`) and station-to-river snapping |
| `backend_reference/` | Reference FastAPI routes (analysis, search, auth) from the original web back-end, kept for design reference only |

## Running

```bash
pip install -r requirements.txt
```

Raw data is not bundled. `src/config.py` expects `data/raw`, `data/processed` and `data/outputs` folders, which it creates on first run. Some connectors need free accounts (Copernicus CDS, EUMETSAT).

## Adapting to Africa

Swap the European connectors for:

- **Rainfall:** CHIRPS or TAMSAT
- **Imagery:** Sentinel-2 / Landsat via Planetary Computer
- **Hydrology:** GloFAS
- **Lab data:** the national utility's laboratory results, e.g. CAMWATER in Cameroon

The models are source-agnostic.
