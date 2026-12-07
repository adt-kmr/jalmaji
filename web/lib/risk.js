// The JalMaji Safety Score in JavaScript: a port of jalmaji/risk.py so the web server can score any
// place on Earth from live data. Same weights, thresholds and hard rules. One addition: `outbreakSignal`
// (0–1), used when the only outbreak evidence is a public report (WHO) rather than a local case count.

export const WEIGHTS = { chemistry: 0.22, microbial: 0.30, rain_shock: 0.14, sanitation: 0.14, outbreak: 0.12, anomaly: 0.08 };

export const ADVICE = {
  safe: { en: 'Water from this point looks safe today. Keep containers covered and clean.',
    fr: "L'eau de ce point semble sûre aujourd'hui. Gardez les récipients couverts et propres." },
  caution: { en: 'Use with care: store water covered and treat it (chlorine tablet or filter) before drinking, especially for children.',
    fr: "Prudence : conservez l'eau couverte et traitez-la (comprimé de chlore ou filtre) avant de boire, surtout pour les enfants." },
  boil: { en: 'Boil water for at least 1 minute (or chlorinate) before drinking or preparing food. Wash hands with soap.',
    fr: "Faites bouillir l'eau au moins 1 minute (ou chlorez-la) avant de boire ou de cuisiner. Lavez-vous les mains au savon." },
  unsafe: { en: 'Do not drink from this point. Use another source or treated water. Seek care quickly for diarrhoea or vomiting.',
    fr: "Ne buvez pas l'eau de ce point. Utilisez une autre source ou de l'eau traitée. Consultez vite en cas de diarrhée ou de vomissements." },
};

export const DRIVER_TEXT = {
  chemistry: { en: 'poor water chemistry', fr: 'mauvaise qualité chimique' },
  microbial: { en: 'faecal bacteria (E. coli) risk', fr: 'risque de bactéries fécales (E. coli)' },
  rain_shock: { en: 'heavy rain washing waste into the source', fr: 'fortes pluies lessivant les déchets vers la source' },
  sanitation: { en: 'low sanitation coverage upstream', fr: "faible couverture d'assainissement en amont" },
  outbreak: { en: 'recent diarrhoea / cholera cases nearby', fr: 'cas récents de diarrhée / choléra à proximité' },
  anomaly: { en: 'unusual river flow for this site', fr: 'débit de rivière inhabituel pour ce site' },
};

const SURFACE = new Set(['river', 'lake', 'reservoir', 'stream', 'canal', 'pond']);
const clip = (x) => Math.max(0, Math.min(1, +x));
const r1 = (x) => Math.round(x * 10) / 10;

export function safetyScore({ wqi = null, ecoli = null, rain7d = null, rainNorm7d = null, sanitation = null, outbreakCases14d = null,
  outbreakSignal = null, anomaly = null, daysSinceTest = null, sourceType = null } = {}) {
  const surface = SURFACE.has(sourceType);
  const comp = {};
  let known = 0;
  if (wqi != null && Number.isFinite(wqi)) { comp.chemistry = clip(1 - wqi / 100); known++; }
  if (ecoli != null) { const e = +ecoli; comp.microbial = e <= 0 ? 0 : e < 10 ? 0.6 : e < 100 ? 0.85 : 1; known++; }
  // no test: unknown is never "zero risk"; open surface water starts higher (lowest rung of the WHO/UNICEF JMP ladder)
  else comp.microbial = clip((surface ? 0.5 : 0.25) + 0.45 * (1 - (sanitation ?? 0.5)));
  if (rain7d != null) { const norm = Math.max(rainNorm7d || 20, 5); comp.rain_shock = clip((rain7d / norm - 1) / 2); known++; }
  if (sanitation != null) { comp.sanitation = clip(1 - sanitation); known++; }
  if (outbreakCases14d != null) { comp.outbreak = clip(outbreakCases14d / 20); known++; }
  else if (outbreakSignal != null) { comp.outbreak = clip(outbreakSignal); known++; }
  if (anomaly != null) { comp.anomaly = anomaly ? 1 : 0; known++; }

  const tw = Object.keys(comp).reduce((s, k) => s + WEIGHTS[k], 0);
  let risk = tw ? Object.entries(comp).reduce((s, [k, v]) => s + WEIGHTS[k] * v, 0) / tw : 0.5;
  if (daysSinceTest != null && daysSinceTest > 30) risk = Math.min(1, risk + 0.05);
  const score = r1(100 * (1 - risk));
  let level = score >= 75 ? 'safe' : score >= 58 ? 'caution' : score >= 40 ? 'boil' : 'unsafe';
  const e = ecoli == null ? null : +ecoli;
  if (e != null && e > 0 && (level === 'safe' || level === 'caution')) level = 'boil';
  if (e == null && surface && level === 'safe') level = 'caution';   // untested river / lake water is never called safe
  if ((e != null && e >= 100) || (e != null && e > 0 && (outbreakCases14d || 0) >= 5)) level = 'unsafe';

  const drivers = Object.entries(comp).map(([k, v]) => [k, (WEIGHTS[k] * v) / (tw || 1)]).sort((a, b) => b[1] - a[1])
    .filter(([, c]) => c >= 0.03).slice(0, 3).map(([k, c]) => ({ factor: k, impact: r1(100 * c), ...DRIVER_TEXT[k] }));
  const confidence = known >= 5 && (daysSinceTest ?? 0) <= 14 ? 'high' : known >= 3 ? 'medium' : 'low';
  return { score, level, confidence, drivers, advice: ADVICE[level],
    components: Object.fromEntries(Object.entries(comp).map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
    disclaimer: 'Decision support only — confirm with a laboratory test where possible.' };
}
