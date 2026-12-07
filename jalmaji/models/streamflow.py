"""Streamflow (river discharge) quantile forecasting.

Ported from the quantile-random-forest approach in ``research/02_streamflow_forecasting``: rather
than one number, predict the P10 / P50 / P90 of next week's discharge from rainfall, evaporation,
soil moisture and recent flow. Low-flow quantiles drive the drought crisis level used by
:mod:`jalmaji.allocation`; high-flow quantiles drive flood / overflow warnings (latrine flooding
is a major contamination route in Douala and the Far North).

Uses a quantile-loss gradient-boosting model (pure scikit-learn) so it runs everywhere; the
research notebooks show the quantile-forest variant if ``quantile-forest`` is installed.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor

FEATURES = ["rain_7d", "rain_30d", "pet_7d", "soil", "flow_lag7", "flow_lag14", "doy_sin", "doy_cos"]


def make_features(df: pd.DataFrame) -> pd.DataFrame:
    """df: daily index, columns ``rain_mm``, ``pet_mm``, ``soil``, ``flow_m3s``."""
    f = pd.DataFrame(index=df.index)
    f["rain_7d"] = df["rain_mm"].rolling(7, min_periods=1).sum()
    f["rain_30d"] = df["rain_mm"].rolling(30, min_periods=1).sum()
    f["pet_7d"] = df["pet_mm"].rolling(7, min_periods=1).sum()
    f["soil"] = df["soil"]
    f["flow_lag7"] = df["flow_m3s"].shift(7)
    f["flow_lag14"] = df["flow_m3s"].shift(14)
    doy = df.index.dayofyear
    f["doy_sin"], f["doy_cos"] = np.sin(2 * np.pi * doy / 365.25), np.cos(2 * np.pi * doy / 365.25)
    return f


@dataclass
class StreamflowQuantileModel:
    lead_days: int = 7
    quantiles: tuple = (0.1, 0.5, 0.9)
    models: dict = field(default_factory=dict)

    def fit(self, df: pd.DataFrame) -> StreamflowQuantileModel:
        X = make_features(df)
        y = np.log1p(df["flow_m3s"].shift(-self.lead_days))
        ok = X.notna().all(axis=1) & y.notna()
        for q in self.quantiles:
            m = GradientBoostingRegressor(loss="quantile", alpha=q, n_estimators=200, max_depth=3, learning_rate=0.05, random_state=42)
            self.models[q] = m.fit(X[ok], y[ok])
        return self

    def predict(self, df: pd.DataFrame) -> dict:
        X = make_features(df).iloc[[-1]].fillna(0)
        vals = sorted(float(np.expm1(self.models[q].predict(X)[0])) for q in self.quantiles)
        return {f"p{int(q * 100)}": round(v, 1) for q, v in zip(self.quantiles, vals)}


def crisis_level(flow_p50: float, doe: float, dcr: float) -> int:
    """Map forecast flow to the allocation game's crisis level.

    ``doe`` = alert threshold (débit objectif d'étiage), ``dcr`` = crisis threshold (débit de crise).
    Returns -1 normal, 0 alert, 1 crisis, 2 severe crisis.
    """
    if flow_p50 >= doe:
        return -1
    if flow_p50 >= (doe + dcr) / 2:
        return 0
    if flow_p50 >= dcr:
        return 1
    return 2
