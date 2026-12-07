"""Lazy-loaded shared state: the trained model and the Cameroon pilot dataset."""

from __future__ import annotations

import json
from functools import cached_property

from jalmaji.config import CAMEROON_DIR, MODELS_DIR
from jalmaji.models import WaterQualityModel


class State:
    @cached_property
    def model(self) -> WaterQualityModel | None:
        path = MODELS_DIR / "water_quality.joblib"
        return WaterQualityModel.load(path) if path.exists() else None

    @cached_property
    def model_metrics(self) -> dict:
        path = MODELS_DIR / "water_quality.metrics.json"
        return json.loads(path.read_text()) if path.exists() else {}

    @cached_property
    def demo(self) -> dict:
        path = CAMEROON_DIR / "demo.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    def site(self, site_id: str) -> dict | None:
        return next((s for s in self.demo.get("sites", []) if s["id"].lower() == site_id.lower()), None)


state = State()
