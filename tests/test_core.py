"""Unit tests for the aquora core library (fast; no trained model required)."""

import math

import numpy as np
import pandas as pd
import pytest

from aquora.allocation import DEFAULT_ACTORS, quota, simulate
from aquora.cameroon import SITES, field_tests, monthly_model_inputs, simulate_daily
from aquora.features import MODEL_FEATURES, build_features
from aquora.models import SensorAnomalyDetector, WaterQualityModel, WQIForecaster, crisis_level
from aquora.risk import safety_score
from aquora.wqi import compute_wqi, sub_index


# ---------------------------------------------------------------- WQI
def test_wqi_clean_water_is_excellent():
    r = compute_wqi({"ph": 7.2, "turbidity_ntu": 0.5, "ecoli_cfu_100ml": 0, "nitrate_mg_l": 3})
    assert r.score == 100 and r.band == "excellent" and r.limiting is None


def test_wqi_ecoli_caps_score_and_is_limiting():
    r = compute_wqi({"ph": 7.2, "turbidity_ntu": 0.5, "ecoli_cfu_100ml": 50})
    assert r.score <= 45 and r.limiting == "ecoli_cfu_100ml"


def test_wqi_ignores_unknown_and_none():
    r = compute_wqi({"ph": None, "colour": 3, "turbidity_ntu": 30})
    assert r.sub_indices == {"turbidity_ntu": 0.0}


def test_wqi_empty_is_unknown():
    r = compute_wqi({})
    assert r.band == "unknown" and math.isnan(r.score)


@pytest.mark.parametrize("ph,expected", [(7.0, 100), (6.0, 75), (10.5, 0)])
def test_ph_sub_index(ph, expected):
    assert sub_index("ph", ph) == expected


# ---------------------------------------------------------------- safety score
def test_safety_score_safe_when_everything_good():
    s = safety_score(wqi=95, ecoli_cfu_100ml=0, rain_7d_mm=10, rain_norm_7d_mm=20, sanitation_coverage=0.9,
                     outbreak_cases_14d=0, anomaly=False, days_since_test=3)
    assert s.level == "safe" and s.confidence == "high"


def test_any_ecoli_forces_at_least_boil():
    s = safety_score(wqi=95, ecoli_cfu_100ml=1, sanitation_coverage=0.95, outbreak_cases_14d=0, anomaly=False)
    assert s.level in ("boil", "unsafe")


def test_ecoli_plus_outbreak_is_unsafe():
    assert safety_score(wqi=90, ecoli_cfu_100ml=3, outbreak_cases_14d=6).level == "unsafe"


def test_score_has_bilingual_advice_and_drivers():
    s = safety_score(wqi=40, ecoli_cfu_100ml=200, sanitation_coverage=0.2).to_dict()
    assert set(s["advice"]) == {"en", "fr"} and s["drivers"] and "disclaimer" in s
    assert s["drivers"][0]["factor"] == "microbial"


def test_score_without_data_is_low_confidence():
    assert safety_score().confidence == "low"


# ---------------------------------------------------------------- features
def test_build_features_creates_all_model_features():
    df = pd.DataFrame([{"blue": .05, "green": .07, "red": .08, "nir08": .2, "swir16": .1, "ppt": 100, "pet": 120,
                        "q": 5, "soil": 40, "tmax": 30, "tmin": 20, "ws": 2}])
    f = build_features(df)
    assert set(MODEL_FEATURES) <= set(f.columns)
    assert f.loc[0, "Water_Deficit"] == -20
    assert -1 <= f.loc[0, "NDVI"] <= 1


def test_sentinel2_band_names_are_mapped():
    f = build_features(pd.DataFrame([{"B02": .05, "B03": .07, "B04": .08, "B08": .2, "B11": .1}]))
    assert not np.isnan(f.loc[0, "MNDWI"])


# ---------------------------------------------------------------- models
def _toy_training(n_loc=12, per=15, seed=0):
    rng = np.random.default_rng(seed)
    rows = []
    for loc in range(n_loc):
        base = rng.uniform(0.5, 2)
        for _ in range(per):
            r = {c: rng.uniform(0.01, 1) for c in MODEL_FEATURES}
            r.update({"location_id": f"L{loc}", "Total Alkalinity": 50 * base + 100 * r["Temp_Range"],
                      "Electrical Conductance": 300 * base, "Dissolved Reactive Phosphorus": 20 * base})
            rows.append(r)
    return pd.DataFrame(rows)


def test_water_quality_model_fit_predict_and_cv(tmp_path):
    df = _toy_training()
    m = WaterQualityModel(params={"n_estimators": 40}, backend="sklearn")
    cv = m.cross_validate(df, df["location_id"], n_splits=3)
    assert set(cv) == {"alkalinity_mg_l", "conductivity_us_cm", "phosphorus_ug_l"}
    m.fit(df)
    pred = m.predict(df.head(5))
    assert (pred.values >= 0).all() and pred.shape == (5, 3)
    m2 = WaterQualityModel.load(m.save(tmp_path / "m.joblib"))
    assert np.allclose(m2.predict(df.head(5)), pred)


def test_anomaly_detector_flags_discharge():
    rng = np.random.default_rng(1)
    hist = pd.DataFrame({"ph": rng.normal(7, .2, 60), "conductivity_us_cm": rng.normal(300, 20, 60),
                         "dissolved_oxygen_mg_l": rng.normal(7, .3, 60)})
    det = SensorAnomalyDetector().fit(hist)
    res = det.score(pd.DataFrame([{"ph": 9.2, "conductivity_us_cm": 1200, "dissolved_oxygen_mg_l": 2}])).iloc[0]
    assert res["is_anomaly"] == 1 and res["driver"] == "conductivity_us_cm"


def test_forecaster_produces_ordered_bands():
    idx = pd.date_range("2025-01-01", periods=400, freq="D")
    rng = np.random.default_rng(2)
    rain = rng.gamma(1, 5, 400)
    wqi = 70 - 0.5 * pd.Series(rain, index=idx).rolling(7, min_periods=1).sum() + rng.normal(0, 2, 400)
    series = pd.DataFrame({"wqi": wqi.clip(0, 100), "rain_mm": rain}, index=idx)
    fc = WQIForecaster(horizon_days=10).fit(series).forecast(series)
    assert len(fc) == 10 and (fc["p10"] <= fc["p50"]).all() and (fc["p50"] <= fc["p90"]).all()


# ---------------------------------------------------------------- allocation
def test_crisis_levels():
    assert [crisis_level(f, 60, 30) for f in (80, 50, 35, 10)] == [-1, 0, 1, 2]


def test_vital_users_keep_full_quota_and_are_never_fined():
    pr = np.array([2, 1, 0])
    q = quota(2, pr, np.array([10.0, 10.0, 10.0]))
    assert q[0] == 10 and q[2] == 3
    res = simulate(DEFAULT_ACTORS, flow_p50=20, doe=60, dcr=30)
    vital = [a for a in res["actors"] if a["priority"] == 2]
    assert all(a["fine_or_reward"] <= 0 for a in vital) and res["crisis_name"] == "severe crisis"


# ---------------------------------------------------------------- Cameroon generator
def test_cameroon_generator_is_reproducible():
    site = SITES[0]
    end = pd.Timestamp("2026-06-30")
    a, b = simulate_daily(site, end, days=120), simulate_daily(site, end, days=120)
    pd.testing.assert_frame_equal(a, b)
    m = monthly_model_inputs(site, a)
    assert {"blue", "ppt", "tmax"} <= set(m.columns)


def test_north_is_drier_than_coast():
    end = pd.Timestamp("2026-12-31")
    coast = next(s for s in SITES if s.id == "DLA-WOU")
    sahel = next(s for s in SITES if s.id == "KOU-LOG")
    assert simulate_daily(coast, end, 365)["rain_mm"].sum() > 2 * simulate_daily(sahel, end, 365)["rain_mm"].sum()


def test_field_tests_have_expected_columns():
    site = SITES[3]
    daily = simulate_daily(site, pd.Timestamp("2026-06-30"), days=90)
    chem = pd.DataFrame({"conductivity_us_cm": [200.0]}, index=[daily.index[0]])
    t = field_tests(site, daily, chem)
    assert {"ph", "turbidity_ntu", "ecoli_cfu_100ml"} <= set(t.columns) and len(t) == 9


def test_untested_water_is_never_called_safe():
    """No microbiology result means nobody can say the water is safe, whatever the climate looks like."""
    from aquora.risk import safety_score

    good = {"wqi": 100, "rain_7d_mm": 5, "rain_norm_7d_mm": 5, "sanitation_coverage": 1.0, "outbreak_cases_14d": 0, "anomaly": False}
    assert safety_score(**good).to_dict()["level"] != "safe"
    assert safety_score(**good, ecoli_cfu_100ml=0, days_since_test=1).to_dict()["level"] == "safe"
