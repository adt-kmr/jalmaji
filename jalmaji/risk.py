"""The JalMaji Safety Score — one explainable number per water point.

It fuses everything we know about a water point into 0-100 (higher = safer) and one of four
plain-language levels: **safe**, **caution**, **boil**, **unsafe**. Every score comes with its
*drivers* (what pushed it down, by how much) and bilingual advice, because a community will only act
on an alert it understands, and a health officer will only trust a score they can audit.

Inputs (all optional — the score degrades gracefully and says how confident it is):

=====================  =====================================================================
signal                 source
=====================  =====================================================================
wqi                    field test, lab, or satellite-predicted chemistry (:mod:`jalmaji.wqi`)
ecoli_cfu_100ml        field test (H2S strip / Colilert / membrane filtration)
rain_7d_mm, rain_norm  rainfall vs. the site's normal for the season ("first flush")
sanitation_coverage    share of catchment population with at least basic sanitation (JMP)
outbreak_cases_14d     cholera / acute watery diarrhoea cases reported nearby (DHIS2)
anomaly                1 if the sensor / field reading is unusual for this site
days_since_test        data freshness — lowers confidence, nudges toward caution
=====================  =====================================================================

This is decision support, not a substitute for laboratory confirmation; the API and UI say so.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

WEIGHTS = {"chemistry": 0.22, "microbial": 0.30, "rain_shock": 0.14, "sanitation": 0.14, "outbreak": 0.12, "anomaly": 0.08}

ADVICE = {
    "safe": {
        "en": "Water from this point looks safe today. Keep containers covered and clean.",
        "fr": "L'eau de ce point semble sûre aujourd'hui. Gardez les récipients couverts et propres.",
    },
    "caution": {
        "en": "Use with care: store water covered and treat it (chlorine tablet or filter) before drinking, especially for children.",
        "fr": "Prudence : conservez l'eau couverte et traitez-la (comprimé de chlore ou filtre) avant de boire, surtout pour les enfants.",
    },
    "boil": {
        "en": "Boil water for at least 1 minute (or chlorinate) before drinking or preparing food. Wash hands with soap.",
        "fr": "Faites bouillir l'eau au moins 1 minute (ou chlorez-la) avant de boire ou de cuisiner. Lavez-vous les mains au savon.",
    },
    "unsafe": {
        "en": "Do not drink from this point. Use another source or treated water. Seek care quickly for diarrhoea or vomiting.",
        "fr": "Ne buvez pas l'eau de ce point. Utilisez une autre source ou de l'eau traitée. Consultez vite en cas de diarrhée ou de vomissements.",
    },
}

DRIVER_TEXT = {
    "chemistry": {"en": "poor water chemistry", "fr": "mauvaise qualité chimique"},
    "microbial": {"en": "faecal bacteria (E. coli) risk", "fr": "risque de bactéries fécales (E. coli)"},
    "rain_shock": {"en": "heavy rain washing waste into the source", "fr": "fortes pluies lessivant les déchets vers la source"},
    "sanitation": {"en": "low sanitation coverage upstream", "fr": "faible couverture d'assainissement en amont"},
    "outbreak": {"en": "recent diarrhoea / cholera cases nearby", "fr": "cas récents de diarrhée / choléra à proximité"},
    "anomaly": {"en": "unusual reading for this site", "fr": "mesure inhabituelle pour ce site"},
}


SURFACE = {"river", "lake", "reservoir", "stream", "canal", "pond"}


def _clip(x: float) -> float:
    return max(0.0, min(1.0, float(x)))


@dataclass
class SafetyScore:
    score: float
    level: str
    confidence: str
    drivers: list = field(default_factory=list)
    advice: dict = field(default_factory=dict)
    components: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "score": self.score, "level": self.level, "confidence": self.confidence,
            "drivers": self.drivers, "advice": self.advice, "components": self.components,
            "disclaimer": "Decision support only — confirm with a laboratory test where possible.",
        }


def safety_score(
    wqi: float | None = None,
    ecoli_cfu_100ml: float | None = None,
    rain_7d_mm: float | None = None,
    rain_norm_7d_mm: float | None = None,
    sanitation_coverage: float | None = None,
    outbreak_cases_14d: int | None = None,
    anomaly: int | bool | None = None,
    days_since_test: int | None = None,
    source_type: str | None = None,
) -> SafetyScore:
    surface = source_type in SURFACE
    comp: dict[str, float] = {}
    known = 0

    if wqi is not None and not math.isnan(wqi):
        comp["chemistry"] = _clip(1 - wqi / 100)
        known += 1

    if ecoli_cfu_100ml is not None:
        e = float(ecoli_cfu_100ml)
        comp["microbial"] = 0.0 if e <= 0 else (0.6 if e < 10 else (0.85 if e < 100 else 1.0))
        known += 1
    else:
        # No test: infer microbial risk from sanitation and rain (unknown is never "zero risk").
        # open surface water starts higher: the lowest rung of the WHO/UNICEF JMP drinking-water ladder
        san = 0.5 if sanitation_coverage is None else sanitation_coverage
        comp["microbial"] = _clip((0.5 if surface else 0.25) + 0.45 * (1 - san))

    if rain_7d_mm is not None:
        norm = max(rain_norm_7d_mm or 20.0, 5.0)
        comp["rain_shock"] = _clip((rain_7d_mm / norm - 1) / 2)  # 3x normal rain -> full shock
        known += 1

    if sanitation_coverage is not None:
        comp["sanitation"] = _clip(1 - sanitation_coverage)
        known += 1

    if outbreak_cases_14d is not None:
        comp["outbreak"] = _clip(outbreak_cases_14d / 20)
        known += 1

    if anomaly is not None:
        comp["anomaly"] = 1.0 if anomaly else 0.0
        known += 1

    total_w = sum(WEIGHTS[k] for k in comp)
    risk = sum(WEIGHTS[k] * v for k, v in comp.items()) / total_w if total_w else 0.5

    if days_since_test is not None and days_since_test > 30:
        risk = min(1.0, risk + 0.05)  # stale data nudges toward caution

    score = round(100 * (1 - risk), 1)
    level = "safe" if score >= 75 else "caution" if score >= 58 else "boil" if score >= 40 else "unsafe"

    # Hard rules that no average may hide.
    e = ecoli_cfu_100ml
    if e is None and surface and level == "safe":
        level = "caution"  # untested river / lake water is never called safe
    if e is not None and e > 0 and level in ("safe", "caution"):
        level = "boil"
    if (e is not None and e >= 100) or (e is not None and e > 0 and (outbreak_cases_14d or 0) >= 5):
        level = "unsafe"

    contributions = sorted(((k, WEIGHTS[k] * v / (total_w or 1)) for k, v in comp.items()), key=lambda kv: kv[1], reverse=True)
    drivers = [
        {"factor": k, "impact": round(100 * c, 1), "en": DRIVER_TEXT[k]["en"], "fr": DRIVER_TEXT[k]["fr"]}
        for k, c in contributions if c >= 0.03
    ][:3]

    confidence = "high" if known >= 5 and (days_since_test or 0) <= 14 else "medium" if known >= 3 else "low"
    return SafetyScore(score=score, level=level, confidence=confidence, drivers=drivers, advice=ADVICE[level],
                       components={k: round(v, 3) for k, v in comp.items()})
