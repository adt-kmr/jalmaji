"""River water temperature — historical (ERA5) + live (ECMWF IFS).

Strategy
--------
Direct river water temperature measurements are not freely available at
continental scale.  We use the Stefan-Preud'homme linear model, the
standard hydrology proxy when in-situ sensors are absent:

    T_water = clip(alpha * max(T_air, 0) + beta, 0.0, 30.0)

Coefficients are tuned by climate zone; water can't be below 0 °C
in rivers we monitor and rarely exceeds 30 °C in Europe.

Data sources
------------
Historical  : Open-Meteo archive API (ERA5 reanalysis, free, no key)
              Monthly mean air temperature at each river coordinate.
Live / NRT  : Open-Meteo current-weather endpoint (ECMWF IFS, ~1–6 h lag)
              Returns temperature at time of request.

Output files
------------
data/processed/europe/river_temperature.parquet
    city, date, air_temp_c, water_temp_c, zone, confidence, data_source

data/outputs/river_temperature_live.json
    { city_key: {air_temp_c, water_temp_c, as_of, zone, confidence,
                 data_source, lat, lon, country} }
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from src.config import DATA_OUTPUTS, DATA_PROCESSED
from src.european_data.rivers import RIVERS

EUROPE_DIR = DATA_PROCESSED / "europe"
EUROPE_DIR.mkdir(parents=True, exist_ok=True)

OUT_PARQUET  = EUROPE_DIR / "river_temperature.parquet"
OUT_LIVE     = DATA_OUTPUTS / "river_temperature_live.json"

HIST_START = "2024-01-01"
HIST_END   = "2026-04-25"
BATCH_SIZE = 5    # rivers per Open-Meteo request (archive API rate limits)

# ── Stefan-Preud'homme parameters by climate zone ─────────────────────────────
# Higher alpha → stronger coupling between air and water temperature.
# Higher beta  → warmer baseline (Mediterranean sun, lower flow velocity).
# confidence   → how reliable this zone's estimate typically is [0–1].

ZONE_PARAMS: dict[str, dict] = {
    "alpine":        {"alpha": 0.65, "beta": 2.0,  "confidence": 0.72},
    "nordic":        {"alpha": 0.70, "beta": 1.5,  "confidence": 0.74},
    "mediterranean": {"alpha": 0.80, "beta": 5.0,  "confidence": 0.73},
    "atlantic":      {"alpha": 0.75, "beta": 3.0,  "confidence": 0.76},
    "eastern":       {"alpha": 0.78, "beta": 3.0,  "confidence": 0.73},
    "continental":   {"alpha": 0.75, "beta": 3.5,  "confidence": 0.75},
}

# Rivers whose alpine snowmelt source dominates the Stefan response.
_ALPINE_RIVERS = {"Inn", "Salzach", "Isar", "Aare", "Limmat", "Piave", "Adige"}
_ALPINE_CITIES = {"Basel", "Bern", "Zurich", "Innsbruck", "Salzburg", "Graz", "Belluno", "Verona"}

_NORDIC_COUNTRIES  = {"Norway", "Finland", "Sweden"}
_ATLANTIC_RIVERS   = {"Loire", "Garonne", "Shannon", "Liffey", "Douro", "Severn", "Clyde", "Mersey"}
_MEDIT_COUNTRIES   = {"Greece", "Spain"}
_EASTERN_COUNTRIES = {"Ukraine", "Moldova"}


def _climate_zone(river: dict) -> str:
    rname   = river["river_name"]
    country = river["country"]
    city    = river["representative_city"]
    lat     = river["lat"]

    if rname in _ALPINE_RIVERS or city in _ALPINE_CITIES:
        return "alpine"
    if country in _NORDIC_COUNTRIES or (country == "Estonia" and lat > 58):
        return "nordic"
    if country in _MEDIT_COUNTRIES or (country == "Italy" and lat < 44):
        return "mediterranean"
    if country == "Portugal" or rname in _ATLANTIC_RIVERS or country in ("Ireland", "United Kingdom"):
        return "atlantic"
    if country in _EASTERN_COUNTRIES:
        return "eastern"
    return "continental"


def _air_to_water(air_temp_c: float, zone: str) -> float:
    p = ZONE_PARAMS[zone]
    raw = p["alpha"] * max(air_temp_c, 0.0) + p["beta"]
    return round(float(max(0.0, min(30.0, raw))), 2)


# ── Historical temperature (monthly, ERA5 via Open-Meteo archive) ─────────────

def _fetch_hist_batch(batch: list[dict]) -> list[pd.DataFrame]:
    params = {
        "latitude":   ",".join(str(r["lat"]) for r in batch),
        "longitude":  ",".join(str(r["lon"]) for r in batch),
        "start_date": HIST_START,
        "end_date":   HIST_END,
        "daily":      "temperature_2m_mean",
        "timezone":   "UTC",
    }
    resp = requests.get(
        "https://archive-api.open-meteo.com/v1/archive",
        params=params, timeout=90,
    )
    resp.raise_for_status()
    results = resp.json()
    if isinstance(results, dict):
        results = [results]

    frames = []
    for river, data in zip(batch, results):
        daily = data.get("daily", {})
        if not daily.get("time"):
            continue
        df = pd.DataFrame({
            "date":         pd.to_datetime(daily["time"]),
            "air_temp_c":   daily["temperature_2m_mean"],
        })
        df["city"]    = river["city"]
        df["country"] = river["country"]
        df["lat"]     = float(river["lat"])
        df["lon"]     = float(river["lon"])
        df["zone"]    = _climate_zone(river)
        frames.append(df)
    return frames


