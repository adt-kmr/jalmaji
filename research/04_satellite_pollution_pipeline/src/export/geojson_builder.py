"""Build GeoJSON FeatureCollection for JalMaji research frontend (MapLibre).

Inputs
------
data/processed/waterly.parquet              – real-time Wrocław sensor data
data/outputs/wqi_forecast_30d.json         – 30-day WQI forecast (Prophet/XGBoost)
data/outputs/anomalies.parquet             – IsolationForest anomaly labels
data/outputs/historical_monthly.parquet    – synthetic monthly WQI for all 105 rivers
data/processed/mpwik_measurements.parquet  – MPWiK continuous measurements (turbidity)
src/european_data/rivers.py               – river metadata (lat, lon, river_name, basin)

Outputs
-------
data/outputs/pipeline_europe.geojson    – full FeatureCollection (105 rivers)
data/outputs/pipeline_wroclaw.geojson  – Wrocław/Odra-only (single feature)
data/outputs/pipeline_summary.json      – quick stats

WQI thresholds (tuned to actual Waterly WQI range: 25–358)
-----------------------------------------------------------
  clean    : WQI >= 200
  moderate : 150 <= WQI < 200
  high     : 100 <= WQI < 150
  critical : WQI < 100

The existing config.py thresholds (80/60/40) were designed for a
normalised 0-100 scale and are not used here.

Synthetic WQI formula (European cities, ERA5 monthly data)
-----------------------------------------------------------
European cities lack real sensor data; WQI is derived from three
climate proxies that are physically linked to river water quality:

  1. Temperature score  (-10 to +50 pts)
     Optimal river-health temperature: ~12 °C.
     Penalty increases linearly away from optimum (3 pts/°C), capped at 60 pts.
     Very cold or very warm water reduces oxygen solubility and stresses biota.

  2. Precipitation score  (-50 to +30 pts)
     Low monthly rain (< 10 mm) → +30 (minimal runoff, low pollutant load).
     Each additional mm above 10 mm subtracts 0.6 pts (heavy rain → more runoff).
     Capped at -50 to avoid extreme outliers in Atlantic cities.

  3. Soil moisture score  (-50 to +20 pts)
     Dry soils (< 0.1 m³/m³) → +20 (low saturation → less runoff).
     Each 0.1 m³/m³ above 0.1 subtracts 18 pts (saturated soils flush pollutants).
     Capped at -50.

  synthetic_wqi = 200 + temp_score + precip_score + soil_score
  Clipped to [50, 350] to remain within the Waterly reference range.

The formula is intentionally simple (three additive components, no
interaction terms) and transparently documented so that frontend
consumers know these are synthetic estimates, not measured values.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from src.config import DATA_OUTPUTS, DATA_PROCESSED
from src.european_data.rivers import RIVERS

_TEMP_PARQUET = DATA_PROCESSED / "europe" / "river_temperature.parquet"

# ── Paths ─────────────────────────────────────────────────────────────────────

OUT_EUROPE   = DATA_OUTPUTS / "pipeline_europe.geojson"
OUT_WROCLAW  = DATA_OUTPUTS / "pipeline_wroclaw.geojson"
OUT_SUMMARY  = DATA_OUTPUTS / "pipeline_summary.json"

DATA_OUTPUTS.mkdir(parents=True, exist_ok=True)

# ── Constants ─────────────────────────────────────────────────────────────────

RISK_THRESHOLDS = [
    (200.0, "clean",    "#10B981"),
    (150.0, "moderate", "#F59E0B"),
    (100.0, "high",     "#EF4444"),
    (0.0,   "critical", "#7C2D12"),
]

TREND_THRESHOLD_PCT = 5.0   # ±5% → stable


# ── Risk helpers ──────────────────────────────────────────────────────────────

def _risk_label(wqi: float) -> str:
    for threshold, label, _ in RISK_THRESHOLDS:
        if wqi >= threshold:
            return label
    return "critical"


def _risk_color(wqi: float) -> str:
    for threshold, _, color in RISK_THRESHOLDS:
        if wqi >= threshold:
            return color
    return "#7C2D12"


def _trend(current: float, predicted_30d: float) -> tuple[str, float]:
    if current == 0:
        return "stable", 0.0
    pct = (predicted_30d - current) / current * 100
    if pct > TREND_THRESHOLD_PCT:
        trend = "improving"
    elif pct < -TREND_THRESHOLD_PCT:
        trend = "worsening"
    else:
        trend = "stable"
    return trend, round(pct, 1)


# ── Wrocław feature (real data) ───────────────────────────────────────────────

