"""A transparent Water Quality Index (0-100, higher is better).

Weighted-arithmetic WQI: every available parameter gets a sub-index *q* (100 = ideal, 0 = at or
beyond the point where it is clearly unacceptable) and a weight *w* reflecting health relevance.
Missing parameters are simply skipped and the weights re-normalised, so the same function works
for a full lab panel, a 4-parameter field test strip, or the three satellite-predicted values.

The function also returns each parameter's sub-index, so the dashboard can say *why* a score is low.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .config import LIMITS, WQI_BANDS

# Health relevance: microbiology dominates, then turbidity (it shields pathogens from chlorine).
WEIGHTS = {
    "ecoli_cfu_100ml": 0.30,
    "turbidity_ntu": 0.15,
    "ph": 0.10,
    "nitrate_mg_l": 0.10,
    "free_chlorine_mg_l": 0.08,
    "conductivity_us_cm": 0.09,
    "phosphorus_ug_l": 0.09,
    "alkalinity_mg_l": 0.05,
    "dissolved_oxygen_mg_l": 0.04,
}


def _linear_decay(value: float, good: float, bad: float) -> float:
    """100 at/below *good*, 0 at/above *bad*, linear in between."""
    if value <= good:
        return 100.0
    if value >= bad:
        return 0.0
    return 100.0 * (bad - value) / (bad - good)


def sub_index(param: str, value: float) -> float | None:
    """Sub-index 0-100 for one parameter, or ``None`` if the parameter is unknown."""
    if value is None:
        return None
    v = float(value)
    if param == "ph":
        lo, hi = LIMITS["ph"]
        if lo <= v <= hi:
            return 100.0
        dist = lo - v if v < lo else v - hi
        return max(0.0, 100.0 - dist * 50.0)  # 2 pH units outside the range -> 0
    if param == "ecoli_cfu_100ml":
        # Any detection is a failure of the health-based target; scale for risk communication.
        if v <= 0:
            return 100.0
        if v < 10:
            return 40.0
        if v < 100:
            return 15.0
        return 0.0
    if param == "turbidity_ntu":
        return _linear_decay(v, 1.0, 25.0)
    if param == "conductivity_us_cm":
        return _linear_decay(v, 400.0, 2500.0)
    if param == "alkalinity_mg_l":
        return _linear_decay(v, 200.0, 800.0)
    if param == "phosphorus_ug_l":
        return _linear_decay(v, 25.0, 400.0)
    if param == "nitrate_mg_l":
        return _linear_decay(v, 10.0, LIMITS["nitrate_mg_l"] * 1.5)
    if param == "dissolved_oxygen_mg_l":
        return 100.0 if v >= 6 else max(0.0, v / 6 * 100.0)
    if param == "free_chlorine_mg_l":
        lo, hi = LIMITS["free_chlorine_mg_l"]
        if lo <= v <= hi:
            return 100.0
        return 30.0 if v < lo else max(0.0, 100.0 - (v - hi) * 40.0)
    return None


def band(score: float) -> str:
    for threshold, name in WQI_BANDS:
        if score >= threshold:
            return name
    return WQI_BANDS[-1][1]


@dataclass
class WQIResult:
    score: float
    band: str
    sub_indices: dict = field(default_factory=dict)
    limiting: str | None = None  # the parameter that pulls the score down the most

    def to_dict(self) -> dict:
        return {"score": self.score, "band": self.band, "sub_indices": self.sub_indices, "limiting": self.limiting}


def compute_wqi(readings: dict) -> WQIResult:
    """Compute the WQI from a ``{parameter: value}`` dict (unknown or ``None`` values are ignored)."""
    subs = {}
    for param, value in readings.items():
        if param in WEIGHTS and value is not None:
            q = sub_index(param, value)
            if q is not None:
                subs[param] = round(q, 1)
    if not subs:
        return WQIResult(score=float("nan"), band="unknown")
    total_w = sum(WEIGHTS[p] for p in subs)
    score = sum(WEIGHTS[p] * q for p, q in subs.items()) / total_w
    # Microbial contamination caps the index: water with E. coli is never "good".
    if subs.get("ecoli_cfu_100ml", 100) < 100:
        score = min(score, 45.0)
    limiting = min(subs, key=lambda p: (subs[p], -WEIGHTS[p]))
    return WQIResult(score=round(score, 1), band=band(score), sub_indices=subs, limiting=limiting if subs[limiting] < 100 else None)
