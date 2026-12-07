"""Remote-sensing and climate features.

Spectral indices are computed from surface-reflectance bands (Landsat Collection 2 Level-2 names:
``blue, green, red, nir08, swir16, swir22``; Sentinel-2 bands map 1:1 via :data:`SENTINEL2_TO_LANDSAT`).
Climate interactions use TerraClimate variable names (``ppt, pet, q, soil, tmax, tmin, ws``).

Each index has a physical reading, which is what keeps the downstream model explainable:

========================  ================================  =========================================
Index                     Formula                           What it tells us
========================  ================================  =========================================
NDMI                      (NIR - SWIR1) / (NIR + SWIR1)     moisture in riparian vegetation
MNDWI                     (G - SWIR1) / (G + SWIR1)         open-water extent at the sampling point
NDTI                      (R - G) / (R + G)                 turbidity / suspended particles
NDSSI                     (B - NIR) / (B + NIR)             thin suspended sediment
Chlorophyll_Proxy         NIR / G                           algal productivity (nutrient loading)
Red_Blue_Ratio            R / B                             dissolved minerals / alkalinity
NDVI                      (NIR - R) / (NIR + R)             vegetation buffer around the river
Water_Balance             (PPT + 1) / (PET + 1)             dilution potential (aridity)
Water_Deficit             PPT - PET                         monthly surplus / deficit (mm)
Temp_Range                Tmax - Tmin                       continentality / aridity proxy
Runoff_Ratio              (Q + 0.1) / (PPT + 1)             share of rain that becomes runoff
Soil_Wash                 soil * PPT                        sediment-transport potential
Rain_vs_Vegetation        PPT * (1 - NDVI)                  rain on bare ground ("sponge" effect)
========================  ================================  =========================================
"""

from __future__ import annotations

import numpy as np
import pandas as pd

EPS = 1e-10

SENTINEL2_TO_LANDSAT = {"B02": "blue", "B03": "green", "B04": "red", "B08": "nir08", "B11": "swir16", "B12": "swir22"}

BASE_BANDS = ["blue", "nir08", "swir16"]
CLIMATE_VARS = ["pet", "ppt", "q", "soil", "tmax", "tmin", "ws"]
INDEX_COLUMNS = [
    "NDMI", "MNDWI", "NDTI", "NDSSI", "Chlorophyll_Proxy", "Red_Blue_Ratio", "NDVI",
    "Water_Balance", "Water_Deficit", "Temp_Range", "Runoff_Ratio", "Soil_Wash", "Rain_vs_Vegetation",
]
#: The feature set the water-quality model is trained on (highly-correlated bands already removed).
MODEL_FEATURES = BASE_BANDS + CLIMATE_VARS + INDEX_COLUMNS


def _nd(a: pd.Series, b: pd.Series) -> pd.Series:
    return (a - b) / (a + b + EPS)


def add_spectral_indices(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of *df* with the seven spectral indices added (missing bands -> NaN)."""
    out = df.rename(columns=SENTINEL2_TO_LANDSAT).copy()
    for band in ["blue", "green", "red", "nir08", "swir16"]:
        if band not in out:
            out[band] = np.nan
    b, g, r, nir, swir = (out[c].astype(float) for c in ["blue", "green", "red", "nir08", "swir16"])
    out["NDMI"] = _nd(nir, swir)
    out["MNDWI"] = _nd(g, swir)
    out["NDTI"] = _nd(r, g)
    out["NDSSI"] = _nd(b, nir)
    out["Chlorophyll_Proxy"] = nir / (g + EPS)
    out["Red_Blue_Ratio"] = r / (b + EPS)
    out["NDVI"] = _nd(nir, r)
    return out


def add_climate_indices(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of *df* with the six climate / catchment interaction features added."""
    out = df.copy()
    for col in CLIMATE_VARS:
        if col not in out:
            out[col] = np.nan
    out["Water_Balance"] = (out["ppt"] + 1) / (out["pet"] + 1)
    out["Water_Deficit"] = out["ppt"] - out["pet"]
    out["Temp_Range"] = out["tmax"] - out["tmin"]
    out["Runoff_Ratio"] = (out["q"] + 0.1) / (out["ppt"] + 1)
    out["Soil_Wash"] = out["soil"] * out["ppt"]
    ndvi = out.get("NDVI", np.nan)
    out["Rain_vs_Vegetation"] = out["ppt"] * (1 - ndvi)
    return out


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    """Raw bands + climate -> the full :data:`MODEL_FEATURES` frame (other columns are kept)."""
    return add_climate_indices(add_spectral_indices(df))


def seasonal_encoding(dates: pd.Series) -> pd.DataFrame:
    """Cyclic month encoding so December and January are neighbours."""
    month = pd.to_datetime(dates, errors="coerce").dt.month
    return pd.DataFrame({"month_sin": np.sin(2 * np.pi * month / 12), "month_cos": np.cos(2 * np.pi * month / 12)})
