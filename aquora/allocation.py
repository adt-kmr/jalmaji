"""Crisis-aware water allocation: quotas + incentives between competing users.

Ported from the game-theory simulation in ``research/03_water_allocation_game_theory``. Each
*actor* (households, agriculture, industry, livestock …) has a priority:

* ``2`` — vital (drinking water, health facilities): never fined, never cut below need;
* ``1`` — economic but essential (smallholder irrigation, livestock);
* ``0`` — deferrable (industry, large irrigation, car washes).

When forecast river flow falls below the alert threshold (DOE) and then the crisis threshold
(DCR), quotas shrink by priority, over-users are fined proportionally to their income, and
under-users are *rewarded* when the river is ecologically stressed. The simulation reports both
the ecological impact (did the river stay above DCR?) and the economic impact (income kept), which
is what a basin authority needs to defend a decision publicly.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# quota multipliers per crisis level, indexed by priority 0 / 1 / 2
SCALING = {-1: (1.0, 1.0, 1.0), 0: (0.8, 0.9, 1.0), 1: (0.5, 0.75, 1.0), 2: (0.3, 0.6, 1.0)}
LEVEL_NAMES = {-1: "normal", 0: "alert", 1: "crisis", 2: "severe crisis"}


@dataclass
class Actor:
    name: str
    priority: int          # 0, 1 or 2
    demand: float          # average abstraction (e.g. thousand m³ / week)
    income: float          # average income per period (any currency unit)
    compliance: float = 0.7  # probability the actor respects the quota without a fine


def quota(crisis: int, priorities: np.ndarray, avg_pump: np.ndarray) -> np.ndarray:
    level = max(min(int(crisis), 2), -1)
    factors = np.array([SCALING[level][int(p)] for p in priorities])
    return np.maximum(avg_pump * factors, 0.1 * avg_pump)  # survival baseline for everyone


def incentives(pump: np.ndarray, q: np.ndarray, priorities: np.ndarray, incomes: np.ndarray, avg_pump: np.ndarray,
               crisis: int, recent_flow: float, doe: float, dcr: float) -> np.ndarray:
    """Positive = fine, negative = reward. Vital users are never fined."""
    fine = np.zeros(len(pump))
    stress_amp = 1 + 0.5 * (crisis >= 1)
    eco_stress = max(0.0, (doe - recent_flow) / (doe - dcr + 1e-6))
    incomes = np.clip(incomes, 0, None)
    for i in range(len(pump)):
        over, under = max(0.0, pump[i] - q[i]), max(0.0, q[i] - pump[i])
        if over > 0:
            fine[i] = min(incomes[i] * 0.2 * (over / (avg_pump[i] + 1e-6)) * stress_amp, incomes[i] * 0.3)
        elif under > 0 and eco_stress > 0.1:
            fine[i] = -2.5 * eco_stress * (under / (q[i] + 1e-6))
        if int(priorities[i]) == 2:
            fine[i] = min(fine[i], 0.0)
    return fine


def simulate(actors: list[Actor], flow_p50: float, doe: float, dcr: float, seed: int = 7) -> dict:
    """One allocation round for a forecast flow. Returns per-actor quotas, expected use and fines."""
    from .models.streamflow import crisis_level

    rng = np.random.default_rng(seed)
    crisis = crisis_level(flow_p50, doe, dcr)
    pr = np.array([a.priority for a in actors])
    demand = np.array([a.demand for a in actors], dtype=float)
    income = np.array([a.income for a in actors], dtype=float)
    q = quota(crisis, pr, demand)
    # actors comply with probability `compliance`, otherwise pump their usual demand
    complies = rng.random(len(actors)) < np.array([a.compliance for a in actors])
    pump = np.where(complies, q, demand)
    fines = incentives(pump, q, pr, income, demand, crisis, flow_p50, doe, dcr)
    total_use = float(pump.sum())
    river_after = flow_p50 - total_use * 0.01  # simple abstraction effect, same unit scale as the research sim
    return {
        "crisis_level": crisis,
        "crisis_name": LEVEL_NAMES[crisis],
        "river_after_abstraction": round(river_after, 2),
        "ecological_ok": bool(river_after >= dcr),
        "economic_retained_pct": round(100 * float(((income * np.minimum(pump, demand) / (demand + 1e-9)) - np.clip(fines, 0, None)).sum() / income.sum()), 1),
        "actors": [
            {"name": a.name, "priority": a.priority, "demand": a.demand, "quota": round(float(q[i]), 2),
             "expected_use": round(float(pump[i]), 2), "fine_or_reward": round(float(fines[i]), 2)}
            for i, a in enumerate(actors)
        ],
    }


DEFAULT_ACTORS = [
    Actor("Households & health centres", 2, 40.0, 100.0, 0.9),
    Actor("Smallholder farms", 1, 55.0, 120.0, 0.7),
    Actor("Livestock & fishing", 1, 20.0, 60.0, 0.75),
    Actor("Industry & breweries", 0, 70.0, 400.0, 0.6),
    Actor("Commercial irrigation", 0, 60.0, 250.0, 0.55),
]
