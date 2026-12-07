"""Daily WQI forecasting with uncertainty bands (gradient-boosted quantile regression).

Direct multi-step strategy: one quantile model per horizon bucket, fed with lags, rolling means,
rainfall and seasonality. Rainfall is the key exogenous driver in Cameroon — the first heavy rains
wash latrines, markets and farmland into rivers, which is exactly when cholera risk rises.

Returned bands (P10 / P50 / P90) let the dashboard say "likely 52, could fall to 38" instead of
pretending to know a single number.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor

QUANTILES = (0.1, 0.5, 0.9)
LAGS = (1, 3, 7, 14)


def _frame(series: pd.DataFrame) -> pd.DataFrame:
    """series: index = daily DatetimeIndex, columns ``wqi`` and ``rain_mm``."""
    f = pd.DataFrame(index=series.index)
    for lag in LAGS:
        f[f"wqi_lag{lag}"] = series["wqi"].shift(lag)
    f["wqi_roll7"] = series["wqi"].shift(1).rolling(7, min_periods=3).mean()
    f["rain_7d"] = series["rain_mm"].rolling(7, min_periods=1).sum()
    f["rain_30d"] = series["rain_mm"].rolling(30, min_periods=1).sum()
    doy = series.index.dayofyear
    f["doy_sin"], f["doy_cos"] = np.sin(2 * np.pi * doy / 365.25), np.cos(2 * np.pi * doy / 365.25)
    return f


@dataclass
class WQIForecaster:
    horizon_days: int = 30
    models: dict = field(default_factory=dict)
    metrics: dict = field(default_factory=dict)

    def fit(self, series: pd.DataFrame, holdout_days: int = 60) -> WQIForecaster:
        X = _frame(series)
        for h_bucket in (1, 7, 14, 30):
            y = series["wqi"].shift(-h_bucket)
            ok = X.notna().all(axis=1) & y.notna()
            Xo, yo = X[ok], y[ok]
            split = max(len(Xo) - holdout_days, int(len(Xo) * 0.7))
            self.models[h_bucket] = {}
            for q in QUANTILES:
                m = GradientBoostingRegressor(loss="quantile", alpha=q, n_estimators=80, max_depth=3, learning_rate=0.05, random_state=42)
                m.fit(Xo.iloc[:split], yo.iloc[:split])
                self.models[h_bucket][q] = m
            pred = self.models[h_bucket][0.5].predict(Xo.iloc[split:])
            lo = self.models[h_bucket][0.1].predict(Xo.iloc[split:])
            hi = self.models[h_bucket][0.9].predict(Xo.iloc[split:])
            yt = yo.iloc[split:].values
            self.metrics[f"{h_bucket}d"] = {
                "mae": round(float(np.mean(np.abs(yt - pred))), 2),
                "coverage_p10_p90": round(float(np.mean((yt >= lo) & (yt <= hi))), 2),
            }
            # refit on everything for deployment
            for q in QUANTILES:
                self.models[h_bucket][q].fit(Xo, yo)
        return self

    def forecast(self, series: pd.DataFrame) -> pd.DataFrame:
        """Forecast the next ``horizon_days`` days after the last observation."""
        X = _frame(series).iloc[[-1]].ffill(axis=0)
        X = X.fillna(series["wqi"].iloc[-1])
        last = series.index[-1]
        buckets = sorted(self.models)
        rows = []
        for d in range(1, self.horizon_days + 1):
            # interpolate between the two nearest trained horizons
            lo_b = max([b for b in buckets if b <= d] or [buckets[0]])
            hi_b = min([b for b in buckets if b >= d] or [buckets[-1]])
            w = 0 if hi_b == lo_b else (d - lo_b) / (hi_b - lo_b)
            vals = {}
            for q in QUANTILES:
                a = self.models[lo_b][q].predict(X)[0]
                b = self.models[hi_b][q].predict(X)[0]
                vals[q] = float(np.clip((1 - w) * a + w * b, 0, 100))
            p10, p50, p90 = sorted(vals.values())
            rows.append({"date": (last + pd.Timedelta(days=d)).date().isoformat(), "p10": round(p10, 1), "p50": round(p50, 1), "p90": round(p90, 1)})
        return pd.DataFrame(rows)
