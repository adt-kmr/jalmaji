// Hero backdrop: a living river at golden hour, rendered by three.js as one full-screen shader.
// Sky, sun, layered hills and a perspective water surface that reflects the sky, glitters under the sun
// and ripples where you move or tap. Pauses off-screen and when the tab is hidden; reduced motion → one frame.
import * as THREE from '/vendor/three/three.module.js';

const vert = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const frag = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uTime, uDark, uAspect;
uniform vec2 uMouse;
uniform vec4 uRip[4];           // xy = position, z = start time, w = strength
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ v += a*noise(p); p = p*2.03 + 1.7; a *= 0.5; } return v; }

const float HZ = 0.40;           // horizon height
vec2 sunPos(){ return vec2(0.43*uAspect, HZ + 0.15); }

vec3 skyCol(vec2 p, float y){
  vec3 top = mix(vec3(0.55, 0.80, 0.86), vec3(0.03, 0.10, 0.15), uDark);
  vec3 mid = mix(vec3(0.98, 0.84, 0.62), vec3(0.62, 0.25, 0.22), uDark);
  vec3 hz  = mix(vec3(1.00, 0.78, 0.50), vec3(0.96, 0.55, 0.25), uDark);
  float t = clamp((y - HZ) / (1.0 - HZ), 0.0, 1.0);
  vec3 c = mix(hz, mid, smoothstep(0.0, 0.35, t));
  c = mix(c, top, smoothstep(0.25, 1.0, t));
  vec2 s = sunPos(); float d = length(p - s);
  vec3 sunC = mix(vec3(1.0, 0.86, 0.55), vec3(1.0, 0.70, 0.35), uDark);
  c += sunC * exp(-d * 5.5) * 0.55;
  c = mix(c, vec3(1.0, 0.95, 0.80), smoothstep(0.062, 0.055, d));
  // soft cloud bands
  float cl = fbm(vec2(p.x * 1.6 + uTime * 0.012, y * 7.0));
  c = mix(c, mix(vec3(1.0, 0.93, 0.85), vec3(0.98, 0.62, 0.45), uDark), smoothstep(0.62, 0.9, cl) * 0.35 * smoothstep(HZ, HZ + 0.25, y));
  return c;
}

void main(){
  vec2 uv = vUv;
  vec2 p = vec2((uv.x - 0.5) * uAspect, uv.y);
  vec3 col;
  if (uv.y > HZ) {
    col = skyCol(p, uv.y);
    // far hills (Mount Cameroon-like cone on the left), then nearer forested hills
    float far = HZ + 0.065 + 0.05 * fbm(vec2(p.x * 1.2 + 4.0, 0.5)) + 0.11 * exp(-pow((p.x + 0.42 * uAspect) * 3.2, 2.0));
    float near = HZ + 0.025 + 0.035 * fbm(vec2(p.x * 2.6 + 11.0, 1.5));
    vec3 farC = mix(vec3(0.50, 0.58, 0.62), vec3(0.28, 0.18, 0.26), uDark);
    vec3 nearC = mix(vec3(0.22, 0.42, 0.36), vec3(0.08, 0.10, 0.13), uDark);
    col = mix(col, mix(farC, col, 0.25), step(uv.y, far));
    col = mix(col, nearC, step(uv.y, near));
  } else {
    // water: perspective coordinates, waves, reflection of the sky, sun glitter, ripples
    float depth = HZ - uv.y;
    float z = 1.0 / (depth + 0.03);
    vec2 w = vec2(p.x * z * 0.6, z);
    float n = fbm(w * vec2(1.4, 0.55) + vec2(0.0, -uTime * 0.35));
    float n2 = fbm(w * vec2(3.0, 1.1) + vec2(uTime * 0.05, -uTime * 0.6));
    float rip = 0.0;
    for (int i = 0; i < 4; i++){
      vec4 r = uRip[i]; float age = uTime - r.z;
      if (r.w > 0.0 && age > 0.0 && age < 4.0) {
        vec2 rp = vec2((r.x - 0.5) * uAspect, r.y);
        vec2 dv = (p - rp) * vec2(1.0, 2.6);        // ellipses: rings lie flat on the water
        float d = length(dv);
        rip += r.w * sin(d * 70.0 - age * 9.0) * exp(-d * 7.0) * exp(-age * 1.2) * smoothstep(0.0, 0.1, age);
      }
    }
    vec2 m = vec2((uMouse.x - 0.5) * uAspect, uMouse.y);
    float hover = exp(-length((p - m) * vec2(1.0, 2.6)) * 9.0) * 0.4 * step(uMouse.y, HZ);
    float distort = (n - 0.5) * 0.06 + (n2 - 0.5) * 0.025 + rip * 0.05 + hover * sin(uTime * 6.0 + length(p - m) * 60.0) * 0.02;
    float ry = HZ + depth * 0.9 + distort;
    vec3 refl = skyCol(vec2(p.x + distort * 0.5, ry), ry);
    vec3 deep = mix(vec3(0.05, 0.42, 0.48), vec3(0.02, 0.14, 0.19), uDark);
    float fres = 0.35 + 0.55 * smoothstep(0.0, HZ, HZ - depth * 1.2);
    col = mix(deep, refl, fres * 0.85);
    // sun glitter column
    vec2 s = sunPos();
    float col_w = exp(-abs(p.x - s.x + distort) * (5.0 + depth * 40.0));
    float sparkle = pow(n2, 5.0) * 9.0 + pow(noise(w * vec2(9.0, 3.0) + uTime * 1.3), 12.0) * 6.0;
    col += mix(vec3(1.0, 0.86, 0.6), vec3(1.0, 0.66, 0.35), uDark) * col_w * sparkle * 0.55;
    col += vec3(0.9, 0.97, 1.0) * max(rip, 0.0) * 0.18;
    // near shore darkening
    col *= 1.0 - smoothstep(0.18, 0.4, depth) * mix(0.18, 0.4, uDark);
  }
  // vignette + film grain
  float vig = smoothstep(1.25, 0.35, length((uv - vec2(0.55, 0.5)) * vec2(uAspect * 0.8, 1.0)));
  col *= mix(0.78, 1.0, vig);
  col += (hash(uv * 900.0 + uTime) - 0.5) * 0.025;
  gl_FragColor = vec4(col, 1.0);
}`;

/** Mount the river on a canvas. Returns { setDark(bool), destroy() } or null when WebGL is unavailable. */
export function mountRiver(canvas, { dark = false } = {}) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' }); } catch { return null; }
  const scene = new THREE.Scene(), camera = new THREE.Camera();
  const rip = Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -10, 0));
  const uniforms = { uTime: { value: 0 }, uDark: { value: dark ? 1 : 0 }, uAspect: { value: 1 }, uMouse: { value: new THREE.Vector2(-1, -1) }, uRip: { value: rip } };
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms })));

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf = 0, visible = true, start = performance.now(), darkTarget = uniforms.uDark.value, ripIdx = 0;
  const size = () => {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr); renderer.setSize(r.width, r.height, false);
    uniforms.uAspect.value = r.width / Math.max(r.height, 1);
    if (reduce) renderer.render(scene, camera);
  };
  const frame = (now) => {
    uniforms.uTime.value = (now - start) / 1000;
    uniforms.uDark.value += (darkTarget - uniforms.uDark.value) * 0.06;   // smooth day ↔ dusk on theme change
    renderer.render(scene, camera);
    raf = visible && !document.hidden ? requestAnimationFrame(frame) : 0;
  };
  const play = () => { if (!raf && !reduce) raf = requestAnimationFrame(frame); };
  const toUv = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]; };
  const onMove = (e) => { const [x, y] = toUv(e); uniforms.uMouse.value.set(x, y); };
  const drop = (x, y, s = 1) => { rip[ripIdx].set(x, y, uniforms.uTime.value, s); ripIdx = (ripIdx + 1) % rip.length; };
  const onDown = (e) => { const [x, y] = toUv(e); if (y < 0.4) drop(x, y, 1.2); };

  const host = canvas.parentElement;
  host.addEventListener('pointermove', onMove); host.addEventListener('pointerdown', onDown);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) play(); });
  io.observe(canvas);
  const ro = new ResizeObserver(size); ro.observe(canvas);
  const onVis = () => { if (!document.hidden) play(); };
  document.addEventListener('visibilitychange', onVis);
  // a few raindrops land on their own, so the river feels alive even without a mouse
  const rain = reduce ? 0 : setInterval(() => { if (visible) drop(0.15 + Math.random() * 0.75, 0.06 + Math.random() * 0.26, 0.6 + Math.random() * 0.5); }, 2600);
  size(); if (reduce) { uniforms.uTime.value = 12; renderer.render(scene, camera); } else play();

  return {
    setDark(d) { darkTarget = d ? 1 : 0; if (reduce) { uniforms.uDark.value = darkTarget; renderer.render(scene, camera); } },
    drop,
    destroy() { cancelAnimationFrame(raf); clearInterval(rain); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', onVis); renderer.dispose(); },
  };
}
