"""Aquora — water-quality intelligence for Cameroon and Africa.

"Aqua" (water) + "aurora" (dawn): a new dawn for safe water.

The package is organised as:

- ``aquora.features``  spectral (Landsat / Sentinel-2) and climate (TerraClimate) indices
- ``aquora.wqi``       a transparent Water Quality Index (0-100) from lab or field readings
- ``aquora.models``    water-quality regression, sensor anomaly detection, WQI forecasting, streamflow quantiles
- ``aquora.risk``      the explainable Aquora Safety Score used for community alerts
- ``aquora.allocation`` crisis-aware water allocation (quota + incentive game)
- ``aquora.data``      the Cameroon site registry and demo-data generator
"""

__version__ = "0.1.0"
