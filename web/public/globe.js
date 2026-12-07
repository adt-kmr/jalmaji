// The JalMaji planet: a three.js globe painted with live public data.
// Countries are coloured by the share of people with at least basic drinking water (World Bank / JMP),
// red rings pulse where GDACS reports a flood right now, gold dots are the rivers the AI learned from,
// and a light beam marks the place being checked. Drag to turn, scroll to zoom, click to check a place.
import * as THREE from '/vendor/three/three.module.js';
import { feature, mesh } from '/vendor/topojson/index.js';

const DEG = Math.PI / 180;
export const toVec = (lat, lon, r = 1) => {
  const phi = (90 - lat) * DEG, a = (lon + 180) * DEG;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(a), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(a));
};
const toLatLon = (v) => { const n = v.clone().normalize(); const lat = 90 - Math.acos(n.y) / DEG; let lon = Math.atan2(n.z, -n.x) / DEG - 180; if (lon < -180) lon += 360; return { lat, lon }; };

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// colour ramp for "% with basic drinking water": clay (low) -> ochre -> teal (high)
const RAMP = [[30, [180, 70, 46]], [60, [224, 154, 44]], [85, [96, 170, 150]], [100, [11, 114, 133]]];
export function rampColor(v) {
  if (v == null) return null;
  const x = Math.max(RAMP[0][0], Math.min(100, v));
  for (let i = 1; i < RAMP.length; i++) if (x <= RAMP[i][0]) {
    const [a, ca] = RAMP[i - 1], [b, cb] = RAMP[i], k = (x - a) / (b - a);
    return ca.map((c, j) => Math.round(c + (cb[j] - c) * k));
  }
  return RAMP.at(-1)[1];
}

export async function mountGlobe(canvas, { dark = false, onPick, onHover } = {}) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }); } catch { return null; }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(0, 0, 4.2);
  const earth = new THREE.Group(); scene.add(earth);

  // ------------------------------------------------------------ countries -> texture
  const topo = await (await fetch('/vendor/world/countries-110m.json')).json();
  const countries = feature(topo, topo.objects.countries).features;
  const borders = mesh(topo, topo.objects.countries, (a, b) => a !== b);
  const tex = document.createElement('canvas'); tex.width = 4096; tex.height = 2048;
  const g = tex.getContext('2d');
  const X = (lon) => ((lon + 180) / 360) * tex.width, Y = (lat) => ((90 - lat) / 180) * tex.height;
  const path = (rings) => { for (const ring of rings) { ring.forEach(([lo, la], i) => (i ? g.lineTo(X(lo), Y(la)) : g.moveTo(X(lo), Y(la)))); g.closePath(); } };
  let access = {}, isDark = dark;
  function paint() {
    const ocean = g.createLinearGradient(0, 0, 0, tex.height);
    if (isDark) { ocean.addColorStop(0, '#06202a'); ocean.addColorStop(0.5, '#0a3440'); ocean.addColorStop(1, '#06202a'); }
    else { ocean.addColorStop(0, '#9fd3dc'); ocean.addColorStop(0.5, '#c4e6ea'); ocean.addColorStop(1, '#9fd3dc'); }
    g.fillStyle = ocean; g.fillRect(0, 0, tex.width, tex.height);
    g.strokeStyle = isDark ? 'rgba(127,227,239,.08)' : 'rgba(11,114,133,.10)'; g.lineWidth = 1.2;
    for (let lo = -180; lo <= 180; lo += 15) { g.beginPath(); g.moveTo(X(lo), 0); g.lineTo(X(lo), tex.height); g.stroke(); }
    for (let la = -75; la <= 75; la += 15) { g.beginPath(); g.moveTo(0, Y(la)); g.lineTo(tex.width, Y(la)); g.stroke(); }
    for (const c of countries) {
      if (!c.geometry) continue;
      const polys = c.geometry.type === 'Polygon' ? [c.geometry.coordinates] : c.geometry.coordinates;
      const rgb = rampColor(access[c.id]?.value);
      g.fillStyle = rgb ? `rgb(${rgb.join(',')})` : isDark ? '#2c3a3c' : '#e8dfcf';
      g.beginPath(); for (const p of polys) path(p); g.fill('evenodd');
    }
    g.strokeStyle = isDark ? 'rgba(6,32,42,.9)' : 'rgba(255,250,240,.95)'; g.lineWidth = 2;
    g.beginPath(); for (const line of borders.coordinates) line.forEach(([lo, la], i) => (i ? g.lineTo(X(lo), Y(la)) : g.moveTo(X(lo), Y(la)))); g.stroke();
    map.needsUpdate = true;
  }
  const map = new THREE.CanvasTexture(tex);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const globeMat = new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0.0 });
  const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), globeMat);
  earth.add(globe);
  paint();

  // atmosphere: a soft fresnel halo
  const atm = new THREE.Mesh(new THREE.SphereGeometry(1.13, 64, 48), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uCol: { value: new THREE.Color(dark ? '#3fc1d6' : '#5fb8c8') } },
    vertexShader: 'varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix * normal); vec4 p = modelViewMatrix * vec4(position,1.); vP = p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'uniform vec3 uCol; varying vec3 vN; varying vec3 vP; void main(){ float f = pow(0.72 - dot(vN, normalize(-vP)), 3.0); gl_FragColor = vec4(uCol, 1.0) * clamp(f * 2.4, 0.0, 1.0); }',
  }));
  scene.add(atm);

  scene.add(new THREE.AmbientLight(0xffffff, dark ? 0.75 : 1.15));
  const sun = new THREE.DirectionalLight(0xfff1dc, dark ? 1.6 : 1.4); sun.position.set(-3, 2, 4); scene.add(sun);

  // ------------------------------------------------------------ markers
  const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const layers = {};
  function pointsLayer(name, list, color, size) {
    if (layers[name]) earth.remove(layers[name]);
    const geo = new THREE.BufferGeometry().setFromPoints(list.map(([la, lo]) => toVec(la, lo, 1.004)));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, size, map: dotTex, transparent: true, depthWrite: false, sizeAttenuation: true }));
    pts.renderOrder = 2; earth.add(pts); layers[name] = pts; return pts;
  }
  const rings = [];
  function ringsLayer(list, color = '#e5484d') {
    for (const r of rings) earth.remove(r.mesh); rings.length = 0;
    for (const [la, lo] of list) {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.012, 0.02, 32), new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
      const p = toVec(la, lo, 1.006); m.position.copy(p); m.lookAt(p.clone().multiplyScalar(2)); earth.add(m);
      rings.push({ mesh: m, phase: Math.random() });
    }
  }
  // the beam for the place being checked
  const beam = new THREE.Group(); beam.visible = false; earth.add(beam);
  const beamCol = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.35, 12), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0.9 }));
  beamCol.position.y = 0.175; beam.add(beamCol);
  const beamRing = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.028, 48), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  beamRing.rotation.x = -Math.PI / 2; beam.add(beamRing);
  function mark(lat, lon) {
    const p = toVec(lat, lon, 1.0); beam.position.copy(p);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize()); beam.visible = true; beam.userData.t = 0;
  }

  // ------------------------------------------------------------ interaction
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rotX = 0.15, rotY = -1.2, velX = 0, velY = 0, dragging = false, moved = 0, last = null, auto = !reduce, zoom = 4.2, zoomTo = 4.2, fly = null;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
