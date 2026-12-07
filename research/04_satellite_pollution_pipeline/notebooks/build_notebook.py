"""Build notebooks/01_exploration.ipynb and run all plots → data/outputs/exploration/."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
import seaborn as sns
import pandas as pd
import numpy as np
import nbformat
from nbformat.v4 import new_notebook, new_markdown_cell, new_code_cell

from src.config import (
    WATERLY_PARQUET,
    MPWIK_MEASUREMENTS_PARQUET,
    MPWIK_SAMPLES_PARQUET,
)

OUT_DIR = ROOT / "data" / "outputs" / "exploration"
OUT_DIR.mkdir(parents=True, exist_ok=True)

# ── Plotting helpers ──────────────────────────────────────────────────────────

sns.set_theme(style="whitegrid", palette="tab10", font_scale=1.1)
COLORS = sns.color_palette("tab10")

def save(fig: plt.Figure, name: str) -> None:
    path = OUT_DIR / name
    fig.savefig(path, dpi=150, bbox_inches="tight")
    plt.close(fig)
    print(f"  saved → {path.name}")

# ── Load data ─────────────────────────────────────────────────────────────────

waterly = pd.read_parquet(WATERLY_PARQUET)
meas    = pd.read_parquet(MPWIK_MEASUREMENTS_PARQUET)
samp    = pd.read_parquet(MPWIK_SAMPLES_PARQUET)

# ── 1. Waterly WQI time series ────────────────────────────────────────────────

print("Plotting WQI...")
fig, ax = plt.subplots(figsize=(14, 4))
ax.plot(waterly["timestamp"], waterly["wqi"], color=COLORS[0], linewidth=0.9, alpha=0.85, label="WQI")
# Rolling 24h mean (48 × 5-min samples)
roll = waterly.set_index("timestamp")["wqi"].rolling("24h").mean()
ax.plot(roll.index, roll.values, color=COLORS[1], linewidth=2, label="24h rolling mean")
# Highlight WQI < 100 drops
thresh = 150
low = waterly[waterly["wqi"] < thresh]
ax.axhline(thresh, color="red", linestyle="--", linewidth=1, alpha=0.6, label=f"WQI = {thresh} threshold")
ax.set_title("Waterly WQI — Oława River Buoy (Aug–Oct 2024)", fontsize=14, fontweight="bold")
ax.set_xlabel("Date")
ax.set_ylabel("WQI (higher = better)")
ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
ax.xaxis.set_major_locator(mdates.WeekdayLocator(byweekday=0))
plt.xticks(rotation=25)
ax.legend(framealpha=0.9)
fig.tight_layout()
save(fig, "01_waterly_wqi.png")

# ── 2. Waterly water_temp_c ───────────────────────────────────────────────────

print("Plotting water temperature...")
fig, ax = plt.subplots(figsize=(14, 4))
ax.plot(waterly["timestamp"], waterly["water_temp_c"], color=COLORS[2], linewidth=0.8, alpha=0.8)
roll_t = waterly.set_index("timestamp")["water_temp_c"].rolling("24h").mean()
ax.plot(roll_t.index, roll_t.values, color="darkblue", linewidth=2, label="24h mean")
ax.set_title("Waterly — Water Temperature (Aug–Oct 2024)", fontsize=14, fontweight="bold")
ax.set_xlabel("Date")
ax.set_ylabel("Temperature (°C)")
ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
ax.xaxis.set_major_locator(mdates.WeekdayLocator(byweekday=0))
plt.xticks(rotation=25)
ax.legend(framealpha=0.9)
fig.tight_layout()
save(fig, "02_waterly_water_temp.png")

# ── 3. Waterly pH ─────────────────────────────────────────────────────────────

print("Plotting pH...")
fig, ax = plt.subplots(figsize=(14, 4))
ax.plot(waterly["timestamp"], waterly["ph"], color=COLORS[3], linewidth=0.8, alpha=0.85)
roll_ph = waterly.set_index("timestamp")["ph"].rolling("24h").mean()
ax.plot(roll_ph.index, roll_ph.values, color="darkgreen", linewidth=2, label="24h mean")
ax.axhspan(6.5, 8.5, alpha=0.07, color="green", label="Healthy pH range (6.5–8.5)")
ax.set_title("Waterly — pH (Aug–Oct 2024)", fontsize=14, fontweight="bold")
ax.set_xlabel("Date")
ax.set_ylabel("pH")
ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
ax.xaxis.set_major_locator(mdates.WeekdayLocator(byweekday=0))
plt.xticks(rotation=25)
ax.legend(framealpha=0.9)
fig.tight_layout()
save(fig, "03_waterly_ph.png")

# ── 4. Waterly dissolved oxygen ───────────────────────────────────────────────

print("Plotting dissolved oxygen...")
fig, ax = plt.subplots(figsize=(14, 4))
ax.plot(waterly["timestamp"], waterly["oxygen_mg_l"], color=COLORS[4], linewidth=0.8, alpha=0.85)
roll_o = waterly.set_index("timestamp")["oxygen_mg_l"].rolling("24h").mean()
ax.plot(roll_o.index, roll_o.values, color="navy", linewidth=2, label="24h mean")
ax.axhline(5.0, color="red", linestyle="--", linewidth=1.2, alpha=0.7, label="Critical threshold (5 mg/L)")
ax.set_title("Waterly — Dissolved Oxygen (Aug–Oct 2024)", fontsize=14, fontweight="bold")
ax.set_xlabel("Date")
ax.set_ylabel("O2 (mg/L)")
ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
ax.xaxis.set_major_locator(mdates.WeekdayLocator(byweekday=0))
plt.xticks(rotation=25)
ax.legend(framealpha=0.9)
fig.tight_layout()
save(fig, "04_waterly_oxygen.png")

