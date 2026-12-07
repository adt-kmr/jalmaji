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
