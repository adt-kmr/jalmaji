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

def _load_wroclaw(now_iso: str) -> dict:
    print("  Loading Wrocław real data …")

    # Latest sensor snapshot
    waterly = pd.read_parquet(DATA_PROCESSED / "waterly.parquet")
    last_row = waterly.iloc[-1]
    wqi_current = round(float(last_row["wqi"]), 1)

    # Forecast JSON
    with open(DATA_OUTPUTS / "wqi_forecast_30d.json") as f:
        forecast = json.load(f)
    wqi_7d  = round(float(forecast[6]["wqi_predicted"]), 1)   # day 7
    wqi_30d = round(float(forecast[-1]["wqi_predicted"]), 1)  # day 30
    wqi_lower_30d = round(float(forecast[-1]["wqi_lower"]), 1)
    wqi_upper_30d = round(float(forecast[-1]["wqi_upper"]), 1)

    # Anomaly count — last 30 days of sensor data
    anomalies = pd.read_parquet(DATA_OUTPUTS / "anomalies.parquet")
    last_ts  = anomalies["timestamp"].max()
    cutoff   = last_ts - pd.Timedelta(days=30)
    anomaly_count = int((anomalies[anomalies["timestamp"] >= cutoff]["is_anomaly"] == 1).sum())

    # Turbidity from MPWiK — value closest to Waterly end date
    mpwik = pd.read_parquet(DATA_PROCESSED / "mpwik_measurements.parquet")
    turb_df  = mpwik[mpwik["parameter"] == "turbidity"].copy()
    waterly_end = waterly["timestamp"].max()
    turb_df  = turb_df[turb_df["timestamp"] <= waterly_end].sort_values("timestamp")
    turbidity = round(float(turb_df["value"].iloc[-1]), 2) if len(turb_df) else None

    trend, trend_pct = _trend(wqi_current, wqi_30d)

    river_meta = next(r for r in RIVERS if r["city"] == "Odra (Wrocław)")

    return {
        "type": "Feature",
        "geometry": {
            "type": "Point",
            "coordinates": [river_meta["lon"], river_meta["lat"]],
        },
        "properties": {
            "water_body_id":      _water_body_id(river_meta["representative_city"], river_meta["river_name"]),
            "name":               f"{river_meta['river_name']} River - {river_meta['representative_city']}",
            "country":            river_meta["country"],
            "country_code":       river_meta["country_code"],
            "water_body_type":    "river",
            "city_key":           river_meta["city"],
            "wqi_current":        wqi_current,
            "wqi_predicted_7d":   wqi_7d,
            "wqi_predicted_30d":  wqi_30d,
            "wqi_lower_30d":      wqi_lower_30d,
            "wqi_upper_30d":      wqi_upper_30d,
            "risk_level":         _risk_label(wqi_current),
            "risk_color":         _risk_color(wqi_current),
            "trend":              trend,
            "trend_pct_change":   trend_pct,
            "anomaly_count_30d":  anomaly_count,
            "data_source":        "real",
            "last_updated":       now_iso,
            "metrics": {
                "temperature_c": round(float(last_row["water_temp_c"]), 1),
                "ph":            round(float(last_row["ph"]), 2),
                "oxygen_mg_l":   round(float(last_row["oxygen_mg_l"]), 2),
                "turbidity_ntu": turbidity,
            },
        },
    }


# ── All non-Wrocław rivers (from historical_monthly.parquet) ──────────────────

def _load_all_rivers(now_iso: str) -> list[dict]:
    """Build features for all 101 non-Wrocław rivers using historical WQI data."""
    print("  Loading historical WQI data for all rivers …")
    hist = pd.read_parquet(DATA_OUTPUTS / "historical_monthly.parquet")

    # Latest available month per river (keyed by `city` field)
    latest_wqi = (
        hist.sort_values("date")
        .groupby("city")["wqi"]
        .last()
        .to_dict()
    )

    # Latest water temperature per river (if parquet exists)
    if _TEMP_PARQUET.exists():
        print("  Loading river temperature data …")
        temp_latest = (
            pd.read_parquet(_TEMP_PARQUET)
            .sort_values("date")
            .groupby("city")["water_temp_c"]
            .last()
            .to_dict()
        )
    else:
        temp_latest = {}

    features = []
    for river in RIVERS:
        if river["city"] == "Odra (Wrocław)":
            continue   # Wrocław handled by _load_wroclaw

        wqi     = latest_wqi.get(river["city"], 200.0)
        wqi_30d = round(wqi + (200.0 - wqi) * 0.05, 1)
        wqi_7d  = round(wqi + (200.0 - wqi) * 0.01, 1)
        margin  = round(abs(wqi) * 0.20, 1)

        trend, trend_pct = _trend(wqi, wqi_30d)

        raw_temp = temp_latest.get(river["city"])
        temperature_c = round(float(raw_temp), 1) if raw_temp is not None else None

        features.append({
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [river["lon"], river["lat"]],
            },
            "properties": {
                "water_body_id":     _water_body_id(river["representative_city"], river["river_name"]),
                "name":              f"{river['river_name']} River - {river['representative_city']}",
                "country":           river["country"],
                "country_code":      river["country_code"],
                "water_body_type":   "river",
                "city_key":          river["city"],
                "wqi_current":       round(wqi, 1),
                "wqi_predicted_7d":  wqi_7d,
                "wqi_predicted_30d": wqi_30d,
                "wqi_lower_30d":     round(max(60.0, wqi_30d - margin), 1),
                "wqi_upper_30d":     round(min(340.0, wqi_30d + margin), 1),
                "risk_level":        _risk_label(wqi),
                "risk_color":        _risk_color(wqi),
                "trend":             trend,
                "trend_pct_change":  trend_pct,
                "anomaly_count_30d": None,
                "data_source":       "synthetic",
                "last_updated":      now_iso,
                "metrics": {
                    "temperature_c": temperature_c,
                    "ph":            None,
                    "oxygen_mg_l":   None,
                    "turbidity_ntu": None,
                },
            },
        })

    return features


