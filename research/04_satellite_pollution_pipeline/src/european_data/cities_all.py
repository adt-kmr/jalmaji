"""All 106 cities used for historical WQI data and GeoJSON export.

The original 30 European cities (cities.py) are kept unchanged and used
by the ERA5/ECMWF fetchers.  This file extends the set to 106 for the
historical data pipeline and the global map view.

region values: "europe" | "americas" | "asia" | "middle_east" | "africa" | "oceania"
"""

from __future__ import annotations

