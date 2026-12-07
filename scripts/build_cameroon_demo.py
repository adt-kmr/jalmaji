"""Build the Cameroon pilot dataset served by the web app and the API.

For each of the 16 pilot water points this script:

1. simulates two years of daily climate (rain, PET, temperature, soil moisture, flow)   [synthetic]
2. builds monthly Landsat/TerraClimate-style inputs and runs the trained chemistry model  [real model]
3. simulates community field tests every 10 days                                         [synthetic]
4. computes a daily WQI series and trains a P10/P50/P90 30-day WQI forecaster           [real model]
5. fits a per-site IsolationForest and checks the latest field test                      [real model]
6. fuses everything into the JalMaji Safety Score with drivers + FR/EN advice           [real logic]
7. forecasts river flow for gauged rivers and runs the allocation game                   [real model]

    python scripts/build_cameroon_demo.py

Writes ``data/cameroon/demo.json`` and ``data/cameroon/sites.geojson``. Every generated record is
flagged ``synthetic`` — swap in partner data by replacing steps 1 and 3.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jalmaji import __version__
from jalmaji.allocation import DEFAULT_ACTORS, simulate
from jalmaji.cameroon import FLOW_THRESHOLDS, SITES, field_tests, monthly_model_inputs, outbreak_signal, simulate_daily
from jalmaji.config import CAMEROON_DIR, MODELS_DIR
from jalmaji.features import build_features
from jalmaji.models import SensorAnomalyDetector, StreamflowQuantileModel, WaterQualityModel, WQIForecaster
from jalmaji.risk import safety_score
from jalmaji.wqi import compute_wqi

EVENT_SITE = "EDE-SAN"
FIELD_PARAMS = ["ph", "turbidity_ntu", "conductivity_us_cm", "nitrate_mg_l", "ecoli_cfu_100ml", "dissolved_oxygen_mg_l"]


def daily_wqi(daily: pd.DataFrame, chem: pd.DataFrame, site, rng) -> pd.Series:
    """Daily WQI from monthly predicted chemistry + rain-driven turbidity and microbial risk."""
    chem_d = chem.reindex(daily.index, method="ffill").bfill()
    rain7 = daily["rain_mm"].rolling(7, min_periods=1).sum()
    shock = (rain7 / (daily["rain_mm"].mean() * 7 + 1)).clip(0, 4)
    vals = []
    for i, d in enumerate(daily.index):
        turb = 3 + 9 * shock.iloc[i] + rng.normal(0, 1.5)
        ecoli = 0 if rng.random() > 0.05 + 0.4 * (1 - site.sanitation_coverage) * shock.iloc[i] / 2 else 8
        r = compute_wqi({
            "turbidity_ntu": max(turb, 0.5), "ecoli_cfu_100ml": ecoli,
            "conductivity_us_cm": chem_d["conductivity_us_cm"].iloc[i], "alkalinity_mg_l": chem_d["alkalinity_mg_l"].iloc[i],
            "phosphorus_ug_l": chem_d["phosphorus_ug_l"].iloc[i], "ph": 7.2,
        })
        vals.append(r.score)
    return pd.Series(vals, index=daily.index).rolling(3, min_periods=1).mean().round(1)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(MODELS_DIR / "water_quality.joblib"))
    ap.add_argument("--end", default=None, help="last simulated day (YYYY-MM-DD); default today")
    ap.add_argument("--out", default=str(CAMEROON_DIR))
    args = ap.parse_args()

    t0 = time.time()
    end = pd.Timestamp(args.end) if args.end else pd.Timestamp.now().normalize()
    model = WaterQualityModel.load(args.model)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    sites_out, alerts, forecaster_metrics = [], [], []
    for site in SITES:
        rng = np.random.default_rng(len(site.id) * 1000 + int(site.lat * 100))
        daily = simulate_daily(site, end)
        monthly = build_features(monthly_model_inputs(site, daily))
        chem = model.predict(monthly)
        chem.index = pd.DatetimeIndex(monthly["date"])
        tests = field_tests(site, daily, chem)
        if site.id == EVENT_SITE:  # one simulated industrial discharge so the anomaly path is visible in the demo
            i = tests.index[-1]
            tests.loc[i, "conductivity_us_cm"] = round(tests["conductivity_us_cm"].median() * 3.6)
            tests.loc[i, "dissolved_oxygen_mg_l"] = 2.1
            tests.loc[i, "ph"] = 8.9
            tests.loc[i, "reporter"] = "community monitor (synthetic) - simulated discharge event"
        latest = tests.iloc[-1].to_dict()

        series = pd.DataFrame({"wqi": daily_wqi(daily, chem, site, rng), "rain_mm": daily["rain_mm"]})
        fc_model = WQIForecaster().fit(series)
        forecast = fc_model.forecast(series)
        forecaster_metrics.append({"site": site.id, **fc_model.metrics})

        det = SensorAnomalyDetector().fit(tests.iloc[:-1])
        anom = det.score(tests.iloc[[-1]]).iloc[0]

        field_wqi = compute_wqi({k: latest[k] for k in FIELD_PARAMS})
        sat_chem = chem.iloc[-1].round(1).to_dict()
        sat_wqi = compute_wqi(sat_chem)
        rain7 = float(daily["rain_mm"].tail(7).sum())
        norm7 = float(daily["rain_mm"].mean() * 7)
        cases = outbreak_signal(site, end)
        score = safety_score(
            wqi=field_wqi.score, ecoli_cfu_100ml=latest["ecoli_cfu_100ml"], rain_7d_mm=rain7, rain_norm_7d_mm=norm7,
            sanitation_coverage=site.sanitation_coverage, outbreak_cases_14d=cases, anomaly=int(anom["is_anomaly"]),
            days_since_test=int((end - pd.Timestamp(latest["date"])).days),
        )

        weekly = series.resample("W-SUN").agg({"wqi": "mean", "rain_mm": "sum"}).tail(52)
        entry = {
            **site.to_dict(),
            "synthetic": True,
            "latest": {
                "date": latest["date"],
                "field_test": {k: latest[k] for k in FIELD_PARAMS + ["water_temp_c"]},
                "field_wqi": field_wqi.to_dict(),
                "satellite_chemistry": sat_chem,
                "satellite_wqi": sat_wqi.to_dict(),
                "rain_7d_mm": round(rain7, 1),
                "rain_norm_7d_mm": round(norm7, 1),
                "outbreak_cases_14d": cases,
                "anomaly": {"is_anomaly": int(anom["is_anomaly"]), "score": float(anom["anomaly_score"]), "driver": anom["driver"]},
            },
            "score": score.to_dict(),
            "forecast": forecast.to_dict(orient="records"),
            "history": [{"week": d.date().isoformat(), "wqi": round(float(r.wqi), 1), "rain_mm": round(float(r.rain_mm), 1)} for d, r in weekly.iterrows()],
            "readings": tests.tail(8).to_dict(orient="records"),
            "chemistry_monthly": [{"month": d.strftime("%Y-%m"), **{k: round(float(v), 1) for k, v in row.items()}} for d, row in chem.tail(12).iterrows()],
        }

        if site.id in FLOW_THRESHOLDS:
            th = FLOW_THRESHOLDS[site.id]
            flow_df = pd.DataFrame({"rain_mm": daily["rain_mm"], "pet_mm": daily["pet_mm"], "soil": daily["soil"],
                                    "flow_m3s": daily["flow_index"] / daily["flow_index"].mean() * th["mean_flow"]})
            sf = StreamflowQuantileModel().fit(flow_df)
            q = sf.predict(flow_df)
            entry["streamflow"] = {"lead_days": 7, **q, **th, "allocation": simulate(DEFAULT_ACTORS, q["p50"], th["doe"], th["dcr"])}

        if score.level in ("boil", "unsafe") or anom["is_anomaly"]:
            alerts.append({
                "site_id": site.id, "site": site.name, "city": site.city, "region": site.region, "level": score.level,
                "score": score.score, "issued": end.date().isoformat(), "drivers": score.drivers,
                "anomaly": bool(anom["is_anomaly"]), "advice": score.advice,
            })
        sites_out.append(entry)
        print(f"  {site.id:<8} score={score.score:5.1f} {score.level:<7} wqi(field)={field_wqi.score:5.1f}  anomaly={int(anom['is_anomaly'])}")

    order = {"unsafe": 0, "boil": 1, "caution": 2, "safe": 3}
    alerts.sort(key=lambda a: (order[a["level"]], a["score"]))
    levels = pd.Series([s["score"]["level"] for s in sites_out]).value_counts().to_dict()
    metrics_path = Path(args.model).with_suffix(".metrics.json")
    demo = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "as_of": end.date().isoformat(),
        "version": __version__,
        "country": "Cameroon",
        "disclaimer": "Pilot demonstration data. Sites and coordinates are real; time series, field tests, populations and case counts are synthetic.",
        "summary": {
            "sites": len(sites_out),
            "population_covered": int(sum(s["population_served"] for s in sites_out)),
            "levels": {k: int(levels.get(k, 0)) for k in order},
            "alerts": len(alerts),
            "regions": sorted({s["region"] for s in sites_out}),
        },
        "model": {
            "water_quality": json.loads(metrics_path.read_text()) if metrics_path.exists() else {},
            "forecaster_holdout": {
                h: {"mae": round(float(np.mean([m[h]["mae"] for m in forecaster_metrics])), 2),
                    "coverage_p10_p90": round(float(np.mean([m[h]["coverage_p10_p90"] for m in forecaster_metrics])), 2)}
                for h in ("1d", "7d", "14d", "30d")
            },
        },
        "alerts": alerts,
        "sites": sites_out,
    }
    (out_dir / "demo.json").write_text(json.dumps(demo, indent=1, ensure_ascii=False), encoding="utf-8")
    geo = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [s["lon"], s["lat"]]},
         "properties": {k: s[k] for k in ("id", "name", "city", "region", "basin", "source_type", "population_served")} | {"level": s["score"]["level"], "score": s["score"]["score"]}}
        for s in sites_out]}
    (out_dir / "sites.geojson").write_text(json.dumps(geo, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {out_dir / 'demo.json'} — {len(sites_out)} sites, {len(alerts)} alerts in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
