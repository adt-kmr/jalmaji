// Offline country lookup (Natural Earth 1:50m via world-atlas), so "which country is this point in?"
// needs no network call and no third-party reverse-geocoder.
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
const iso = require('i18n-iso-countries');
let index;

function build() {
  const topo = require('world-atlas/countries-50m.json');
  index = feature(topo, topo.objects.countries).features.map((f) => {
    const polys = f.geometry ? (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) : [];
    const bb = [180, 90, -180, -90];
    for (const p of polys) for (const [x, y] of p[0]) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y); }
    return { id: f.id, iso3: iso.numericToAlpha3(f.id) || null, name: f.properties.name, polys, bb };
  });
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** { iso3, name } for the country containing (lat, lon), or null at sea. */
export function countryAt(lat, lon) {
  if (!index) build();
  for (const c of index) {
    if (lon < c.bb[0] || lon > c.bb[2] || lat < c.bb[1] || lat > c.bb[3]) continue;
    for (const p of c.polys) if (inRing(lon, lat, p[0]) && !p.slice(1).some((h) => inRing(lon, lat, h))) return { iso3: c.iso3, name: c.name };
  }
  return null;
}

export const countryName = (iso3, lang = 'en') => iso.getName(iso3, lang) || iso3;
export const alpha2 = (iso3) => iso.alpha3ToAlpha2(iso3);
export const numericOf = (iso3) => iso.alpha3ToNumeric(iso3) || null;

export function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2));
}
