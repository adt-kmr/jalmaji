"""Export the trained water-quality model to a compact JSON the Node server can evaluate.

The web app runs the *same* XGBoost trees as the Python package (no re-training, no approximation),
so the live pipeline needs no Python process in production. Also exports what the server needs to
judge how far a new place is from what the model has seen: per-feature training ranges and the
training sampling locations.

    python scripts/export_model_js.py            # -> web/lib/model/water_quality.json
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from jalmaji.config import SOUTH_AFRICA_DIR, TARGET_KEYS  # noqa: E402
from jalmaji.models.water_quality import WaterQualityModel  # noqa: E402


def compact(node: dict, feats: list[str]) -> list:
    """Nested xgboost dump -> [featureIndex, threshold, yes, no, missing] / [leaf] arrays (flat, by nodeid)."""
    flat: dict[int, list] = {}

    def walk(n: dict) -> None:
        if "leaf" in n:
            flat[n["nodeid"]] = [round(float(n["leaf"]), 7)]
            return
        f = n["split"]
        idx = feats.index(f) if f in feats else int(f[1:])
        flat[n["nodeid"]] = [idx, float(n["split_condition"]), n["yes"], n["no"], n["missing"]]
        for c in n["children"]:
            walk(c)

    walk(node)
    return [flat[i] for i in range(max(flat) + 1)]


def main(out: Path) -> None:
    model = WaterQualityModel.load(ROOT / "models" / "water_quality.joblib")
    feats = list(model.features)
    targets = {}
    for target, est in model.models.items():
        booster = est.get_booster()
        cfg = json.loads(booster.save_config())
        base = float(cfg["learner"]["learner_model_param"]["base_score"].strip("[]"))
        trees = [compact(json.loads(t), feats) for t in booster.get_dump(dump_format="json")]
        targets[TARGET_KEYS[target]] = {"base_score": base, "trees": trees}

    train = pd.read_csv(SOUTH_AFRICA_DIR / "train_features.csv")
    q = train[feats].quantile([0.02, 0.98])
    ranges = {f: [round(float(q.loc[0.02, f]), 4), round(float(q.loc[0.98, f]), 4)] for f in feats}
    imp = {}
    for target, est in model.models.items():
        for f, v in zip(feats, est.feature_importances_):
            imp[f] = imp.get(f, 0.0) + float(v) / len(model.models)
    sites = train.groupby(["Latitude", "Longitude"]).size().reset_index(name="n")
    payload = {
        "source": "models/water_quality.joblib (XGBoost, trained on the EY AI & Data Challenge South Africa river dataset)",
        "features": feats,
        "medians": {k: round(float(v), 5) for k, v in model.medians.items()},
        "ranges": ranges,
        "importance": {k: round(v, 4) for k, v in sorted(imp.items(), key=lambda kv: -kv[1])},
        "metrics": model.metrics,
        "train_sites": [[round(a, 4), round(b, 4), int(n)] for a, b, n in sites.itertuples(index=False)],
        "targets": targets,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

    # self-check rows for the JS test suite: Python predictions on a few real training rows
    sample = train.sample(6, random_state=7)
    pred = model.predict(sample)
    check = [{"x": {f: (None if pd.isna(v) else float(v)) for f, v in sample[feats].iloc[i].items()},
              "y": {k: float(pred.iloc[i][k]) for k in pred.columns}} for i in range(len(sample))]
    (out.parent / "water_quality.check.json").write_text(json.dumps(check), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB), {len(sites)} training sites, "
          f"{sum(len(t['trees']) for t in targets.values())} trees")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "web" / "lib" / "model" / "water_quality.json")
