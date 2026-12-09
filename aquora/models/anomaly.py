"""Unsupervised anomaly detection for sensor or field-test streams (IsolationForest).

A sudden drop in dissolved oxygen, a jump in conductivity after an upstream discharge, or a
field reading that does not fit a site's history are flagged *before* they show up as illness.
The detector is fitted per site on its own history, so "normal" means normal *for that river*.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler

DEFAULT_FEATURES = ["ph", "turbidity_ntu", "conductivity_us_cm", "dissolved_oxygen_mg_l", "water_temp_c", "nitrate_mg_l"]


@dataclass
class SensorAnomalyDetector:
    contamination: float = 0.05
    features: list[str] = field(default_factory=lambda: list(DEFAULT_FEATURES))
    _model: IsolationForest | None = None
    _scaler: StandardScaler | None = None
    _used: list[str] = field(default_factory=list)
    _medians: dict = field(default_factory=dict)

    def fit(self, history: pd.DataFrame) -> SensorAnomalyDetector:
        self._used = [c for c in self.features if c in history.columns and history[c].notna().sum() > 0]
        if not self._used:
            raise ValueError("none of the anomaly features are present in the history")
        X = history[self._used].astype(float)
        self._medians = X.median().to_dict()
        X = X.fillna(self._medians)
        self._scaler = StandardScaler().fit(X)
        self._model = IsolationForest(n_estimators=200, contamination=self.contamination, random_state=42)
        self._model.fit(self._scaler.transform(X))
        return self

    def score(self, rows: pd.DataFrame) -> pd.DataFrame:
        """Return ``is_anomaly`` (0/1) and ``anomaly_score`` (lower = more unusual) per row."""
        if self._model is None:
            raise RuntimeError("detector is not fitted")
        X = rows.reindex(columns=self._used).astype(float).fillna(self._medians)
        Xs = self._scaler.transform(X)
        pred = self._model.predict(Xs)
        z = np.abs(Xs)
        top = [self._used[i] for i in z.argmax(axis=1)]  # the feature furthest from normal
        return pd.DataFrame(
            {"is_anomaly": (pred == -1).astype(int), "anomaly_score": self._model.score_samples(Xs).round(4), "driver": top},
            index=rows.index,
        )
