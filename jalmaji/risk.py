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


