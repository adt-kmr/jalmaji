"""105 European river monitoring points.

Geography rule: EU member states + UK + Norway + Switzerland + Iceland +
Balkans (Serbia, Bosnia, N. Macedonia, Kosovo, Albania, Montenegro) +
Ukraine + Moldova.  Nothing east of the Urals, nothing outside Europe.

Each entry exposes a `city` field (= unique key used by the ERA5/ECMWF
fetchers) so no changes are needed to the fetcher logic — they just
iterate the list and use city/lat/lon/country.

Bounding box validation: all points satisfy lat ∈ [35, 71], lon ∈ [-25, 45].
"""

from __future__ import annotations

