"""Model endpoints: chemistry prediction, WQI, safety score, anomaly check, allocation."""

from __future__ import annotations

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from aquora.allocation import DEFAULT_ACTORS, Actor, simulate
from aquora.features import build_features
from aquora.models import SensorAnomalyDetector
from aquora.risk import safety_score
from aquora.wqi import compute_wqi

from ..state import state

router = APIRouter()


class Readings(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    ph: float | None = Field(None, ge=0, le=14)
    turbidity_ntu: float | None = Field(None, ge=0, le=4000)
    conductivity_us_cm: float | None = Field(None, ge=0, le=100000)
    alkalinity_mg_l: float | None = Field(None, ge=0, le=100000)
    phosphorus_ug_l: float | None = Field(None, ge=0, le=1000000)
    nitrate_mg_l: float | None = Field(None, ge=0)
    ecoli_cfu_100ml: float | None = Field(None, ge=0)
    free_chlorine_mg_l: float | None = Field(None, ge=0)
    dissolved_oxygen_mg_l: float | None = Field(None, ge=0, le=25)
    water_temp_c: float | None = Field(None, ge=-5, le=60)


class SatelliteObservation(BaseModel):
    """One point/date: surface reflectance (0-1) + TerraClimate-style monthly climate."""

    model_config = ConfigDict(allow_inf_nan=False)

    blue: float | None = None
    green: float | None = None
    red: float | None = None
    nir08: float | None = None
    swir16: float | None = None
    ppt: float | None = Field(None, description="precipitation, mm/month")
    pet: float | None = Field(None, description="reference evapotranspiration, mm/month")
    q: float | None = Field(None, description="runoff, mm/month")
    soil: float | None = Field(None, description="soil moisture, mm")
    tmax: float | None = None
    tmin: float | None = None
    ws: float | None = Field(None, description="wind speed, m/s")


class ScoreRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    wqi: float | None = Field(None, ge=0, le=100)
    ecoli_cfu_100ml: float | None = Field(None, ge=0)
    rain_7d_mm: float | None = Field(None, ge=0)
    rain_norm_7d_mm: float | None = Field(None, ge=0)
    sanitation_coverage: float | None = Field(None, ge=0, le=1)
    outbreak_cases_14d: int | None = Field(None, ge=0)
    anomaly: bool | None = None
    days_since_test: int | None = Field(None, ge=0)


class AnomalyRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    site_id: str | None = Field(None, description="use this pilot site's recent readings as history")
    history: list[Readings] | None = Field(None, max_length=5000, description="or provide your own history (>= 6 rows)")
    reading: Readings


class ActorIn(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    name: str = Field(min_length=1, max_length=120)
    priority: int = Field(ge=0, le=2)
    demand: float = Field(gt=0)
    income: float = Field(ge=0)
    compliance: float = Field(0.7, ge=0, le=1)


class AllocationRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    flow_p50: float = Field(gt=0, description="forecast river flow, m³/s")
    doe: float = Field(gt=0, description="alert threshold, m³/s")
    dcr: float = Field(gt=0, description="crisis threshold, m³/s")
    actors: list[ActorIn] | None = Field(None, max_length=200)


@router.post("/wqi")
def wqi(readings: Readings) -> dict:
    res = compute_wqi(readings.model_dump(exclude_none=True))
    if res.band == "unknown":
        raise HTTPException(422, "no recognised parameters supplied")
    return res.to_dict()


@router.post("/predict/chemistry")
def predict_chemistry(observations: list[SatelliteObservation]) -> list[dict]:
    if state.model is None:
        raise HTTPException(503, "the chemistry model is not installed on this server")
    if not observations or len(observations) > 500:
        raise HTTPException(422, "send between 1 and 500 observations")
    df = build_features(pd.DataFrame([o.model_dump() for o in observations]))
    preds = state.model.predict(df).round(2)
    if not np.isfinite(preds.to_numpy(dtype=float)).all() or (preds.to_numpy(dtype=float) < 0).any():
        raise HTTPException(502, "the model gave an impossible value for this input")
    out = []
    for row in preds.to_dict(orient="records"):
        out.append({**row, "wqi": compute_wqi(row).to_dict()})
    return out


@router.post("/score")
def score(req: ScoreRequest) -> dict:
    return safety_score(**req.model_dump()).to_dict()


@router.post("/anomaly")
def anomaly(req: AnomalyRequest) -> dict:
    if req.history:
        hist = pd.DataFrame([r.model_dump() for r in req.history])
    elif req.site_id and (s := state.site(req.site_id)):
        hist = pd.DataFrame(s["readings"])
    else:
        raise HTTPException(422, "provide history or a known site_id")
    if len(hist) < 6:
        raise HTTPException(422, "need at least 6 historical readings")
    det = SensorAnomalyDetector(contamination=0.1).fit(hist)
    res = det.score(pd.DataFrame([req.reading.model_dump()])).iloc[0]
    return {"is_anomaly": bool(res["is_anomaly"]), "anomaly_score": float(res["anomaly_score"]), "driver": res["driver"]}


@router.post("/allocation/simulate")
def allocation(req: AllocationRequest) -> dict:
    if req.dcr >= req.doe:
        raise HTTPException(422, "dcr (crisis threshold) must be below doe (alert threshold)")
    actors = [Actor(**a.model_dump()) for a in req.actors] if req.actors else DEFAULT_ACTORS
    return simulate(actors, req.flow_p50, req.doe, req.dcr)


@router.get("/model/card")
def model_card() -> dict:
    return {
        "name": "Aquora water-chemistry regressor",
        "targets": ["alkalinity_mg_l", "conductivity_us_cm", "phosphorus_ug_l"],
        "training_data": "South African river monitoring 2011-2015 (9,319 samples, 162 stations) + Landsat + TerraClimate",
        "validation": "GroupKFold by location (scores rivers never seen in training)",
        "metrics": state.model_metrics,
        "intended_use": "screening and prioritising field tests where no lab data exists; not a substitute for lab analysis",
    }
