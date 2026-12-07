"""Satellite + climate -> water chemistry regression.

Predicts Total Alkalinity, Electrical Conductance and Dissolved Reactive Phosphorus for any river
point from Landsat/Sentinel-2 reflectance and TerraClimate variables, so a district with *no lab*
still gets a first estimate of its river chemistry every time a satellite passes.

Design choices carried over from the research notebooks (``research/01_water_quality_prediction``):

* targets are modelled in ``log1p`` space (they are heavily right-skewed);
* validation uses **GroupKFold by location** so every fold scores rivers the model has never seen —
  the only honest estimate when the goal is to deploy in a new country;
* latitude / longitude are *not* features (the model must learn physics, not geography).

XGBoost is used when installed; otherwise scikit-learn's HistGradientBoosting (same family,
no extra dependency) is used so the package always works.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import mean_squared_error, r2_score
from sklearn.model_selection import GroupKFold

from ..config import TARGET_KEYS, TARGETS
from ..features import MODEL_FEATURES

DEFAULT_PARAMS = {
    "n_estimators": 700,
    "learning_rate": 0.03,
    "max_depth": 6,
    "min_child_weight": 5,
    "subsample": 0.8,
    "colsample_bytree": 0.75,
    "reg_alpha": 0.1,
    "reg_lambda": 1.5,
}


def _make_estimator(params: dict | None = None, backend: str = "auto"):
    p = {**DEFAULT_PARAMS, **(params or {})}
    if backend in ("auto", "xgboost"):
        try:
            from xgboost import XGBRegressor

            return XGBRegressor(tree_method="hist", random_state=42, n_jobs=-1, **p), "xgboost"
        except ImportError:
            if backend == "xgboost":
                raise
    from sklearn.ensemble import HistGradientBoostingRegressor

    est = HistGradientBoostingRegressor(
        max_iter=p["n_estimators"], learning_rate=p["learning_rate"], max_depth=p["max_depth"],
        min_samples_leaf=max(5, p["min_child_weight"] * 4), l2_regularization=p["reg_lambda"], random_state=42,
    )
    return est, "sklearn-hgb"


@dataclass
class WaterQualityModel:
    """Three gradient-boosted regressors (one per target) sharing one feature set."""

    features: list[str] = field(default_factory=lambda: list(MODEL_FEATURES))
    params: dict = field(default_factory=dict)
    backend: str = "auto"
    models: dict = field(default_factory=dict)
    medians: dict = field(default_factory=dict)
    metrics: dict = field(default_factory=dict)
    backend_used: str = ""

    # ------------------------------------------------------------------ training
    def _prep(self, df: pd.DataFrame) -> pd.DataFrame:
        X = df.reindex(columns=self.features).astype(float)
        return X.fillna(self.medians) if self.medians else X

    def cross_validate(self, df: pd.DataFrame, groups: pd.Series, n_splits: int = 5) -> dict:
        """Out-of-location CV. Returns per-target R² and RMSE (in original units)."""
        X = df.reindex(columns=self.features).astype(float)
        X = X.fillna(X.median(numeric_only=True))
        report = {}
        for target in TARGETS:
            y = np.log1p(df[target].clip(lower=0).astype(float))
            oof = np.zeros(len(df))
            for tr, te in GroupKFold(n_splits=n_splits).split(X, y, groups):
                est, _ = _make_estimator(self.params, self.backend)
                est.fit(X.iloc[tr], y.iloc[tr])
                oof[te] = est.predict(X.iloc[te])
            y_true, y_pred = np.expm1(y), np.expm1(oof)
            report[TARGET_KEYS[target]] = {
                "r2_log": round(float(r2_score(y, oof)), 4),
                "r2": round(float(r2_score(y_true, y_pred)), 4),
                "rmse": round(float(np.sqrt(mean_squared_error(y_true, y_pred))), 3),
            }
        self.metrics["cv_by_location"] = {"n_splits": n_splits, **report}
        return report

    def fit(self, df: pd.DataFrame) -> WaterQualityModel:
        X = df.reindex(columns=self.features).astype(float)
        self.medians = X.median(numeric_only=True).to_dict()
        X = X.fillna(self.medians)
        for target in TARGETS:
            est, self.backend_used = _make_estimator(self.params, self.backend)
            est.fit(X, np.log1p(df[target].clip(lower=0).astype(float)))
            self.models[target] = est
        self.metrics["n_train_rows"] = len(df)
        self.metrics["backend"] = self.backend_used
        return self

    # ---------------------------------------------------------------- inference
    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.models:
            raise RuntimeError("model is not trained; call fit() or load()")
        X = self._prep(df)
        out = pd.DataFrame(index=df.index)
        for target, est in self.models.items():
            out[TARGET_KEYS[target]] = np.clip(np.expm1(est.predict(X).astype(float)), 0, None)
        return out

    def feature_importance(self, top: int = 10) -> dict:
        res = {}
        for target, est in self.models.items():
            imp = getattr(est, "feature_importances_", None)
            if imp is None:
                continue
            order = np.argsort(imp)[::-1][:top]
            res[TARGET_KEYS[target]] = [(self.features[i], round(float(imp[i]), 4)) for i in order]
        return res

    # ------------------------------------------------------------- persistence
    def save(self, path: str | Path) -> Path:
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(self, path)
        path.with_suffix(".metrics.json").write_text(json.dumps(self.metrics, indent=2))
        return path

    @staticmethod
    def load(path: str | Path) -> WaterQualityModel:
        return joblib.load(path)
