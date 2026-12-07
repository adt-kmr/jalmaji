# 03 · Water allocation game theory

Simulations of how a basin authority can share water between competing users (households, farms, livestock, industry) when river flow drops below alert and crisis thresholds.

| File | Content |
|---|---|
| `multi_scenarios_baseline_policy.ipynb` | Baseline policy: uniform restrictions at each crisis level |
| `multi_scenarios_custom_policy.ipynb` | Custom policy: priority-based quotas plus income-proportional fines for over-use and rewards for under-use under ecological stress |
| `results_df_original.csv`, `results_df_custom.csv` | Scenario outputs: river level vs. crisis threshold, income retained, fines and rewards per actor type |

**Key finding** (216 scenarios each: 2 stations × flow-forecast bias × uncertainty × scarcity levels; mean normalised scores, higher is better):

| Policy | Ecological impact | Economic impact | Priority respected |
|---|---|---|---|
| Baseline (uniform restrictions) | 0.81 | 0.07 | 61% of scenarios |
| **Custom (priority quotas + incentives)** | **0.95** | **0.87** | **84% of scenarios** |

The custom policy keeps more water in the river **and** preserves more income, with much less variance across scenarios.

**In JalMaji.** `jalmaji/allocation.py` ports the custom policy:

- vital uses (drinking water, clinics) are never cut or fined;
- quotas shrink by priority as the crisis level rises (−1 normal → 2 severe);
- the dashboard's *drought allocation* tab lets an operator explore it with a flow slider.
