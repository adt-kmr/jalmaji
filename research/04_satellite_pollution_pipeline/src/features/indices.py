"""Water-quality index features for JalMaji research.

Functions operate on DataFrames that already contain the relevant sensor
columns (typically from waterly.parquet or waterly_features.parquet).
Each function returns a new DataFrame with additional columns appended.

Column presence is checked before computing; functions skip gracefully
when required columns are absent.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


# ── constants ─────────────────────────────────────────────────────────────────

PH_LOW  = 6.5    # below → acidic stress
PH_HIGH = 8.5    # above → alkaline stress
DO_CRITICAL = 5.0  # mg/L — aquatic life stress threshold
DO_SHARP_DROP = 2.0  # mg/L change within the lookback window


# ── index functions ───────────────────────────────────────────────────────────

def oxygen_saturation_anomaly(
    df: pd.DataFrame,
    oxygen_col: str = "oxygen_mg_l",
    time_col: str = "timestamp",
    lookback: str = "1h",
    drop_threshold: float = DO_SHARP_DROP,
) -> pd.DataFrame:
    """Flag rows where dissolved oxygen drops sharply within *lookback*.

    Added columns:
    - ``do_drop_1h``  : O2 change over the lookback window (negative = drop)
    - ``do_anomaly``  : 1 when drop ≥ threshold, else 0
    - ``do_below_critical``: 1 when absolute O2 < DO_CRITICAL (5 mg/L)
    """
    if oxygen_col not in df.columns:
        return df

    df = df.copy().sort_values(time_col).reset_index(drop=True)
    indexed = df.set_index(time_col)[oxygen_col]

    # Minimum O2 in the lookback window ending at each timestamp
    rolling_min = indexed.rolling(lookback, min_periods=1).min()
    # Change = current value − minimum in window  (negative = current < past → rising)
    # We want: how much did O2 fall from max-in-window to current value
    rolling_max = indexed.rolling(lookback, min_periods=1).max()
    drop = indexed - rolling_max           # ≤ 0 when current is below the window peak

    df["do_drop_1h"]        = drop.values
    df["do_anomaly"]        = (drop <= -drop_threshold).astype("int8").values
    df["do_below_critical"] = (indexed < DO_CRITICAL).astype("int8").values

    return df


def ph_stress_indicator(
    df: pd.DataFrame,
    ph_col: str = "ph",
    time_col: str = "timestamp",
) -> pd.DataFrame:
    """Flag pH outside the healthy aquatic range (6.5 – 8.5).

    Added columns:
    - ``ph_stress``    : 1 when pH < 6.5 or pH > 8.5, else 0
    - ``ph_deviation`` : signed distance from the nearest healthy boundary
                         (negative = acidic, positive = alkaline; 0 = healthy)
    - ``ph_severity``  : 0 = healthy, 1 = mild (within 0.5 of boundary), 2 = severe
    """
    if ph_col not in df.columns:
        return df

    df = df.copy()
    ph = df[ph_col]

    low_stress  = ph < PH_LOW
    high_stress = ph > PH_HIGH
    stress      = low_stress | high_stress

    deviation = pd.Series(np.where(
        low_stress,  ph - PH_LOW,
        np.where(high_stress, ph - PH_HIGH, 0.0)
    ), index=df.index)

    severity = pd.Series(0, index=df.index, dtype="int8")
    severity[stress & (deviation.abs() <= 0.5)] = 1
    severity[stress & (deviation.abs() >  0.5)] = 2

    df["ph_stress"]    = stress.astype("int8")
    df["ph_deviation"] = deviation.round(3)
    df["ph_severity"]  = severity

    return df


def temperature_oxygen_correlation(
    df: pd.DataFrame,
    temp_col: str = "water_temp_c",
    oxygen_col: str = "oxygen_mg_l",
    time_col: str = "timestamp",
    window: str = "24h",
) -> pd.DataFrame:
    """Derived features capturing the temperature–oxygen relationship.

    At cold temperatures, water holds more dissolved oxygen (inverse
    relationship). Divergence from the expected inverse trend can signal
    pollution or biological oxygen demand.

    Added columns:
    - ``temp_do_ratio``   : water_temp_c / oxygen_mg_l  (dimensionless)
    - ``temp_do_corr_24h``: rolling 24-h Pearson correlation
    - ``do_temp_anomaly`` : 1 when current DO is > 1.5 σ below the
                            temperature-predicted expectation (simple linear)
    """
    if temp_col not in df.columns or oxygen_col not in df.columns:
        return df

    df = df.copy().sort_values(time_col).reset_index(drop=True)
    indexed = df.set_index(time_col)[[temp_col, oxygen_col]]

    ratio = indexed[temp_col] / indexed[oxygen_col].replace(0, np.nan)
    df["temp_do_ratio"] = ratio.values

    # Rolling correlation
    roll_corr = (
        indexed[temp_col]
        .rolling(window, min_periods=10)
        .corr(indexed[oxygen_col])
    )
    df["temp_do_corr_24h"] = roll_corr.values

    # Simple expected DO from temperature (linear proxy):
    # DO ≈ 14.6 − 0.41 × T  (empirical approximation for freshwater at 1 atm)
    expected_do = 14.6 - 0.41 * df[temp_col]
    residual    = df[oxygen_col] - expected_do
    roll_std    = (
        pd.Series(residual.values, index=df[time_col])
        .rolling(window, min_periods=5)
        .std()
    )
    df["do_temp_anomaly"] = (
        (residual < -1.5 * roll_std.values).astype("int8")
    )

    return df


