"""Lazy-loaded shared state: the trained model and the Cameroon pilot dataset."""

from __future__ import annotations

import hashlib
import json
import logging
import os
from functools import cached_property

from aquora.config import CAMEROON_DIR, MODELS_DIR
from aquora.models import WaterQualityModel

log = logging.getLogger("aquora.api")
PRODUCTION = os.getenv("AQUORA_ENV", "development") == "production"


def _on(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in ("1", "true", "yes")


class State:
    # The pilot file holds simulated readings: useful for a demo, never served as data in production.
    demo_enabled = _on("DEMO_DATA", not PRODUCTION)
    model_error: str | None = None

    @cached_property
    def model(self) -> WaterQualityModel | None:
        path = MODELS_DIR / "water_quality.joblib"
        if not path.exists():
            self.model_error = "missing"
            return None
        # joblib files run code when loaded, so production loads only the exact file that was approved
        want = os.getenv("MODEL_SHA256", "").strip().lower()
        if (want or PRODUCTION) and hashlib.sha256(path.read_bytes()).hexdigest() != want:
            self.model_error = "checksum mismatch" if want else "MODEL_SHA256 not set"
            log.error("water-quality model refused: %s", self.model_error)
            return None
        try:
            return WaterQualityModel.load(path)
        except Exception:
            self.model_error = "could not be loaded"
            log.exception("water-quality model could not be loaded")
            return None

    @cached_property
    def model_metrics(self) -> dict:
        path = MODELS_DIR / "water_quality.metrics.json"
        return json.loads(path.read_text()) if path.exists() else {}

    @cached_property
    def demo(self) -> dict:
        if not self.demo_enabled:
            return {}
        path = CAMEROON_DIR / "demo.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    def site(self, site_id: str) -> dict | None:
        return next((s for s in self.demo.get("sites", []) if s["id"].lower() == site_id.lower()), None)


state = State()
