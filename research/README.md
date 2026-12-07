# Research

The notebooks and prototypes that JalMaji's production package (`jalmaji/`) was distilled from. They are kept for transparency and reproducibility. Notebook outputs are stripped, and some need external data or cloud accounts to re-run.

| Folder | Question | What made it into `jalmaji/` |
|---|---|---|
| [`01_water_quality_prediction`](01_water_quality_prediction/) | Can satellite and climate data predict river chemistry? (EY AI & Data Challenge, South Africa) | Feature engineering (`features.py`), the XGBoost chemistry model, grouped-CV evaluation, training data in `data/south_africa/` |
| [`02_streamflow_forecasting`](02_streamflow_forecasting/) | How well can we forecast river flow days ahead, and how should we validate in space and time? | `models/streamflow.py` (quantile flow model), spatio-temporal validation ideas |
| [`03_water_allocation_game_theory`](03_water_allocation_game_theory/) | How should water be shared between users when rivers run low? | `allocation.py` (quotas, fines/rewards, crisis levels) |
| [`04_satellite_pollution_pipeline`](04_satellite_pollution_pipeline/) | Can we combine utility lab data, satellites and weather into anomaly alerts and forecasts? | `models/anomaly.py`, `models/forecaster.py`, the per-site alert design |
