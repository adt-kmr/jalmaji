// A stand-in for the public APIs, so tests run offline and give the same answer every time.
// Shapes follow the real responses (Open-Meteo, GloFAS, World Bank, WHO GHO, WHO DON, GDACS, GeoNames).
const D = 86400e3;
const iso = (d) => d.toISOString().slice(0, 10);
const days = (a, b) => { const out = []; for (let t = Date.parse(a); t <= Date.parse(b); t += D) out.push(iso(new Date(t))); return out; };

export const TODAY = new Date('2026-12-07T09:00:00Z');

export function fakeFetch({ rain = 2, outbreak = true, calls = [], calm = true } = {}) {
  return async (url, init = {}) => {
    const u = new URL(url), q = (k) => u.searchParams.get(k);
    calls.push(u.host);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    const t0 = new Date(Date.UTC(2026, 11, 7));
    if (u.host === 'archive-api.open-meteo.com') {
      const time = days(q('start_date'), q('end_date')), n = time.length, vars = q('daily').split(',');
      const v = { precipitation_sum: rain, et0_fao_evapotranspiration: 4, temperature_2m_max: 30, temperature_2m_min: 21, wind_speed_10m_mean: 8, soil_moisture_0_to_100cm_mean: 0.25 };
      return json({ daily: Object.fromEntries([['time', time], ...vars.map((k) => [k, Array(n).fill(v[k])])]) });
    }
    if (u.host === 'api.open-meteo.com' && u.pathname.endsWith('/elevation')) return json({ elevation: q('latitude').split(',').map((_, i) => 200 + (i % 7) * 100) });
    if (u.host === 'api.open-meteo.com' && q('current')) {
      const one = { current: { time: '2026-12-07T09:00', temperature_2m: 29, wind_speed_10m: 3, wind_gusts_10m: calm ? 6 : 15, precipitation: 0, weather_code: 1, visibility: 20000, cloud_cover: 20 },
        hourly: { wind_gusts_10m: [6, 7, 7, 6, 5, 5], precipitation_probability: [5, 5, 5, 5, 5, 5] } };
      const n = q('latitude').split(',').length; return json(n > 1 ? Array.from({ length: n }, () => one) : one);
    }
    if (u.host === 'api.open-meteo.com') {
      const time = days(iso(new Date(t0 - 14 * D)), iso(new Date(+t0 + 15 * D)));
      return json({ daily: { time, precipitation_sum: time.map((t) => (t > iso(t0) ? rain * 3 : rain)), temperature_2m_max: time.map(() => 30), temperature_2m_min: time.map(() => 21) } });
    }
    if (u.host === 'ensemble-api.open-meteo.com') {
      const time = days(iso(t0), iso(new Date(+t0 + 15 * D))), daily = { time, precipitation_sum: time.map(() => rain * 3) };
      for (let m = 1; m <= 30; m++) daily[`precipitation_sum_member${String(m).padStart(2, '0')}`] = time.map(() => rain * (m / 10));
      return json({ daily });
    }
    if (u.host === 'flood-api.open-meteo.com') {
      if (q('start_date')) { const time = days(q('start_date'), q('end_date')); return json({ daily: { time, river_discharge: time.map((_, i) => 100 + 50 * Math.sin(i / 58)) } }); }
      const time = days(iso(new Date(t0 - 3 * D)), iso(new Date(+t0 + 29 * D))), f = (k) => time.map(() => k);
      return json({ daily: { time, river_discharge: f(120), river_discharge_p25: f(110), river_discharge_median: f(120), river_discharge_p75: f(130), river_discharge_max: f(140) } });
    }
    if (u.host === 'api.worldbank.org') return json([{}, [{ countryiso3code: 'CMR', value: 45.5, date: '2022' }, { countryiso3code: 'ZAF', value: 78, date: '2022' }]]);
    if (u.host === 'ghoapi.azureedge.net') return json({ value: [{ TimeDim: 2023, NumericValue: 2000 }] });
    if (u.host === 'www.who.int') return json({ value: outbreak ? [{ Title: 'Cholera - Cameroon', PublicationDateAndTime: '2026-11-20T10:00:00Z', UrlName: '2026-DON999' }] : [] });
    if (u.host === 'www.gdacs.org') return json({ features: [{ geometry: { coordinates: [9.9, 4.3] }, properties: { name: 'Flood in Cameroon', alertlevel: 'Orange', country: 'Cameroon', fromdate: '2026-12-01' } }] });
    if (u.host === 'geocoding-api.open-meteo.com') return json({ results: [{ name: q('name'), country_code: 'CM', country: 'Cameroon', latitude: 4.05, longitude: 9.7, population: 2446945 }] });
    if (init.method === 'POST') return json({ elements: [{ id: 1, lat: 4.051, lon: 9.701, tags: { amenity: 'drinking_water', name: 'Tap' } }] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
}
