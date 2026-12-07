// Illustrated scenes for the six pilot basins, drawn as inline SVG: a few kilobytes each, crisp at any size,
// no photo licences, and animated with CSS (shimmering water, gliding pirogues, drifting birds).
// Every scene is a 400×220 viewBox; ids are prefixed so several scenes can live on one page.

const f = (n) => Math.round(n * 10) / 10;

// ---------- small reusable silhouettes ----------
const palm = (x, y, s = 1, c = '#16282b') => {
  const fr = [[-34, -6], [-26, -20], [-8, -26], [14, -24], [30, -12], [34, 2]]
    .map(([dx, dy]) => `<path d="M${x} ${y - 70 * s} q${f(dx * s * .5)} ${f((dy - 14) * s)} ${f(dx * s)} ${f((dy + 8) * s)}" stroke="${c}" stroke-width="${f(3.2 * s)}" fill="none" stroke-linecap="round"/>`).join('');
  return `<g><path d="M${x} ${y} q${f(6 * s)} ${f(-36 * s)} 0 ${f(-70 * s)}" stroke="${c}" stroke-width="${f(3.6 * s)}" fill="none" stroke-linecap="round"/>${fr}</g>`;
};
const acacia = (x, y, s = 1, c = '#3b2a1e') => `<g fill="${c}"><path d="M${x} ${y} l${f(-1.6 * s)} ${f(-30 * s)} l${f(-12 * s)} ${f(-10 * s)} m${f(12 * s)} ${f(10 * s)} l${f(12 * s)} ${f(-12 * s)}" stroke="${c}" stroke-width="${f(2.6 * s)}" fill="none" stroke-linecap="round"/>
  <ellipse cx="${x}" cy="${f(y - 44 * s)}" rx="${f(34 * s)}" ry="${f(7 * s)}"/><ellipse cx="${f(x - 12 * s)}" cy="${f(y - 48 * s)}" rx="${f(18 * s)}" ry="${f(5 * s)}"/><ellipse cx="${f(x + 14 * s)}" cy="${f(y - 47 * s)}" rx="${f(16 * s)}" ry="${f(5 * s)}"/></g>`;
const canopy = (x, y, s, c) => `<g fill="${c}"><circle cx="${x}" cy="${y}" r="${f(16 * s)}"/><circle cx="${f(x - 14 * s)}" cy="${f(y + 6 * s)}" r="${f(12 * s)}"/><circle cx="${f(x + 15 * s)}" cy="${f(y + 5 * s)}" r="${f(13 * s)}"/><circle cx="${f(x + 4 * s)}" cy="${f(y - 10 * s)}" r="${f(11 * s)}"/><rect x="${f(x - 1.5 * s)}" y="${y}" width="${f(3 * s)}" height="${f(40 * s)}"/></g>`;
const cow = (x, y, s = 1, c = '#2a1d14') => `<g fill="${c}" transform="translate(${x} ${y}) scale(${s})"><path d="M0 0 h20 q4 0 5 -4 l4 -3 l1 3 q-1 4 -3 6 v8 h-2 v-6 h-14 v6 h-2 v-7 q-4 -1 -4 -3z"/><path d="M27 -7 q4 -5 9 -4 M28 -7 q-3 -5 -7 -5" stroke="${c}" stroke-width="1.2" fill="none"/></g>`;
const boat = (x, y, s = 1, c = '#16282b', cls = 'glide') => `<g class="${cls}"><g transform="translate(${x} ${y}) scale(${s})" fill="${c}"><path d="M-22 0 q22 9 44 0 q-3 4 -10 6 h-24 q-7 -2 -10 -6z"/><circle cx="2" cy="-14" r="3.2"/><path d="M0 -11 l-2 11 h5 l-1 -11z"/><path d="M4 -9 l14 16" stroke="${c}" stroke-width="1.6"/></g></g>`;
const birds = (x, y, c = '#16282b') => `<g class="flap" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round"><path d="M${x} ${y} q4 -4 8 0 q4 -4 8 0"/><path d="M${x + 22} ${y - 8} q3 -3 6 0 q3 -3 6 0"/><path d="M${x + 12} ${y + 10} q3 -3 6 0 q3 -3 6 0"/></g>`;
const shimmer = (y0, y1, n, color = '#fff', seed = 1) => {
  let out = '';
  for (let i = 0; i < n; i++) {
    const r = (Math.sin(seed * 97 + i * 31.7) + 1) / 2, r2 = (Math.sin(seed * 13 + i * 7.3) + 1) / 2;
    const y = f(y0 + (y1 - y0) * (i / n)), x = f(20 + r * 340), w = f(14 + r2 * 46);
    out += `<path class="sh" style="animation-delay:${f(-r * 4)}s" d="M${x} ${y} h${w}" stroke="${color}" stroke-width="${f(1 + r2 * 1.4)}" stroke-linecap="round"/>`;
  }
  return `<g opacity=".7">${out}</g>`;
};
const sky = (id, stops) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const glow = (id, c) => `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity=".95"/><stop offset=".35" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
const wrap = (id, defs, body, label) => `<svg viewBox="0 0 400 220" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${label}" class="scene"><defs>${defs}</defs>${body}</svg>`;

// ---------- the six basins ----------
const SCENES = {
  // Douala: estuary city at sunset, port cranes, mangroves and a pirogue on the Wouri
  Wouri: (p) => wrap(p, sky(`${p}s`, [[0, '#2b2350'], [.45, '#c8553d'], [.75, '#f2a541'], [1, '#f7d08a']]) + sky(`${p}w`, [[0, '#d9844a'], [1, '#1f3a4d']]) + glow(`${p}g`, '#ffd27a'), `
    <rect width="400" height="220" fill="url(#${p}s)"/><circle cx="290" cy="112" r="70" fill="url(#${p}g)"/><circle cx="290" cy="112" r="22" fill="#ffe3a3"/>
    ${birds(70, 50, '#2b2350')}
    <g fill="#3a2440" opacity=".85">
      <rect x="18" y="92" width="16" height="40"/><rect x="38" y="78" width="12" height="54"/><rect x="54" y="98" width="22" height="34"/><rect x="80" y="70" width="10" height="62"/><rect x="94" y="88" width="18" height="44"/><rect x="116" y="100" width="26" height="32"/><rect x="146" y="84" width="12" height="48"/><rect x="162" y="96" width="20" height="36"/>
      <path d="M200 132 v-58 h4 v58z M204 76 h46 v3 h-46z M246 79 v18" stroke="#3a2440" stroke-width="2"/><path d="M232 132 v-44 h3 v44z M235 90 h34 v3 h-34z M266 93 v14" stroke="#3a2440" stroke-width="2"/>
      <rect x="330" y="104" width="40" height="28" rx="2"/><rect x="336" y="96" width="10" height="8"/>
    </g>
    <rect y="130" width="400" height="90" fill="url(#${p}w)"/>
    <path d="M290 132 l-14 88 h28z" fill="#ffd27a" opacity=".35"/>
    ${shimmer(140, 210, 14, '#ffe3a3', 2)}
    <path d="M0 150 q30 -14 60 -4 q20 6 40 -2 v20 h-100z" fill="#1d2b22"/><path d="M330 160 q30 -12 70 -6 v30 h-70z" fill="#1d2b22"/>
    ${boat(170, 176, 1.15, '#1a1420')}`, 'Douala and the Wouri estuary at sunset'),

  // Sanaga at Edéa: falls and rapids, green hills, hydropower pylons
  Sanaga: (p) => wrap(p, sky(`${p}s`, [[0, '#7cc6d6'], [.6, '#cfe9e4'], [1, '#f4ecd2']]) + sky(`${p}w`, [[0, '#2f8f86'], [1, '#0b4f5c']]) + sky(`${p}f`, [[0, '#ffffff'], [1, '#bfe6e8']]), `
    <rect width="400" height="220" fill="url(#${p}s)"/><circle cx="80" cy="46" r="18" fill="#fff4cf"/>
    <path d="M0 96 q70 -40 140 -14 t140 -10 t120 6 v60 h-400z" fill="#6fae7c"/><path d="M0 118 q90 -30 180 -6 t220 -6 v50 h-400z" fill="#3f8a5b"/>
    <g stroke="#2a4a40" stroke-width="1.6" fill="none"><path d="M300 104 l8 -40 l8 40 M302 80 h12 M304 72 h8"/><path d="M350 108 l7 -34 l7 34 M352 88 h10"/><path d="M316 70 q20 6 41 8" stroke-width=".9"/></g>
    <path d="M0 150 q100 -14 200 -10 t200 4 v76 h-400z" fill="url(#${p}w)"/>
    <g fill="#55473a"><path d="M120 140 q10 -10 22 -4 l6 10 h-34z"/><path d="M210 136 q14 -12 28 -2 l4 12 h-36z"/><path d="M168 146 q8 -8 18 -2 l2 6 h-22z"/></g>
    <g class="fall" fill="url(#${p}f)"><path d="M140 138 q8 14 6 34 h20 q-4 -18 4 -34z" opacity=".9"/><path d="M186 134 q10 16 6 40 h22 q-2 -22 6 -40z" opacity=".85"/></g>
    <g fill="#fff" opacity=".8" class="spray"><circle cx="156" cy="176" r="6"/><circle cx="168" cy="178" r="5"/><circle cx="200" cy="178" r="7"/><circle cx="214" cy="176" r="5"/></g>
    ${shimmer(180, 214, 10, '#d8f3f0', 5)}
    ${canopy(30, 124, .9, '#2c6b45')}${canopy(372, 128, 1, '#2c6b45')}`, 'The Sanaga river falls at Edéa'),

  // Nyong & Yaoundé: rainforest canopy, morning mist, the seven hills, a winding river
  Nyong: (p) => wrap(p, sky(`${p}s`, [[0, '#cfe6d8'], [1, '#f2f0de']]) + sky(`${p}w`, [[0, '#6fb3b0'], [1, '#2d6e73']]) + sky(`${p}m`, [[0, '#ffffff'], [1, '#ffffff00']]), `
    <rect width="400" height="220" fill="url(#${p}s)"/>
    <path d="M0 90 q30 -26 60 -6 q30 -30 64 -4 q30 -24 60 -2 q34 -28 66 0 q30 -26 62 -2 q30 -22 88 0 v40 h-400z" fill="#9cc4a8"/>
    <rect y="92" width="400" height="22" fill="url(#${p}m)" opacity=".75" class="mist"/>
    ${[20, 70, 120, 170, 230, 290, 350, 395].map((x, i) => canopy(x, 118 + (i % 3) * 4, 1.25, i % 2 ? '#2e6b48' : '#3d7d55')).join('')}
    <path d="M0 220 v-56 q60 -6 110 8 q70 20 120 2 q60 -20 170 4 v42z" fill="#245a3d"/>
    <path class="river" d="M150 220 q40 -30 0 -52 q-30 -16 40 -26 q60 -8 120 4" stroke="url(#${p}w)" stroke-width="18" fill="none" stroke-linecap="round"/>
    <path d="M150 220 q40 -30 0 -52 q-30 -16 40 -26 q60 -8 120 4" stroke="#e6fbf7" stroke-width="2" fill="none" stroke-dasharray="6 14" class="flow"/>
    ${canopy(40, 168, 1.6, '#1d4a32')}${canopy(370, 172, 1.7, '#1d4a32')}${birds(250, 40, '#2e6b48')}`, 'Rainforest rivers of the Nyong near Yaoundé'),

  // Benue: savannah, flat-topped acacias, Lagdo reservoir and the Adamawa hills
  Benue: (p) => wrap(p, sky(`${p}s`, [[0, '#8fc7e3'], [.7, '#f6e3b4'], [1, '#f2c879']]) + sky(`${p}w`, [[0, '#4aa3b5'], [1, '#1f6a7a']]) + sky(`${p}g`, [[0, '#e3b45c'], [1, '#b9822f']]), `
    <rect width="400" height="220" fill="url(#${p}s)"/><circle cx="320" cy="44" r="20" fill="#fff6d8"/>
    <path d="M0 112 l40 -30 l30 18 l46 -38 l40 34 l36 -20 l44 30 l50 -26 l50 22 l64 -12 v40 h-400z" fill="#b48a5a" opacity=".7"/>
    <path d="M0 124 q100 -12 200 -4 t200 0 v20 h-400z" fill="#c89a55"/>
    <path d="M0 132 h400 v26 q-100 8 -200 2 t-200 2z" fill="url(#${p}w)"/>
    ${shimmer(136, 154, 8, '#e9fbff', 9)}
    <path d="M0 152 q100 -6 200 0 t200 -4 v72 h-400z" fill="url(#${p}g)"/>
    <g stroke="#8a5a22" stroke-width="1" opacity=".55">${Array.from({ length: 40 }, (_, i) => `<path d="M${f(5 + i * 10)} ${f(206 - (i % 3) * 6)} q2 -10 ${f(4 - (i % 2) * 8)} -16"/>`).join('')}</g>
    ${acacia(70, 168, 1.1)}${acacia(300, 176, 1.4)}${acacia(200, 160, .7)}${cow(120, 186, 1, '#3b2a1e')}${cow(150, 192, .9, '#5a3b22')}${birds(150, 40, '#3b2a1e')}`, 'Savannah and the Benue at Lagdo'),

  // Lake Chad: Sahel dusk, reeds, long-horned cattle and a shrinking lake
  'Lake Chad': (p) => wrap(p, sky(`${p}s`, [[0, '#3c3a6b'], [.45, '#b35d6a'], [.8, '#f0a66b'], [1, '#f7cf8f']]) + sky(`${p}w`, [[0, '#e8a07a'], [1, '#4a4a78']]) + glow(`${p}g`, '#ffcf8a'), `
    <rect width="400" height="220" fill="url(#${p}s)"/><circle cx="110" cy="118" r="60" fill="url(#${p}g)"/><circle cx="110" cy="118" r="18" fill="#ffe2b0"/>
    <path d="M0 122 q120 -10 220 -2 t180 -2 v14 h-400z" fill="#5b3a4a" opacity=".8"/>
    <rect y="132" width="400" height="40" fill="url(#${p}w)"/>
    <path d="M110 134 l-10 38 h20z" fill="#ffe2b0" opacity=".35"/>
    ${shimmer(138, 168, 10, '#ffe2b0', 4)}
    <path d="M0 168 q80 -8 170 2 q120 12 230 -6 v56 h-400z" fill="#c78a54"/>
    <g stroke="#3a2a22" stroke-width="1.4" stroke-linecap="round">${Array.from({ length: 26 }, (_, i) => `<path class="reed" style="animation-delay:${f(-i * .3)}s" d="M${f(240 + i * 6)} 174 q${f(-2 + (i % 3))} -18 ${f(-4 + (i % 4) * 2)} -${f(22 + (i % 5) * 5)}"/>`).join('')}</g>
    ${boat(80, 156, .9, '#2a1d2a')}${cow(40, 190, 1.2, '#2a1d14')}${cow(110, 196, 1.1, '#3a2418')}${cow(180, 192, 1, '#2a1d14')}${birds(260, 60, '#3c3a6b')}`, 'Sahel dusk on the shores of Lake Chad'),

  // Coast & highlands: Mount Cameroon, palms, and the Lobé falls pouring into the sea at Kribi
  other: (p) => wrap(p, sky(`${p}s`, [[0, '#5fb6d6'], [.7, '#bfe7ef'], [1, '#f8eed2']]) + sky(`${p}w`, [[0, '#1aa3b8'], [1, '#0b5f78']]) + sky(`${p}f`, [[0, '#ffffff'], [1, '#c6f0f5']]), `
    <rect width="400" height="220" fill="url(#${p}s)"/>
    <path d="M150 112 l70 -78 q10 -8 20 0 l80 78z" fill="#5c6f7d"/><path d="M212 44 q8 -10 18 -10 q10 0 16 10 l-8 6 l-8 -4 l-10 6z" fill="#f4f7fb"/>
    <path d="M0 112 q60 -20 120 -6 q60 -22 130 0 q70 -16 150 -2 v30 h-400z" fill="#4e8f63"/>
    <rect y="132" width="400" height="88" fill="url(#${p}w)"/>
    ${shimmer(150, 214, 12, '#e6fbff', 7)}
    <path d="M0 132 h120 q20 0 24 14 l10 30 q-60 10 -154 6z" fill="#e8d6a6"/>
    <path d="M60 108 h70 q14 0 16 14 l2 14 h-88z" fill="#5b4a3c"/>
    <g class="fall" fill="url(#${p}f)"><path d="M100 118 q6 16 4 36 h20 q-2 -18 6 -36z"/></g>
    <g fill="#fff" class="spray" opacity=".85"><circle cx="106" cy="156" r="6"/><circle cx="118" cy="158" r="7"/><circle cx="128" cy="155" r="5"/></g>
    ${palm(30, 170, 1.05)}${palm(176, 176, .8)}${palm(366, 150, 1.1)}
    <path d="M300 196 q30 -8 60 0" stroke="#fff" stroke-width="2" fill="none" class="wave"/>${birds(280, 70, '#3b5566')}`, 'Mount Cameroon, palms and the Lobé falls at Kribi'),
};

let uid = 0;
/** SVG markup for a basin key ('Wouri', 'Sanaga', 'Nyong', 'Benue', 'Lake Chad' or 'other'). */
export function scene(key) {
  const fn = SCENES[key] || SCENES.other;
  return fn(`sc${uid++}`);
}
export const SCENE_KEYS = Object.keys(SCENES);
