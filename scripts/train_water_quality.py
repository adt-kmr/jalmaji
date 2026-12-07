"""Train the satellite + climate water-chemistry model.

Data: 9,319 river samples from ~160 South African monitoring stations (2011-2015), enriched with
Landsat reflectance and TerraClimate variables (see ``data/south_africa`` and docs/DATA.md).

    python scripts/train_water_quality.py            # train + out-of-location CV
    python scripts/train_water_quality.py --no-cv    # train only (faster)

Outputs ``models/water_quality.joblib`` and ``models/water_quality.metrics.json``.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jalmaji.config import MODELS_DIR, SOUTH_AFRICA_DIR
from jalmaji.features import build_features
from jalmaji.models import WaterQualityModel


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(SOUTH_AFRICA_DIR / "train_features.csv"))
    ap.add_argument("--out", default=str(MODELS_DIR / "water_quality.joblib"))
    ap.add_argument("--no-cv", action="store_true")
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--backend", default="auto", choices=["auto", "xgboost", "sklearn"])
    args = ap.parse_args()

    df = pd.read_csv(args.data)
    # The processed file already has the indices; recompute any that are missing so raw exports also work.
    missing = [c for c in ["NDMI", "Water_Balance"] if c not in df]
    if missing:
        df = build_features(df)
    groups = df["location_id"] if "location_id" in df else df["Latitude"].astype(str) + "+" + df["Longitude"].astype(str)
    print(f"Loaded {len(df):,} samples from {groups.nunique()} locations")

    model = WaterQualityModel(backend=args.backend)
    if not args.no_cv:
        t = time.time()
        report = model.cross_validate(df, groups, n_splits=args.folds)
        print(f"Out-of-location {args.folds}-fold CV ({time.time() - t:.0f}s):")
        for k, v in report.items():
            print(f"  {k:<22} R²(log)={v['r2_log']:.3f}  R²={v['r2']:.3f}  RMSE={v['rmse']}")
    model.fit(df)
    model.metrics["top_features"] = model.feature_importance(top=8)
    path = model.save(args.out)
    print(f"Saved {path} (backend: {model.backend_used})")
    print(json.dumps(model.metrics.get("top_features", {}), indent=1)[:800])


if __name__ == "__main__":
    main()
