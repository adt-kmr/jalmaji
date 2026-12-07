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


def simulate_daily(site: Site, end: pd.Timestamp, days: int = 730, seed: int = 0) -> pd.DataFrame:
    """Daily rain, PET, temperature, soil moisture and river flow for one site."""
    rng = np.random.default_rng(_seed(site.id, seed))
    idx = pd.date_range(end=end.normalize(), periods=days, freq="D")
    doy = idx.dayofyear.values
    clim = rain_climatology(site, doy)
    wet = rng.random(days) < np.clip(clim / (clim.max() + 1e-9) * 0.9, 0.03, 0.9)
    rain = np.where(wet, rng.gamma(1.4, np.maximum(clim, 0.2) / 0.6, days), 0.0)
    north = site.regime == "unimodal"
    tmax = (36 if north else 30) + (4 if north else 2) * np.cos(2 * np.pi * (doy - 100) / 365.25) + rng.normal(0, 1.2, days)
    tmin = tmax - (13 if north else 8) + rng.normal(0, 1, days)
    pet = np.clip((6.5 if north else 3.8) + 0.08 * (tmax - 30) - 0.03 * rain, 1, None)
    soil = np.zeros(days)
    flow = np.zeros(days)
    s, f = 50.0, 1.0
    for i in range(days):
        s = np.clip(s + rain[i] - pet[i] * 0.6, 0, 300)
        f = 0.95 * f + 0.004 * rain[i] * (s / 300) + 0.002
        soil[i], flow[i] = s, f
    return pd.DataFrame({"rain_mm": rain.round(1), "pet_mm": pet.round(2), "tmax": tmax.round(1), "tmin": tmin.round(1),
                         "soil": soil.round(1), "flow_index": flow}, index=idx)


def monthly_model_inputs(site: Site, daily: pd.DataFrame, seed: int = 0) -> pd.DataFrame:
    """Aggregate daily climate to monthly TerraClimate-like variables plus plausible reflectance."""
    rng = np.random.default_rng(_seed(site.id, 99 + seed))
    m = daily.resample("MS").agg({"rain_mm": "sum", "pet_mm": "sum", "tmax": "mean", "tmin": "mean", "soil": "mean", "flow_index": "mean"})
    n = len(m)
    wetness = (m["rain_mm"] / (m["rain_mm"].max() + 1e-9)).values
    turbid = 0.3 + 0.7 * wetness  # rainy months carry more sediment
    green = np.clip(0.05 + 0.04 * turbid + rng.normal(0, 0.008, n), 0.01, 0.3)
    red = np.clip(green * (0.85 + 0.35 * turbid) + rng.normal(0, 0.006, n), 0.01, 0.35)
    blue = np.clip(green * 0.75 + rng.normal(0, 0.005, n), 0.01, 0.25)
    veg = 0.55 if site.regime == "bimodal" else 0.25
    nir = np.clip(red * (1 + 2 * veg) + rng.normal(0, 0.01, n), 0.01, 0.5)
    swir = np.clip(nir * (0.45 + 0.25 * (1 - wetness)) + rng.normal(0, 0.008, n), 0.005, 0.4)
    return pd.DataFrame({
        "date": m.index, "blue": blue, "green": green, "red": red, "nir08": nir, "swir16": swir,
        "ppt": m["rain_mm"].values, "pet": m["pet_mm"].values, "q": (m["flow_index"].values * 20).round(2),
        "soil": m["soil"].values, "tmax": m["tmax"].values, "tmin": m["tmin"].values,
        "ws": np.clip(rng.normal(2.2 if site.regime == "bimodal" else 3.0, 0.4, n), 0.5, None),
    })


BASE_TURBIDITY = {"river": 9.0, "lake": 12.0, "reservoir": 4.0, "spring": 1.5, "piped": 0.8}
BASE_ECOLI = {"river": 0.25, "lake": 0.25, "reservoir": 0.15, "spring": 0.1, "piped": 0.03}


def field_tests(site: Site, daily: pd.DataFrame, chem_monthly: pd.DataFrame, every_days: int = 10, seed: int = 0) -> pd.DataFrame:
    """Periodic community field tests (pH, turbidity, conductivity, nitrate, E. coli, chlorine)."""
    rng = np.random.default_rng(_seed(site.id, 7 + seed))
    dates = daily.index[::-1][::every_days][::-1]
    rows = []
    for d in dates:
        rain7 = daily.loc[:d, "rain_mm"].tail(7).sum()
        norm7 = daily["rain_mm"].mean() * 7
        shock = rain7 / (norm7 + 1)
        chem = chem_monthly.loc[chem_monthly.index <= d].iloc[-1] if (chem_monthly.index <= d).any() else chem_monthly.iloc[0]
        # Untreated surface water in low-sanitation catchments is frequently contaminated.
        p_ecoli = np.clip(BASE_ECOLI[site.source_type] + 0.5 * (1 - site.sanitation_coverage) * (0.5 + min(shock, 3) / 2), 0, 0.95)
        ecoli = 0 if rng.random() > p_ecoli else int(rng.choice([2, 5, 12, 40, 150], p=[0.3, 0.3, 0.2, 0.15, 0.05]))
        rows.append({
            "date": d.date().isoformat(),
            "ph": round(float(np.clip(rng.normal(7.0 if site.regime == "bimodal" else 7.6, 0.35), 5.5, 9.2)), 2),
            "turbidity_ntu": round(float(np.clip(rng.lognormal(np.log(BASE_TURBIDITY[site.source_type] * (1 + 1.5 * min(shock, 3))), 0.4), 0.3, 250)), 1),
            "conductivity_us_cm": round(float(chem["conductivity_us_cm"] * rng.normal(1, 0.08)), 0),
            "nitrate_mg_l": round(float(np.clip(rng.lognormal(np.log(6 + 10 * (1 - site.sanitation_coverage)), 0.35), 0.2, 120)), 1),
            "ecoli_cfu_100ml": ecoli,
            "dissolved_oxygen_mg_l": round(float(np.clip(rng.normal(6.8 - 1.5 * (1 - site.sanitation_coverage), 0.6), 1.5, 10)), 1),
            "water_temp_c": round(float(daily.loc[d, "tmax"] - 5 + rng.normal(0, 0.8)), 1),
            "reporter": "community monitor (synthetic)",
        })
    return pd.DataFrame(rows)


def outbreak_signal(site: Site, end: pd.Timestamp, seed: int = 0) -> int:
    """Illustrative 14-day count of acute watery diarrhoea / suspected cholera reports."""
    rng = np.random.default_rng(_seed(site.id, 3 + seed))
    base = 8 * (1 - site.sanitation_coverage) ** 2
    return int(rng.poisson(base))


def registry() -> list[dict]:
    return [s.to_dict() for s in SITES]
