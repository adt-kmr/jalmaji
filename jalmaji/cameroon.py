"""Cameroon pilot: site registry and a reproducible *synthetic* demo-data generator.

Coordinates, cities, regions and river names are real. Population served, sanitation coverage
and every time series produced here are **illustrative** — generated from simple climate
profiles so the platform can be demonstrated end-to-end before partner data (CAMWATER, MINEE,
MINSANTE / DHIS2, community monitors) is connected. Every record carries ``"synthetic": true``.

Climate profiles follow Cameroon's two broad regimes:

* **South / coast** (equatorial, bimodal rains Mar-Jun and Aug-Nov; Douala ~ 3,500-4,000 mm/yr);
* **North / Sahel** (unimodal rains Jun-Sep; Maroua / Kousséri ~ 600-800 mm/yr, high evaporation).
"""

from __future__ import annotations

import zlib
from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd


def _seed(site_id: str, salt: int = 0) -> int:
    """Stable per-site seed (Python's hash() is randomised per process)."""
    return (zlib.crc32(site_id.encode()) + salt) % 2**32


@dataclass
class Site:
    id: str
    name: str
    city: str
    region: str
    basin: str
    lat: float
    lon: float
    source_type: str            # river | reservoir | lake | spring | piped
    population_served: int      # illustrative
    sanitation_coverage: float  # illustrative share with at least basic sanitation
    annual_rain_mm: float
    regime: str                 # "bimodal" | "unimodal"

    def to_dict(self) -> dict:
        return asdict(self)


SITES: list[Site] = [
    Site("DLA-WOU", "Wouri estuary – Bonabéri", "Douala", "Littoral", "Wouri", 4.07, 9.68, "river", 420_000, 0.42, 3800, "bimodal"),
    Site("DLA-MBO", "Mboppi stream – New Bell", "Douala", "Littoral", "Wouri", 4.04, 9.71, "spring", 180_000, 0.35, 3800, "bimodal"),
    Site("EDE-SAN", "Sanaga River – Edéa", "Edéa", "Littoral", "Sanaga", 3.80, 10.13, "river", 95_000, 0.48, 2700, "bimodal"),
    Site("YAO-MEF", "Mefou River – Nkolbisson", "Yaoundé", "Centre", "Nyong", 3.87, 11.45, "river", 310_000, 0.55, 1650, "bimodal"),
    Site("MBA-NYO", "Nyong River – Mbalmayo", "Mbalmayo", "Centre", "Nyong", 3.52, 11.50, "river", 60_000, 0.47, 1700, "bimodal"),
    Site("KRI-LOB", "Lobé River – Kribi", "Kribi", "South", "Lobé", 2.95, 9.91, "river", 70_000, 0.52, 2900, "bimodal"),
    Site("LIM-CHP", "Coastal springs – Limbe", "Limbe", "South-West", "Coastal", 4.02, 9.20, "spring", 85_000, 0.58, 4000, "bimodal"),
    Site("BAM-MEZ", "Mezam River – Bamenda", "Bamenda", "North-West", "Cross", 5.96, 10.15, "river", 150_000, 0.50, 2300, "bimodal"),
    Site("BAF-NOU", "Noun valley – Bafoussam", "Bafoussam", "West", "Sanaga", 5.48, 10.42, "reservoir", 120_000, 0.57, 1800, "bimodal"),
    Site("BER-LOM", "Lom River – Bertoua", "Bertoua", "East", "Sanaga", 4.58, 13.68, "river", 80_000, 0.38, 1550, "bimodal"),
    Site("NGA-VIN", "Vina River – Ngaoundéré", "Ngaoundéré", "Adamawa", "Benue", 7.32, 13.58, "river", 110_000, 0.40, 1500, "unimodal"),
    Site("GAR-BEN", "Benue River – Garoua", "Garoua", "North", "Benue", 9.30, 13.40, "river", 200_000, 0.33, 1000, "unimodal"),
    Site("LAG-RES", "Lagdo reservoir", "Lagdo", "North", "Benue", 9.06, 13.73, "reservoir", 45_000, 0.28, 1100, "unimodal"),
    Site("MAR-TSA", "Mayo Tsanaga – Maroua", "Maroua", "Far North", "Lake Chad", 10.59, 14.32, "river", 190_000, 0.26, 800, "unimodal"),
    Site("KOU-LOG", "Logone River – Kousséri", "Kousséri", "Far North", "Lake Chad", 12.08, 15.03, "river", 110_000, 0.22, 600, "unimodal"),
    Site("BLA-LCH", "Lake Chad shore – Blangoua", "Blangoua", "Far North", "Lake Chad", 12.77, 14.56, "lake", 35_000, 0.18, 450, "unimodal"),
]
SITE_INDEX = {s.id: s for s in SITES}

# Illustrative sustained low-flow thresholds (m³/s) for the allocation game, per gauged river.
FLOW_THRESHOLDS = {
    "EDE-SAN": {"doe": 900.0, "dcr": 500.0, "mean_flow": 2000.0},
    "GAR-BEN": {"doe": 120.0, "dcr": 60.0, "mean_flow": 350.0},
    "KOU-LOG": {"doe": 60.0, "dcr": 30.0, "mean_flow": 220.0},
    "MBA-NYO": {"doe": 70.0, "dcr": 35.0, "mean_flow": 180.0},
}


def rain_climatology(site: Site, doy: np.ndarray) -> np.ndarray:
    """Expected daily rain (mm) for each day-of-year."""
    if site.regime == "bimodal":
        # peaks ~ day 120 (May) and ~ day 270 (Sept/Oct), dry Dec-Feb
        shape = 0.15 + np.exp(-((doy - 125) / 40) ** 2) + 1.25 * np.exp(-((doy - 265) / 45) ** 2)
    else:
        # single wet season peaking in August
        shape = 0.01 + 1.6 * np.exp(-((doy - 222) / 35) ** 2)
    shape = shape / shape.mean()
    return site.annual_rain_mm / 365.25 * shape


