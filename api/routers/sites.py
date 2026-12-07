"""Read endpoints for the Cameroon pilot water points."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from ..state import state

router = APIRouter()

SUMMARY_KEYS = ("id", "name", "city", "region", "basin", "lat", "lon", "source_type", "population_served")


@router.get("/summary")
def summary() -> dict:
    d = state.demo
    if not d:
        raise HTTPException(503, "pilot dataset not built — run scripts/build_cameroon_demo.py")
    return {k: d[k] for k in ("as_of", "country", "disclaimer", "summary", "model")}


@router.get("/sites")
def list_sites(region: str | None = None, level: str | None = Query(None, pattern="^(safe|caution|boil|unsafe)$")) -> list[dict]:
    out = []
    for s in state.demo.get("sites", []):
        if region and s["region"].lower() != region.lower():
            continue
        if level and s["score"]["level"] != level:
            continue
        out.append({**{k: s[k] for k in SUMMARY_KEYS}, "score": s["score"]["score"], "level": s["score"]["level"]})
    return out


@router.get("/sites/{site_id}")
def get_site(site_id: str) -> dict:
    s = state.site(site_id)
    if not s:
        raise HTTPException(404, f"unknown site {site_id}")
    return s


@router.get("/alerts")
def alerts(lang: str = Query("en", pattern="^(en|fr)$")) -> list[dict]:
    res = []
    for a in state.demo.get("alerts", []):
        res.append({**{k: v for k, v in a.items() if k != "advice"}, "advice": a["advice"][lang]})
    return res
