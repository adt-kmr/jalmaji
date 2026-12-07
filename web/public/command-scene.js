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
  const map = new THREE.CanvasTexture(tex); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;

  const SEG_X = 180, SEG_Z = Math.round(SEG_X * Dp / W);
  const geo = new THREE.PlaneGeometry(W, Dp, SEG_X, SEG_Z); geo.rotateX(-Math.PI / 2); geo.translate(xa + W / 2, 0, za + Dp / 2);
  const pos = geo.attributes.position;
  const latOf = (z) => LAT0 - z / KZ, lonOf = (x) => LON0 + x / KX;
  for (let k = 0; k < pos.count; k++) pos.setY(k, ground(latOf(pos.getZ(k)), lonOf(pos.getX(k))));
  geo.computeVertexNormals();
  const land = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, roughness: 0.92, metalness: 0.02 }));
  scene.add(land);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(W, Dp), new THREE.MeshStandardMaterial({ color: 0x0a3a48, transparent: true, opacity: 0.78, roughness: 0.25, metalness: 0.3 }));
  sea.rotation.x = -Math.PI / 2; sea.position.set(xa + W / 2, -0.05, za + Dp / 2); scene.add(sea);
  // diorama sides: the tile floats over a grid, like a war-room table
  const skirt = new THREE.Group(), sideMat = new THREE.MeshStandardMaterial({ color: 0x0c2328, roughness: 0.8 });
  const edge = (pts) => {
    const v = []; for (let k = 0; k < pts.length - 1; k++) { const [x1, y1, z1] = pts[k], [x2, y2, z2] = pts[k + 1]; v.push(x1, y1, z1, x2, y2, z2, x1, -4, z1, x2, y2, z2, x2, -4, z2, x1, -4, z1); }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); gg.computeVertexNormals();
    skirt.add(new THREE.Mesh(gg, sideMat));
  };
  const N = 120, line = (f) => Array.from({ length: N + 1 }, (_, k) => f(k / N));
  edge(line((t) => { const x = xa + W * t, z = za; return [x, ground(latOf(z), lonOf(x)), z]; }));
  edge(line((t) => { const x = xa + W * t, z = zb; return [x, ground(latOf(z), lonOf(x)), z]; }));
  edge(line((t) => { const z = za + Dp * t, x = xa; return [x, ground(latOf(z), lonOf(x)), z]; }));
  edge(line((t) => { const z = za + Dp * t, x = xb; return [x, ground(latOf(z), lonOf(x)), z]; }));
  sideMat.side = THREE.DoubleSide; scene.add(skirt);
  const grid = new THREE.GridHelper(700, 70, 0x1b5560, 0x0e2e35); grid.position.y = -4.2; scene.add(grid);

  // ---------------------------------------------------------------- labels (HTML, crisp at any zoom)
  const labels = [];
  function label(html, cls, getPos) { const el = document.createElement('div'); el.className = `th-label ${cls}`; el.innerHTML = html; labelsEl.append(el); const L = { el, getPos, show: true }; labels.push(L); return L; }
  const v3 = new THREE.Vector3();
  function placeLabels() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    for (const L of labels) {
      if (!L.show) { L.el.style.opacity = 0; continue; }
      L.getPos(v3); const dist = v3.distanceTo(camera.position); v3.project(camera);
      const vis = v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1;
      L.el.style.opacity = vis ? (L.el.classList.contains('lb-drone') ? 1 : Math.max(0.25, Math.min(1, 220 / dist))) : 0;
      L.el.style.transform = `translate(${((v3.x + 1) / 2) * w}px, ${((1 - v3.y) / 2) * h}px)`;
    }
  }

  // ---------------------------------------------------------------- hubs and sites
  const pickables = [], hubs = new Map(), sites = new Map();
  const at = (lat, lon, up = 0) => { const [x, z] = xz(lat, lon); return new THREE.Vector3(x, ground(lat, lon) + up, z); };
  function addHub(h, { nofly = false, forward = false } = {}) {
    const grp = new THREE.Group(); grp.position.copy(at(h.lat, h.lon, 0.05));
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.3, 0.22, 6), new THREE.MeshStandardMaterial({ color: 0x14323a, roughness: 0.5, metalness: 0.4 }));
    const ringMat = new THREE.MeshBasicMaterial({ color: nofly ? 0xe5484d : forward ? 0xffd27a : 0x3fc1d6, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.38, 6), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.13;
    const hl = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.05, 6, 24), new THREE.MeshBasicMaterial({ color: 0xeaf6f6 })); hl.rotation.x = Math.PI / 2; hl.position.y = 0.14;
    grp.add(pad, ring, hl); scene.add(grp);
    const lb = label(`<b>${h.name}</b><small>${h.id}${nofly ? ' · NO-FLY' : forward ? ' · FWD' : ''}</small>`, `lb-hub${nofly ? ' nofly' : ''}`, (v) => v.copy(grp.position).setY(grp.position.y + 1.2));
    const rec = { grp, ring, ringMat, lb, flash: 0 }; hubs.set(h.id, rec);
    pad.userData.pick = { kind: 'hub', id: h.id }; pickables.push(pad);
    if (forward && !calm) { grp.scale.setScalar(0.01); rec.grow = 0; }
    return rec;
  }
  function addSite(s) {
    const grp = new THREE.Group(); grp.position.copy(at(s.lat, s.lon, 0.02));
    const col = LEVEL[s.level] || LEVEL.unknown;
    const beamMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.22, 7, 12, 1, true), beamMat); beam.position.y = 3.5;
    const discMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
    const disc = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.55, 32), discMat); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.06;
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.04, 6, 40), new THREE.MeshBasicMaterial({ color: 0xffffff })); crown.rotation.x = Math.PI / 2; crown.position.y = 0.1; crown.visible = false;
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 7, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 3.5; hit.userData.pick = { kind: 'site', id: s.id };
    grp.add(beam, disc, crown, hit); scene.add(grp); pickables.push(hit);
    const lb = label(`<b>${s.short}</b><small>${s.city}</small>`, 'lb-site', (v) => v.copy(grp.position).setY(grp.position.y + 7.4));
    const ripples = [0, 1, 2].map((k) => { const m = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), new THREE.MeshBasicMaterial({ color: 0x7fe3ef, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.y = 0.08; m.userData.phase = k / 3; grp.add(m); return m; });
    const scan = new THREE.Mesh(new THREE.RingGeometry(0.2, 3.2, 48, 1, 0, Math.PI / 3), new THREE.MeshBasicMaterial({ color: 0x7fe3ef, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    scan.rotation.x = -Math.PI / 2; scan.position.y = 0.1; grp.add(scan);
    const rec = { grp, beamMat, discMat, crown, lb, ripples, scan, rippling: 0, scanning: 0, pulse: 0 }; sites.set(s.id, rec);
    return rec;
  }
  function setLevel(id, level, verified = false) {
    const s = sites.get(id); if (!s) return;
    const col = new THREE.Color(LEVEL[level] || LEVEL.unknown);
    s.beamMat.color.copy(col); s.discMat.color.copy(col); s.crown.visible = verified; s.pulse = 1;
  }

  // ---------------------------------------------------------------- drones
  const drones = new Map();
  const metal = new THREE.MeshStandardMaterial({ color: 0x24363b, roughness: 0.35, metalness: 0.7 });
  const white = new THREE.MeshStandardMaterial({ color: 0xdfe9ea, roughness: 0.4, metalness: 0.2 });
  function makeDrone(type) {
    const grp = new THREE.Group(), col = COLORS[type];
    const accent = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.55, roughness: 0.4 });
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.2), white));
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), accent); nose.position.set(0.32, 0, 0); grp.add(nose);
    const rotors = [];
    if (type !== 'courier') {   // hybrid VTOL: a wing, two booms and four lift rotors
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 1.5), white); wing.position.set(0.02, 0.02, 0); grp.add(wing);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.04), accent); tail.position.set(-0.32, 0.1, 0); grp.add(tail);
      for (const zz of [-0.42, 0.42]) { const boom = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.04, 0.04), metal); boom.position.set(0, 0, zz); grp.add(boom);
        for (const xx of [-0.38, 0.38]) rotors.push([xx, 0.07, zz]); }
    } else {
      for (const a of [Math.PI / 4, -Math.PI / 4]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 0.05), metal); arm.rotation.y = a; grp.add(arm); }
      for (const [xx, zz] of [[0.34, 0.34], [0.34, -0.34], [-0.34, 0.34], [-0.34, -0.34]]) rotors.push([xx, 0.07, zz]);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.2), accent); box.position.y = -0.14; box.name = 'parcel'; grp.add(box);
    }
    const blades = rotors.map(([x, y, z]) => { const m = new THREE.Mesh(new THREE.CircleGeometry(0.17, 16), new THREE.MeshBasicMaterial({ color: 0xcfeff3, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); grp.add(m); const bar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.01, 0.03), metal); bar.position.set(x, y + 0.01, z); grp.add(bar); return bar; });
    const navL = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff3b3b })), navR = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), new THREE.MeshBasicMaterial({ color: 0x3bff7a }));
    navL.position.set(0, 0.03, type === 'courier' ? -0.4 : -0.76); navR.position.set(0, 0.03, type === 'courier' ? 0.4 : 0.76); grp.add(navL, navR);
    // extras: scout camera cone, sampler winch + canister, relay halo
    let cone = null, winch = null, can = null, halo = null;
    if (type === 'scout') { cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2, 24, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); cone.position.y = -1; grp.add(cone); }
    if (type === 'sampler') {
      winch = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: 0xffe9b0 }));
      can = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 10), accent); winch.visible = can.visible = false; grp.add(winch, can);
    }
    if (type === 'relay') { halo = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.025, 6, 40), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6 })); halo.rotation.x = Math.PI / 2; grp.add(halo); }
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); grp.add(hit);
    return { grp, blades, navL, navR, cone, winch, can, halo, hit, accent };
  }
  function addDrone(d, lat, lon) {
    const m = makeDrone(d.type); m.grp.position.copy(at(lat, lon, 0.25)); scene.add(m.grp);
    m.hit.userData.pick = { kind: 'drone', id: d.id }; pickables.push(m.hit);
    const TN = 260, tp = new Float32Array(TN * 3), tc = new Float32Array(TN * 3);
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(tp, 3)); tg.setAttribute('color', new THREE.BufferAttribute(tc, 3)); tg.setDrawRange(0, 0);
    const trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 })); scene.add(trail);
    const lb = label(`<b>${d.id}</b>`, `lb-drone lt-${d.type}`, (v) => v.copy(m.grp.position).setY(m.grp.position.y + 0.9)); lb.show = false;
    const rec = { ...m, d, trail, tp, tc, tn: 0, last: null, lb, state: { lat, lon, alt: 0, heading: 0, winch: 0, scanning: false, flying: false } };
    drones.set(d.id, rec); return rec;
  }
  const col3 = new THREE.Color();
  function setDrone(id, st) {
    const r = drones.get(id); if (!r) return;
    Object.assign(r.state, st);
    const p = at(r.state.lat, r.state.lon, 0.25 + r.state.alt * ALT);
    r.grp.position.copy(p); r.grp.rotation.y = -r.state.heading;
    r.lb.show = r.state.flying || selected === id;
    if (r.state.flying && (!r.last || r.last.distanceTo(p) > 0.25)) {   // trail: newest point first, fading to the background
      r.tp.copyWithin(3, 0, (r.tp.length - 3)); r.tp[0] = p.x; r.tp[1] = p.y; r.tp[2] = p.z; r.tn = Math.min(r.tn + 1, r.tp.length / 3);
      const base = col3.set(COLORS[r.d.type]);
      for (let k = 0; k < r.tn; k++) { const f = 1 - k / r.tn; r.tc[k * 3] = base.r * f + 0.02 * (1 - f); r.tc[k * 3 + 1] = base.g * f + 0.06 * (1 - f); r.tc[k * 3 + 2] = base.b * f + 0.07 * (1 - f); }
      r.trail.geometry.attributes.position.needsUpdate = true; r.trail.geometry.attributes.color.needsUpdate = true; r.trail.geometry.setDrawRange(0, r.tn); r.last = p.clone();
    }
    if (r.winch) {
      const len = r.state.winch * (r.state.alt * ALT + 0.2);
      r.winch.visible = r.can.visible = r.state.winch > 0.01;
      r.winch.geometry.attributes.position.setY(1, -len); r.winch.geometry.attributes.position.needsUpdate = true; r.can.position.y = -len;
    }
    if (r.cone) r.cone.material.opacity = r.state.scanning ? 0.16 : 0;
    const parcel = r.grp.getObjectByName('parcel'); if (parcel) parcel.visible = !!r.state.carrying;
  }
  function clearTrail(id) { const r = drones.get(id); if (!r) return; r.tn = 0; r.last = null; r.trail.geometry.setDrawRange(0, 0); }

  // relay links: dashed lines between a relay and the drones/hub it serves
  const links = new Map();
  function setLink(key, a, b) {   // a, b: () => Vector3 ; null removes
    if (!a) { const l = links.get(key); if (l) { scene.remove(l.line); links.delete(key); } return; }
    if (links.has(key)) return;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: 0xc4a5ff, dashSize: 0.6, gapSize: 0.4, transparent: true, opacity: 0.8 }));
    scene.add(line); links.set(key, { line, a, b });
  }
  const dronePos = (id) => () => drones.get(id)?.grp.position.clone() ?? new THREE.Vector3();
  const hubPos = (id) => () => hubs.get(id)?.grp.position.clone().setY(hubs.get(id).grp.position.y + 0.6) ?? new THREE.Vector3();

  // parcels dropped by couriers stay where they land, with a small green ring
  function drop(lat, lon) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), new THREE.MeshStandardMaterial({ color: 0x6ee7a0, emissive: 0x6ee7a0, emissiveIntensity: 0.4 }));
    const p = at(lat, lon, 1.6); m.position.copy(p); m.userData.fall = { y0: p.y, y1: at(lat, lon, 0.1).y, t: 0 }; scene.add(m); drops.push(m);
  }
  const drops = [];
  function ripple(id, on) { const s = sites.get(id); if (s) s.rippling = on ? 1 : 0; }
  function scanSite(id, on) { const s = sites.get(id); if (s) s.scanning = on ? 1 : 0; }
  function flashHub(id) { const h = hubs.get(id); if (h) h.flash = 1; }

  // ---------------------------------------------------------------- camera: orbit, pan, zoom, follow
  const cam = { target: new THREE.Vector3(0, 0, 8), r: 175, theta: -0.35, phi: 0.95 };
  const goal = { target: cam.target.clone(), r: cam.r, theta: cam.theta, phi: cam.phi };
  let selected = null, follow = null;
  function applyCam() {
    camera.position.set(cam.target.x + cam.r * Math.sin(cam.phi) * Math.sin(cam.theta), cam.target.y + cam.r * Math.cos(cam.phi), cam.target.z + cam.r * Math.sin(cam.phi) * Math.cos(cam.theta));
    camera.lookAt(cam.target);
  }
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, b: e.button === 2 || e.shiftKey ? 'pan' : 'rot', moved: 0 }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.b === 'rot') { goal.theta -= dx * 0.005; goal.phi = Math.max(0.18, Math.min(1.42, goal.phi - dy * 0.004)); }
    else { follow = null; const s = goal.r / 600, c = Math.cos(goal.theta), sn = Math.sin(goal.theta);
      goal.target.x -= (dx * c + dy * sn) * s * 1.6; goal.target.z -= (-dx * sn + dy * c) * s * 1.6; }
  });
  canvas.addEventListener('pointerup', (e) => { const d0 = drag; drag = null; if (d0 && d0.moved < 5) pick(e); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); goal.r = Math.max(6, Math.min(320, goal.r * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  function pick(e) {
    const r = canvas.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObjects(pickables, false)[0];
    onPick?.(hit ? hit.object.userData.pick : null);
  }
  function focus(lat, lon, r = 40, phi = 0.9) { follow = null; goal.target.copy(at(lat, lon, 0)); goal.r = r; goal.phi = phi; }
  function intro() { cam.r = 330; cam.phi = 0.32; cam.theta = -1.3; applyCam(); }
  function overview() { follow = null; goal.target.set(0, 0, 8); goal.r = 175; goal.phi = 0.95; goal.theta = -0.35; }
  function select(id, chase = true) {
    if (selected && drones.get(selected)) drones.get(selected).lb.el.classList.remove('sel');
    selected = id; follow = id && chase ? id : null;
    if (id && drones.get(id)) { drones.get(id).lb.el.classList.add('sel'); drones.get(id).lb.show = true; if (chase) { goal.r = Math.min(goal.r, 22); goal.phi = Math.min(goal.phi, 1.05); } }
  }

  // ---------------------------------------------------------------- loop
  let frameCb = null, last = performance.now(), t = 0;
  function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); } }
  function loop(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now; t += dt;
    frameCb?.(dt);
    if (follow && drones.get(follow)) goal.target.lerp(drones.get(follow).grp.position, 0.12);
    const k = calm ? 1 : 1 - Math.pow(0.0015, dt);
    cam.target.lerp(goal.target, k); cam.r += (goal.r - cam.r) * k; cam.theta += (goal.theta - cam.theta) * k; cam.phi += (goal.phi - cam.phi) * k;
    applyCam();
    for (const r of drones.values()) {
      const spin = r.state.flying || r.state.alt > 0 ? 0.9 : 0;
      for (const b of r.blades) b.rotation.y += spin;
      const blink = Math.sin(t * 6 + r.d.id.length) > 0.6; r.navL.visible = r.navR.visible = r.state.flying ? blink : false;
      if (r.halo) { r.halo.scale.setScalar(1 + 0.25 * Math.sin(t * 3)); r.halo.material.opacity = r.state.flying ? 0.5 + 0.3 * Math.sin(t * 3) : 0.15; }
      if (r.cone && r.state.scanning) r.cone.rotation.y += dt * 2;
      const s = Math.max(0.45, Math.min(1.9, camera.position.distanceTo(r.grp.position) / 55)); r.grp.scale.setScalar(s);
    }
    for (const s of sites.values()) {
      for (const m of s.ripples) { m.userData.phase = (m.userData.phase + dt * 0.6) % 1; const p = m.userData.phase; m.scale.setScalar(0.6 + p * 3.4); m.material.opacity = s.rippling ? (1 - p) * 0.8 : 0; }
      s.scan.material.opacity = s.scanning ? 0.22 : 0; s.scan.rotation.z += dt * 1.6;
      if (s.pulse > 0) { s.pulse = Math.max(0, s.pulse - dt * 0.5); s.beamMat.opacity = 0.45 + s.pulse * 0.5; }
    }
    for (const h of hubs.values()) {
      if (h.grow != null && h.grow < 1) { h.grow = Math.min(1, h.grow + dt * 0.8); h.grp.scale.setScalar(Math.max(0.01, 1 - Math.pow(1 - h.grow, 3))); }
      if (h.flash > 0) { h.flash = Math.max(0, h.flash - dt * 1.2); h.ring.scale.setScalar(1 + h.flash * 0.6); }
    }
    for (const m of drops) { const f = m.userData.fall; if (f.t < 1) { f.t = Math.min(1, f.t + dt * 0.5); m.position.y = f.y0 + (f.y1 - f.y0) * (1 - Math.pow(1 - f.t, 2)); } }
    for (const l of links.values()) { const a = l.a(), b = l.b(); const p = l.line.geometry.attributes.position; p.setXYZ(0, a.x, a.y, a.z); p.setXYZ(1, b.x, b.y, b.z); p.needsUpdate = true; l.line.computeLineDistances(); l.line.material.dashOffset = -t * 2; }
    resize(); renderer.render(scene, camera); placeLabels();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  return {
    addHub, addSite, setLevel, addDrone, setDrone, clearTrail, setLink, dronePos, hubPos, drop, ripple, scanSite, flashHub,
    focus, overview, intro, select, onFrame: (f) => { frameCb = f; }, ground, elev,
    get selected() { return selected; },
  };
}
