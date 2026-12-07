// The JalMaji Command theatre: Cameroon in 3D, with the swarm flying over it.
// Relief: Copernicus DEM (Open-Meteo elevation API). Rivers: OpenStreetMap. Border: Natural Earth.
// Drones, beacons and effects are drawn here; the simulation that moves them lives in command.js.
// Scale: 1 unit = 10 km on the ground. Relief is exaggerated and drones are not to scale, so they can be seen.
import * as THREE from '/vendor/three/three.module.js';
import { feature } from '/vendor/topojson/index.js';

const LAT0 = 7.5, LON0 = 12.25, KX = (111.32 * Math.cos(LAT0 * Math.PI / 180)) / 10, KZ = 11.132;
const EX = 0.0032;        // relief exaggeration: units per metre of elevation
const ALT = 1.6 / 120;    // drone altitude: 120 m above ground is drawn 1.6 units up
export const COLORS = { scout: 0x7fe3ef, sampler: 0xffd27a, courier: 0x6ee7a0, relay: 0xc4a5ff };
export const LEVEL = { safe: 0x3fbf7f, caution: 0xe0b03c, boil: 0xf08c3a, unsafe: 0xe5484d, unknown: 0x9aa7a9 };
const xz = (lat, lon) => [(lon - LON0) * KX, (LAT0 - lat) * KZ];

export async function mountTheatre(canvas, labelsEl, { terrain, rivers, onPick, calm = false } = {}) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); } catch { return null; }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050f12);
  scene.fog = new THREE.Fog(0x050f12, 170, 380);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  scene.add(new THREE.HemisphereLight(0xcfeff3, 0x0b1a1d, 0.9));
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.6); sun.position.set(-60, 90, -40); scene.add(sun);

  // ---------------------------------------------------------------- relief
  const T = terrain;
  const g = (i, j) => T.elevation[Math.max(0, Math.min(T.rows - 1, i)) * T.cols + Math.max(0, Math.min(T.cols - 1, j))];
  const cr = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  function elev(lat, lon) {   // bicubic (Catmull-Rom) between the DEM samples
    if (!T) return 300;
    const fi = (T.lat1 - lat) / T.step, fj = (lon - T.lon0) / T.step, i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j;
    const row = (ii) => cr(g(ii, j - 1), g(ii, j), g(ii, j + 1), g(ii, j + 2), v);
    return Math.max(0, cr(row(i - 1), row(i), row(i + 1), row(i + 2), u));
  }
  const ground = (lat, lon) => { const e = elev(lat, lon); return e <= 2 ? -0.35 : e * EX; };
  const lat0 = T ? T.lat0 : 1.5, lat1 = T ? T.lat1 : 13.5, lon0 = T ? T.lon0 : 8, lon1 = T ? T.lon1 : 16.5;
  const [xa, za] = xz(lat1, lon0), [xb, zb] = xz(lat0, lon1), W = xb - xa, Dp = zb - za;

  // Cameroon mask and border (Natural Earth 1:50m)
  const topo = await (await fetch('/vendor/world/countries-50m.json')).json();
  const cmr = feature(topo, topo.objects.countries).features.find((f) => f.id === '120');
  const polys = cmr ? (cmr.geometry.type === 'Polygon' ? [cmr.geometry.coordinates] : cmr.geometry.coordinates) : [];

  // paint the ground: hypsometric tint + hillshade + rivers + border, into one texture
  const TW = 900, TH = Math.round(TW * Dp / W);
  const tex = document.createElement('canvas'); tex.width = TW; tex.height = TH;
  const c2 = tex.getContext('2d');
  const px = (lon) => ((lon - lon0) / (lon1 - lon0)) * TW, py = (lat) => ((lat1 - lat) / (lat1 - lat0)) * TH;
  const mask = document.createElement('canvas'); mask.width = TW; mask.height = TH;
  const mc = mask.getContext('2d'); mc.fillStyle = '#fff'; mc.beginPath();
  for (const poly of polys) for (const ring of poly) ring.forEach(([lo, la], k) => (k ? mc.lineTo(px(lo), py(la)) : mc.moveTo(px(lo), py(la))));
  mc.fill('evenodd');
  const md = mc.getImageData(0, 0, TW, TH).data;
  const E = new Float32Array(TW * TH);
  for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) E[y * TW + x] = elev(lat1 - (y / TH) * (lat1 - lat0), lon0 + (x / TW) * (lon1 - lon0));
  const RAMP = [[0, [36, 92, 72]], [250, [52, 110, 74]], [600, [104, 122, 64]], [1000, [150, 124, 66]], [1500, [176, 140, 92]], [2500, [214, 196, 168]]];
  const ramp = (e) => { for (let k = 1; k < RAMP.length; k++) if (e <= RAMP[k][0]) { const [a, ca] = RAMP[k - 1], [b, cb] = RAMP[k], f = (e - a) / (b - a); return ca.map((c, i) => c + (cb[i] - c) * f); } return RAMP.at(-1)[1]; };
  const img = c2.createImageData(TW, TH), d = img.data, cell = ((lon1 - lon0) / TW) * 111000;
  for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
    const k = y * TW + x, e = E[k], o = k * 4;
    if (e <= 2) { d[o] = 8; d[o + 1] = 44; d[o + 2] = 58; d[o + 3] = 255; continue; }
    const ex = (E[k + (x < TW - 1 ? 1 : 0)] - E[k - (x > 0 ? 1 : 0)]) / (2 * cell), ey = (E[k + (y < TH - 1 ? TW : 0)] - E[k - (y > 0 ? TW : 0)]) / (2 * cell);
    const shade = Math.max(0.55, Math.min(1.35, 1 + (-ex * 0.7 + ey * 0.7) * 9));
    let [r, gg, b] = ramp(e).map((c) => c * shade);
    if (!md[o + 3]) { const l = (r + gg + b) / 3; r = l * 0.42 + 6; gg = l * 0.46 + 10; b = l * 0.5 + 14; }   // outside Cameroon: dim
    d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255;
  }
  c2.putImageData(img, 0, 0);
  c2.strokeStyle = 'rgba(127,227,239,.07)'; c2.lineWidth = 1;
  for (let lo = Math.ceil(lon0); lo <= lon1; lo++) { c2.beginPath(); c2.moveTo(px(lo), 0); c2.lineTo(px(lo), TH); c2.stroke(); }
  for (let la = Math.ceil(lat0); la <= lat1; la++) { c2.beginPath(); c2.moveTo(0, py(la)); c2.lineTo(TW, py(la)); c2.stroke(); }
  if (rivers?.lines) {
    c2.lineCap = 'round'; c2.lineJoin = 'round';
    for (const pass of [[5, 'rgba(79,209,227,.18)'], [1.7, '#5fd6e6']]) {
      c2.lineWidth = pass[0]; c2.strokeStyle = pass[1];
      for (const l of rivers.lines) { c2.beginPath(); l.pts.forEach(([lo, la], k) => (k ? c2.lineTo(px(lo), py(la)) : c2.moveTo(px(lo), py(la)))); c2.stroke(); }
    }
  }
  c2.lineWidth = 2.2; c2.strokeStyle = 'rgba(255,236,200,.75)'; c2.setLineDash([7, 4]);
  for (const poly of polys) for (const ring of poly) { c2.beginPath(); ring.forEach(([lo, la], k) => (k ? c2.lineTo(px(lo), py(la)) : c2.moveTo(px(lo), py(la)))); c2.stroke(); }
  c2.setLineDash([]);
