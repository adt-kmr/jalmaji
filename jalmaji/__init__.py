"""JalMaji — water-quality intelligence for Cameroon and Africa.

"Jal" (Hindi/Sanskrit) and "Maji" (Swahili) both mean *water*.

The package is organised as:

- ``jalmaji.features``  spectral (Landsat / Sentinel-2) and climate (TerraClimate) indices
- ``jalmaji.wqi``       a transparent Water Quality Index (0-100) from lab or field readings
- ``jalmaji.models``    water-quality regression, sensor anomaly detection, WQI forecasting, streamflow quantiles
- ``jalmaji.risk``      the explainable JalMaji Safety Score used for community alerts
- ``jalmaji.allocation`` crisis-aware water allocation (quota + incentive game)
- ``jalmaji.data``      the Cameroon site registry and demo-data generator
"""

__version__ = "0.1.0"
