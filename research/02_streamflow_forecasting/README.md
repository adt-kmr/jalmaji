# 02 · Streamflow forecasting

Research on forecasting daily river discharge, which is the basis for JalMaji's drought crisis levels and allocation game.

## Contents

| Path | Purpose |
|---|---|
| `notebooks/00_preprocessing/00_model_selection` | Compare candidate models (Random Forest, LightGBM, quantile variants) |
| `notebooks/00_preprocessing/01_feature_importance` | Which lags, meteorological and basin features matter |
| `notebooks/00_preprocessing/02_hyperparameter_tuning` | Tuning under spatio-temporal cross-validation |
| `notebooks/01_training` | Train the final **Quantile Random Forest** (QRF) models per lead time |
| `notebooks/02_performance_assessment` | QRF evaluation: skill scores, interval coverage, maps and hydrographs |
| `utils/SpatioTemporalSplit.py` | A scikit-learn cross-validator that holds out both stations **and** time blocks, to avoid leakage |
| `utils/data_loader.py`, `preprocessing.py` | Loading gauge, meteorological and raster data; nearest-neighbour joins |
| `utils/model.py`, `analysis.py`, `plots.py`, `helpers.py` | Training loops, prediction functions, plots (uses `cartopy`) |

## How it feeds JalMaji

`jalmaji/models/streamflow.py` is a compact, lighter production version of the QRF approach: a 7-day quantile (P10/P50/P90) gradient-boosting model with lagged flow, rain and seasonality. Its median forecast is converted to a crisis level with the alert (DOE) and crisis (DCR) thresholds used by `jalmaji/allocation.py`.

## Running

The notebooks expect gauge and meteorological data in a local `data/` folder (paths are relative). They are not bundled because of size and licensing. Install `geopandas`, `rioxarray`, `xarray`, `cartopy`, `scikit-learn` and `lightgbm` to run them.
