"""API tests. Endpoints that need the trained model / pilot data are skipped if they are not built."""

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.state import state

client = TestClient(app)
needs_demo = pytest.mark.skipif(not state.demo, reason="run scripts/build_cameroon_demo.py first")
needs_model = pytest.mark.skipif(state.model is None, reason="run scripts/train_water_quality.py first")


def test_health():
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_wqi_endpoint_and_validation():
    assert client.post("/v1/wqi", json={"ph": 7, "turbidity_ntu": 2}).json()["band"] == "excellent"
    assert client.post("/v1/wqi", json={"ph": 20}).status_code == 422
    assert client.post("/v1/wqi", json={}).status_code == 422


def test_score_endpoint():
    body = client.post("/v1/score", json={"wqi": 90, "ecoli_cfu_100ml": 0, "sanitation_coverage": 0.9}).json()
    assert body["level"] in ("safe", "caution") and "fr" in body["advice"]


def test_allocation_endpoint_rejects_bad_thresholds():
    assert client.post("/v1/allocation/simulate", json={"flow_p50": 40, "doe": 30, "dcr": 60}).status_code == 422
    ok = client.post("/v1/allocation/simulate", json={"flow_p50": 40, "doe": 60, "dcr": 30}).json()
    assert ok["crisis_name"] in ("alert", "crisis") and len(ok["actors"]) == 5


@needs_demo
def test_sites_and_alerts():
    sites = client.get("/v1/sites").json()
    assert len(sites) == 16 and {"id", "level", "score"} <= set(sites[0])
    one = client.get(f"/v1/sites/{sites[0]['id']}").json()
    assert one["forecast"] and one["history"] and one["synthetic"] is True
    assert client.get("/v1/sites/NOPE").status_code == 404
    fr = client.get("/v1/alerts?lang=fr").json()
    assert all(isinstance(a["advice"], str) for a in fr)


@needs_demo
def test_anomaly_with_site_history():
    r = client.post("/v1/anomaly", json={"site_id": "EDE-SAN", "reading": {"ph": 9.1, "conductivity_us_cm": 5000, "dissolved_oxygen_mg_l": 1.5}})
    assert r.status_code == 200 and r.json()["is_anomaly"] is True


@needs_model
def test_predict_chemistry():
    obs = {"blue": .06, "green": .08, "red": .09, "nir08": .2, "swir16": .1, "ppt": 200, "pet": 110, "q": 20,
           "soil": 80, "tmax": 31, "tmin": 22, "ws": 2}
    r = client.post("/v1/predict/chemistry", json=[obs])
    assert r.status_code == 200
    row = r.json()[0]
    assert row["conductivity_us_cm"] > 0 and "wqi" in row


def test_bad_numbers_and_oversized_lists_are_refused():
    r = client.post("/v1/wqi", content='{"ph": NaN}', headers={"content-type": "application/json"})
    assert r.status_code == 422
    r = client.post("/v1/anomaly", json={"history": [{"ph": 7}] * 5001, "reading": {"ph": 7}})
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR" and r.headers["x-request-id"]


def test_body_limit():
    r = client.post("/v1/wqi", content=b" " * 1_000_001, headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_impossible_model_output_is_not_served(monkeypatch):
    import pandas as pd

    from api.state import state

    class Broken:
        def predict(self, df):
            cols = ["alkalinity_mg_l", "conductivity_us_cm", "phosphorus_ug_l"]
            return pd.DataFrame([[float("nan"), 1.0, 1.0]] * len(df), columns=cols)

    monkeypatch.setitem(state.__dict__, "model", Broken())
    r = client.post("/v1/predict/chemistry", json=[{"ppt": 10, "pet": 100}])
    assert r.status_code == 502


def test_production_needs_a_key_and_an_approved_model():
    """A fresh interpreter, because the settings are read at import."""
    import os
    import subprocess
    import sys

    env = {**os.environ, "AQUORA_ENV": "production", "ML_API_KEY": "", "PYTHONUTF8": "1"}
    assert subprocess.run([sys.executable, "-c", "import api.main"], env=env, capture_output=True, check=False).returncode != 0
    code = (
        "from fastapi.testclient import TestClient; from api.main import app; c = TestClient(app); k = {'x-api-key': 'k' * 32};"
        "assert c.get('/v1/sites').status_code == 401; assert c.get('/v1/sites', headers=k).json() == [];"
        "assert c.post('/v1/predict/chemistry', json=[{}], headers=k).status_code == 503; assert c.get('/docs').status_code == 404"
    )
    done = subprocess.run([sys.executable, "-c", code], env={**env, "ML_API_KEY": "k" * 32}, capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stderr
