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
