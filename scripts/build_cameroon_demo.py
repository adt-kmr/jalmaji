"""Build the Cameroon pilot dataset served by the web app and the API.

For each of the 16 pilot water points this script:

1. simulates two years of daily climate (rain, PET, temperature, soil moisture, flow)   [synthetic]
2. builds monthly Landsat/TerraClimate-style inputs and runs the trained chemistry model  [real model]
3. simulates community field tests every 10 days                                         [synthetic]
4. computes a daily WQI series and trains a P10/P50/P90 30-day WQI forecaster           [real model]
5. fits a per-site IsolationForest and checks the latest field test                      [real model]
6. fuses everything into the JalMaji Safety Score with drivers + FR/EN advice           [real logic]
7. forecasts river flow for gauged rivers and runs the allocation game                   [real model]

    python scripts/build_cameroon_demo.py

Writes ``data/cameroon/demo.json`` and ``data/cameroon/sites.geojson``. Every generated record is
flagged ``synthetic`` — swap in partner data by replacing steps 1 and 3.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jalmaji import __version__
from jalmaji.allocation import DEFAULT_ACTORS, simulate
from jalmaji.cameroon import FLOW_THRESHOLDS, SITES, field_tests, monthly_model_inputs, outbreak_signal, simulate_daily
from jalmaji.config import CAMEROON_DIR, MODELS_DIR
from jalmaji.features import build_features
from jalmaji.models import SensorAnomalyDetector, StreamflowQuantileModel, WaterQualityModel, WQIForecaster
from jalmaji.risk import safety_score
from jalmaji.wqi import compute_wqi

EVENT_SITE = "EDE-SAN"
FIELD_PARAMS = ["ph", "turbidity_ntu", "conductivity_us_cm", "nitrate_mg_l", "ecoli_cfu_100ml", "dissolved_oxygen_mg_l"]


def daily_wqi(daily: pd.DataFrame, chem: pd.DataFrame, site, rng) -> pd.Series:
    """Daily WQI from monthly predicted chemistry + rain-driven turbidity and microbial risk."""
    chem_d = chem.reindex(daily.index, method="ffill").bfill()
    rain7 = daily["rain_mm"].rolling(7, min_periods=1).sum()
    shock = (rain7 / (daily["rain_mm"].mean() * 7 + 1)).clip(0, 4)
    vals = []
    for i, d in enumerate(daily.index):
        turb = 3 + 9 * shock.iloc[i] + rng.normal(0, 1.5)
        ecoli = 0 if rng.random() > 0.05 + 0.4 * (1 - site.sanitation_coverage) * shock.iloc[i] / 2 else 8
        r = compute_wqi({
            "turbidity_ntu": max(turb, 0.5), "ecoli_cfu_100ml": ecoli,
            "conductivity_us_cm": chem_d["conductivity_us_cm"].iloc[i], "alkalinity_mg_l": chem_d["alkalinity_mg_l"].iloc[i],
            "phosphorus_ug_l": chem_d["phosphorus_ug_l"].iloc[i], "ph": 7.2,
        })
        vals.append(r.score)
    return pd.Series(vals, index=daily.index).rolling(3, min_periods=1).mean().round(1)


