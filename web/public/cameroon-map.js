// A schematic map of Cameroon drawn as SVG: simplified outline, Lake Chad and the main rivers.
// Deliberately approximate (a few dozen points), so it loads instantly on slow connections and needs no tile server.
export const BOUNDS = { lonMin: 8.3, lonMax: 16.4, latMin: 1.5, latMax: 13.4, k: 40, pad: 8 };
export const proj = (lon, lat) => [(lon - BOUNDS.lonMin) * BOUNDS.k + BOUNDS.pad, (BOUNDS.latMax - lat) * BOUNDS.k + BOUNDS.pad];
export const SIZE = [(BOUNDS.lonMax - BOUNDS.lonMin) * BOUNDS.k + 2 * BOUNDS.pad, (BOUNDS.latMax - BOUNDS.latMin) * BOUNDS.k + 2 * BOUNDS.pad];

const OUTLINE = [
  [9.8, 2.3], [9.85, 2.95], [9.7, 3.55], [9.55, 3.85], [9.2, 3.95], [8.85, 4.25], [8.55, 4.55], [8.6, 4.9], [8.85, 5.35], [9.4, 5.95],
  [9.8, 6.3], [10.2, 6.85], [10.6, 7.05], [11.1, 6.55], [11.55, 6.95], [11.85, 7.25], [12.05, 7.7], [12.2, 8.4], [12.75, 8.75], [13.15, 9.5],
  [13.25, 10.1], [13.55, 10.6], [13.75, 11.0], [14.1, 11.25], [14.2, 11.7], [14.05, 12.2], [14.15, 12.6], [14.1, 13.05], [14.5, 13.08],
  [14.65, 12.75], [14.95, 12.25], [15.05, 11.8], [15.15, 10.95], [15.4, 10.4], [15.6, 10.05], [14.9, 10.0], [14.2, 9.95], [13.95, 9.6],
  [14.35, 9.1], [14.8, 8.7], [15.55, 7.8], [15.45, 7.4], [15.1, 7.0], [14.75, 6.3], [14.55, 5.9], [14.6, 5.2], [14.65, 4.65], [15.05, 4.2],
  [15.45, 3.6], [16.1, 2.95], [16.2, 2.25], [16.05, 1.7], [15.3, 1.95], [14.5, 2.15], [13.3, 2.2], [12.4, 2.25], [11.35, 2.2], [10.3, 2.2],
];
const LAKE = [[14.15, 13.05], [14.45, 13.3], [14.85, 13.25], [14.95, 12.95], [14.7, 12.75], [14.4, 12.85]];
const RIVERS = {
  Sanaga: [[13.6, 5.9], [12.8, 5.4], [12.0, 4.6], [11.3, 4.25], [10.6, 4.0], [10.15, 3.8], [9.75, 3.55]],
  Wouri: [[10.1, 5.0], [9.9, 4.5], [9.75, 4.1], [9.65, 3.95]],
  Nyong: [[13.0, 3.9], [12.2, 3.6], [11.5, 3.5], [10.8, 3.4], [10.2, 3.3], [9.9, 3.25]],
  Benue: [[13.75, 9.05], [13.4, 9.3], [12.8, 9.4], [12.25, 9.2]],
  Logone: [[15.6, 9.95], [15.25, 10.4], [15.1, 11.0], [15.05, 11.6], [15.03, 12.1], [14.85, 12.7]],
};
const path = (pts, close) => pts.map(([lo, la], i) => `${i ? 'L' : 'M'}${proj(lo, la).map((v) => v.toFixed(1)).join(' ')}`).join(' ') + (close ? 'Z' : '');

export function baseMap(labels) {
  const [W, H] = SIZE;
  const grat = [];
  for (let lat = 2; lat <= 13; lat += 2) { const [, y] = proj(0, lat); grat.push(`<line class="grat" x1="0" x2="${W}" y1="${y}" y2="${y}"/><text class="lbl" x="${W - 4}" y="${y - 3}" text-anchor="end" opacity=".6">${lat}°N</text>`); }
  const txt = (lon, lat, s, cls = 'lbl big') => { const [x, y] = proj(lon, lat); return `<text class="${cls}" x="${x}" y="${y}">${s}</text>`; };
  return { W, H, svg: `${grat.join('')}<path class="land" d="${path(OUTLINE, true)}"/><path class="lake" d="${path(LAKE, true)}"/>
    ${Object.values(RIVERS).map((r) => `<path class="river" d="${path(r)}"/>`).join('')}
    ${txt(8.45, 2.9, labels.gulf)}${txt(9.3, 8.4, labels.nigeria)}${txt(15.55, 12.4, labels.chad)}${txt(15.2, 5.4, labels.car)}${txt(11.6, 1.8, labels.south)}` };
}
