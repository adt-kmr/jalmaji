"""Generate synthetic monthly WQI history for all 105 European rivers, Jan 2024 – Apr 2026.

We have real sensor data only for Odra at Wrocław (Aug–Oct 2024).  Everything
else is synthetic but designed to look plausible:

  - Each river gets a seeded base WQI reflecting its geography and known
    water quality (Nordic/Swiss/Alpine rivers are cleanest; Balkan/Eastern
    rivers score lower)
  - A sinusoidal seasonal curve: summer slightly worse for continental rivers,
    winter worse for Mediterranean rivers; Atlantic rivers have low seasonality
  - A slow random walk that drifts ±30 WQI over the three years
  - Rare pollution spikes (-40 to -60 WQI, 1–2 per river over 28 months)
  - All values clipped to [60, 340] to stay within the Waterly reference range

Output
------
  data/outputs/historical_monthly.parquet
  data/outputs/historical_monthly.json   (same data, for quick inspection)

Schema
------
  city, country, lat, lon, date (YYYY-MM-DD, first of month),
  wqi, risk_level, data_source
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from src.config import DATA_OUTPUTS, DATA_PROCESSED
from src.european_data.rivers import RIVERS

_TEMP_PARQUET = DATA_PROCESSED / "europe" / "river_temperature.parquet"

DATA_OUTPUTS.mkdir(parents=True, exist_ok=True)

OUT_PARQUET = DATA_OUTPUTS / "historical_monthly.parquet"
OUT_JSON    = DATA_OUTPUTS / "historical_monthly.json"

MONTHS = pd.date_range("2024-01-01", "2026-04-01", freq="MS")

RISK_THRESHOLDS = [(200, "clean"), (150, "moderate"), (100, "high"), (0, "critical")]

# ── Base WQI per river (keyed by the `city` field = "RiverName (City)") ──────
# Higher = better water quality.  Grounded in:
#   - EU Water Framework Directive compliance status
#   - Basin size and upstream land use
#   - Known industrial / agricultural pressure
#   - Alpine/Nordic rivers score highest (low population density, clean source)

BASE_WQI: dict[str, float] = {
    # Poland (8)
    "Odra (Wrocław)":        182, "Vistula (Warsaw)":      188, "Vistula (Kraków)":     185,
    "Warta (Poznań)":        183, "Bug (Brest)":            178, "San (Przemyśl)":       185,
    "Pilica (Tomaszów)":     180, "Narew (Łomża)":         183,
    # Germany (10)
    "Rhine (Cologne)":       205, "Rhine (Düsseldorf)":    202, "Elbe (Hamburg)":       195,
    "Elbe (Dresden)":        200, "Danube (Regensburg)":   215, "Main (Frankfurt)":     200,
    "Spree (Berlin)":        198, "Weser (Bremen)":        205, "Neckar (Stuttgart)":   202,
    "Isar (Munich)":         218,
    # France (8)
    "Seine (Paris)":         205, "Rhône (Lyon)":          215, "Rhône (Avignon)":      218,
    "Loire (Nantes)":        208, "Loire (Orléans)":       210, "Garonne (Bordeaux)":   215,
    "Marne (Châlons)":       207, "Saône (Chalon)":        212,
    # United Kingdom (5)
    "Thames (London)":       200, "Severn (Bristol)":      208, "Mersey (Liverpool)":   195,
    "Tyne (Newcastle)":      202, "Clyde (Glasgow)":       205,
    # Italy (6)
    "Po (Turin)":            205, "Po (Ferrara)":          190, "Tiber (Rome)":         195,
    "Arno (Florence)":       205, "Adige (Verona)":        215, "Piave (Belluno)":      225,
    # Spain (5)
    "Ebro (Zaragoza)":       232, "Tagus (Toledo)":        238, "Guadalquivir (Seville)": 228,
    "Duero (Valladolid)":    240, "Miño (Ourense)":        245,
    # Netherlands (3)
    "Rhine (Rotterdam)":     185, "Maas (Maastricht)":     183, "IJssel (Deventer)":    188,
    # Belgium (2)
    "Schelde (Antwerp)":     178, "Meuse (Liège)":         180,
    # Portugal (2)
    "Tagus (Lisbon)":        242, "Douro (Porto)":         248,
    # Ireland (2)
    "Liffey (Dublin)":       212, "Shannon (Limerick)":    228,
    # Switzerland (3)
    "Rhine (Basel)":         255, "Aare (Bern)":           260, "Limmat (Zurich)":      258,
    # Austria (4)
    "Danube (Vienna)":       215, "Inn (Innsbruck)":       235, "Salzach (Salzburg)":   240,
    "Mur (Graz)":            225,
    # Czechia (2)
    "Vltava (Prague)":       210, "Elbe (Ústí)":          195,
    # Slovakia (2)
    "Danube (Bratislava)":   212, "Váh (Trenčín)":         215,
    # Hungary (3)
    "Danube (Budapest)":     208, "Tisza (Szeged)":        195, "Rába (Győr)":           200,
    # Slovenia (2)
    "Sava (Ljubljana)":      215, "Drava (Maribor)":       218,
    # Croatia (2)
    "Sava (Zagreb)":         200, "Drava (Osijek)":        195,
    # Romania (4)
    "Danube (Galați)":       182, "Mureș (Arad)":          175, "Olt (Slatina)":        172,
    "Prut (Iași)":           178,
    # Bulgaria (2)
    "Danube (Ruse)":         185, "Maritsa (Plovdiv)":     170,
    # Serbia (2)
    "Danube (Belgrade)":     185, "Sava (Belgrade)":       180,
    # Greece (3)
    "Aliakmonas (Kozani)":   228, "Pinios (Larissa)":      222, "Axios (Thessaloniki)":  218,
    # Sweden (3)
    "Göta älv (Gothenburg)": 235, "Klarälven (Karlstad)":  240, "Dalälven (Falun)":     238,
    # Norway (3)
    "Glomma (Sarpsborg)":    238, "Drammenselva (Drammen)": 235, "Lågen (Lillehammer)": 242,
    # Finland (3)
    "Kymijoki (Kouvola)":    232, "Vuoksi (Lappeenranta)": 238, "Oulujoki (Oulu)":      240,
    # Denmark (2)
    "Gudenå (Silkeborg)":    225, "Odense Å (Odense)":     222,
    # Lithuania (2)
    "Neris (Vilnius)":       195, "Nemunas (Kaunas)":      198,
    # Latvia (2)
    "Daugava (Riga)":        192, "Gauja (Valmiera)":      205,
    # Estonia (2)
    "Emajõgi (Tartu)":       198, "Pärnu (Pärnu)":         202,
    # Ukraine (2)
    "Dnipro (Kyiv)":         168, "Dniester (Odessa)":     162,
    # Moldova (1)
    "Dniester (Tiraspol)":   155,
    # Luxembourg (1)
    "Alzette (Luxembourg)":  205,
    # Iceland (1)
    "Ölfusá (Selfoss)":      275,
}

