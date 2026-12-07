// The call simulator: a working phone that calls the JalMaji IVR (lib/ivr.js on the server).
// Real DTMF tones and ringback (Web Audio), the voice read aloud (speech synthesis), live captions,
// speech input (where the browser supports it), and the SMS arriving on screen at the end.
import { $, $$, api, esc, initPage, LANG, onLang, t, announce } from '/common.js';

initPage();
const q = new URLSearchParams(location.search);
let session = null, expect = null, buf = '', inCall = false, started = 0, timer = 0, muted = false, busy = false;
let loc = q.has('lat') ? { lat: +q.get('lat'), lon: +q.get('lon') } : null;

// ------------------------------------------------------------------ sound
let ac = null;
const ctx = () => (ac ||= new (window.AudioContext || window.webkitAudioContext)());
const DTMF = { 1: [697, 1209], 2: [697, 1336], 3: [697, 1477], 4: [770, 1209], 5: [770, 1336], 6: [770, 1477], 7: [852, 1209], 8: [852, 1336], 9: [852, 1477], '*': [941, 1209], 0: [941, 1336], '#': [941, 1477] };
function tone(freqs, ms, gain = 0.08, at = 0) {
  try {
    const c = ctx(), g = c.createGain(), t0 = c.currentTime + at; g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
    g.gain.setValueAtTime(gain, t0 + ms / 1000 - 0.02); g.gain.linearRampToValueAtTime(0, t0 + ms / 1000); g.connect(c.destination);
    for (const f of freqs) { const o = c.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t0); o.stop(t0 + ms / 1000); }
  } catch { /* no audio device */ }
}
const ringback = () => new Promise((r) => { tone([440, 480], 1600, 0.05); tone([440, 480], 1600, 0.05, 2.4); setTimeout(r, 3600); });
const holdBeeps = () => { let n = 0; const id = setInterval(() => { if (n++ > 20) clearInterval(id); tone([620], 160, 0.035); }, 1300); return () => clearInterval(id); };

// ------------------------------------------------------------------ voice + captions + waveform
let speaking = false;
function speak(lines, lang) {
  $('#caption').innerHTML = lines.map((l) => `<p>${esc(l)}</p>`).join('');
  $('#caption').scrollTop = 1e6;
  announce(lines.join(' '));
  const text = lines.join(' ');
  const fallbackMs = Math.min(30000, 900 + text.length * 55);
  if (muted || !('speechSynthesis' in window)) { speaking = true; return new Promise((r) => setTimeout(() => { speaking = false; r(); }, muted ? 600 : fallbackMs)); }
  speechSynthesis.cancel();
  return new Promise((resolve) => {
    let done = false; const finish = () => { if (done) return; done = true; speaking = false; resolve(); };
    lines.forEach((l, i) => {
      const u = new SpeechSynthesisUtterance(l); u.lang = lang === 'fr' ? 'fr-FR' : 'en-GB'; u.rate = 0.98;
      const v = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(lang)); if (v) u.voice = v;
      if (i === lines.length - 1) { u.onend = finish; u.onerror = finish; }
      speechSynthesis.speak(u);
    });
    speaking = true;
    setTimeout(finish, fallbackMs + 4000);   // some engines never fire onend
  });
}
function wave() {
  const cv = $('#wave'), g = cv.getContext('2d'); let ph = 0;
  const draw = () => {
    g.clearRect(0, 0, cv.width, cv.height); ph += 0.12;
    const n = 42, w = cv.width / n;
    for (let i = 0; i < n; i++) {
      const amp = inCall ? (speaking ? 0.25 + 0.75 * Math.abs(Math.sin(ph + i * 0.55) * Math.sin(ph * 0.37 + i * 0.21)) : 0.06) : 0.03;
      const h = Math.max(4, amp * cv.height * 0.9);
      g.fillStyle = speaking ? '#7fe3ef' : 'rgba(127,227,239,.35)';
      g.beginPath(); g.roundRect(i * w + w * 0.25, (cv.height - h) / 2, w * 0.5, h, 3); g.fill();
    }
    requestAnimationFrame(draw);
  };
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) draw();
}

// ------------------------------------------------------------------ the call
const KEYS = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'], ['*', ''], ['0', '+'], ['#', '']];
function pad() {
  $('#pad').innerHTML = KEYS.map(([k, l]) => `<button type="button" data-k="${k}" aria-label="${k}"><b>${k}</b><span>${l}</span></button>`).join('');
  $$('#pad [data-k]').forEach((b) => (b.onclick = () => key(b.dataset.k)));
}
document.addEventListener('keydown', (e) => { if (/^[0-9*#]$/.test(e.key) && !e.target.closest('input,textarea,select')) { key(e.key); $(`#pad [data-k="${e.key}"]`)?.classList.add('hit'); setTimeout(() => $(`#pad [data-k="${e.key}"]`)?.classList.remove('hit'), 150); } });

function key(k) {
  tone(DTMF[k], 160);
  if (!inCall) { $('#num').textContent = ($('#num').dataset.typed = (($('#num').dataset.typed || '') + k).slice(-12)); return; }
  if (!expect || busy) return;
  if (speaking && 'speechSynthesis' in window) speechSynthesis.cancel();   // barge-in, as on a real line
  buf += k; $('#entry').textContent = buf;
