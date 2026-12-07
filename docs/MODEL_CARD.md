# Model card: JalMaji models

## 1. Water-chemistry regressor (`jalmaji.models.WaterQualityModel`)

| | |
|---|---|
| **Task** | Estimate total alkalinity (mg/L), electrical conductance (µS/cm) and dissolved reactive phosphorus (µg/L) at a river point from satellite and climate data |
| **Algorithm** | XGBoost regressor per target, trained on `log1p(target)`. scikit-learn HistGradientBoosting is the fallback. |
| **Hyperparameters** | 700 trees, learning rate 0.03, max depth 6, min child weight 5, subsample 0.8, colsample 0.75, α 0.1, λ 1.5 |
| **Inputs (23)** | Landsat blue, NIR, SWIR1; TerraClimate pet, ppt, q, soil, tmax, tmin, ws; 13 engineered indices (NDMI, MNDWI, NDTI, NDSSI, chlorophyll proxy, red/blue ratio, NDVI, water balance, water deficit, temperature range, runoff ratio, soil-wash, rain vs. vegetation) |
| **Training data** | EY AI & Data Challenge: 9,319 samples from 162 South African river stations, 2011–2015 |
| **Validation** | `GroupKFold(5)` grouped by location (lat/lon): test rivers are never seen in training |
| **Artifacts** | `models/water_quality.joblib` (rebuilt with `scripts/train_water_quality.py`), `models/water_quality.metrics.json` |

### Metrics (out-of-location CV)

| Target | R² (log) | R² | RMSE |
|---|---|---|---|
| Alkalinity | 0.263 | 0.211 | 66.3 mg/L |
| Conductivity | 0.218 | 0.200 | 305.8 µS/cm |
| Phosphorus | 0.053 | −0.034 | 51.8 µg/L |

A regularisation sweep (deeper/shallower trees, stronger L1/L2, fewer features) did not beat these defaults under grouped CV. Random K-fold gives much higher numbers, but those numbers are inflated by leakage between samples of the same river and are **not** reported.

### Most important features

Temperature range, soil moisture, soil-wash, turbidity (NDTI) and water (MNDWI) indices, and runoff. This is physically plausible: dissolved solids follow run-off and evaporation.

### Intended use

Screening and **prioritising** water points for field testing where no lab data exists, and showing trends. It is one 22%-weighted input to the Safety Score.

### Not intended for

Declaring water safe to drink. The model cannot see pathogens. It is not a substitute for regulatory compliance testing.

### Known limitations

- **Geographic transfer.** The model was trained on South African rivers. Transfer to Cameroon's tropical, humic and estuarine waters is **not validated**; re-training on local samples is the first pilot milestone.
- **Clouds.** Wet-season cloud cover reduces usable imagery; the climate-only features are a fallback.
- **Resolution.** At 30 m pixels, narrow streams mix with their banks.
- **Phosphorus** is close to unpredictable from these features.

## 2. Water Quality Index (`jalmaji.wqi`)

A deterministic weighted index (no learning). Weights: E. coli 0.30, turbidity 0.15, pH 0.10, nitrate 0.10, conductivity 0.09, phosphorus 0.09, free chlorine 0.08, alkalinity 0.05, DO 0.04. Any E. coli caps the index at 45. Sub-index ranges follow WHO drinking-water guidance.

## 3. Safety Score (`jalmaji.risk`)

A rule-guarded weighted fusion of six risk signals (see PROJECT_BRIEF §5.3). Hard rules:

- any E. coli → at least *boil*;
- E. coli ≥ 100 CFU/100 mL, or E. coli with ≥ 5 nearby cases → *unsafe*;
- no microbiology test → never *safe* (Field Kit).

Confidence falls when signals are missing or the last test is old.

## 4. Anomaly detector (`jalmaji.models.SensorAnomalyDetector`)

An IsolationForest per site on standardised readings, with 5% contamination by default. It returns a flag, a score, and the most deviating parameter. It needs at least 6 historical readings. It catches unusual *combinations*, not only threshold breaches. The flip side is that a site with polluted history learns pollution as "normal", which is why the WQI and the hard rules still apply.

## 5. WQI forecaster (`jalmaji.models.WQIForecaster`)

Direct multi-horizon quantile gradient boosting (P10/P50/P90) at 1, 7, 14 and 30 days. Features are WQI lags, a 7-day rolling mean, 7- and 30-day rain totals, and day-of-year seasonality.

| Horizon | MAE | P10–P90 coverage (target 0.80) |
|---|---|---|
| 1 d | 5.4 | 0.70 |
| 7 d | 7.0 | 0.65 |
| 14 d | 7.1 | 0.67 |
| 30 d | 7.5 | 0.63 |

These results are on **synthetic** pilot series, so they show the pipeline works, not field skill. The intervals are under-dispersed; conformal calibration is planned.

## 6. Streamflow model (`jalmaji.models.StreamflowQuantileModel`)

A quantile GBM giving flow 7 days ahead from lagged flow, rain and seasonality. The output is mapped to crisis levels with the alert (DOE) and crisis (DCR) thresholds and used by the allocation game. The research version, with spatio-temporal splits and feature selection, is in `research/02_streamflow_forecasting`.

## Ethical considerations

- No personal data is used for training. Health inputs are district aggregates only.
- Errors are asymmetric: a false "safe" is far worse than a false "boil". The thresholds and rules are tuned conservatively on purpose.
- Every user-facing score carries a disclaimer and a confidence level.
