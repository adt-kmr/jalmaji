"""Shared paths and guideline thresholds.

Thresholds follow the WHO *Guidelines for drinking-water quality* (4th ed. + addenda) where a
health-based value exists, and common operational targets otherwise. They are deliberately kept
in one place so a utility or ministry can tune them to national standards (e.g. Cameroon's
ANOR norms) without touching model code.
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.getenv("JALMAJI_DATA_DIR", ROOT / "data"))
MODELS_DIR = Path(os.getenv("JALMAJI_MODELS_DIR", ROOT / "models"))
SOUTH_AFRICA_DIR = DATA_DIR / "south_africa"
CAMEROON_DIR = DATA_DIR / "cameroon"

# The three targets of the satellite + climate regression model.
TARGETS = ["Total Alkalinity", "Electrical Conductance", "Dissolved Reactive Phosphorus"]
TARGET_KEYS = {
    "Total Alkalinity": "alkalinity_mg_l",
    "Electrical Conductance": "conductivity_us_cm",
    "Dissolved Reactive Phosphorus": "phosphorus_ug_l",
}

# Guideline / operational limits used by the WQI and the safety score.
LIMITS = {
    "ph": (6.5, 8.5),               # acceptable range
    "turbidity_ntu": 5.0,           # WHO acceptability; <1 NTU ideal before chlorination
    "conductivity_us_cm": 1500.0,   # taste / salinity concern (approx. TDS 1000 mg/L)
    "alkalinity_mg_l": 500.0,       # operational upper bound
    "phosphorus_ug_l": 100.0,       # eutrophication risk for rivers
    "nitrate_mg_l": 50.0,           # WHO health-based value (as NO3-)
    "free_chlorine_mg_l": (0.2, 5.0),  # residual: >=0.2 at point of delivery, <=5 health-based
    "ecoli_cfu_100ml": 0.0,         # WHO: must not be detectable in any 100 mL sample
}

# WQI bands (0-100, higher is better).
WQI_BANDS = [(80, "excellent"), (60, "good"), (40, "fair"), (20, "poor"), (0, "very poor")]

# Safety levels shown to communities, most to least safe.
SAFETY_LEVELS = ["safe", "caution", "boil", "unsafe"]
