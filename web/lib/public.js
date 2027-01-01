// The public service: everything an ordinary person can ask Aquora, in one place.
// The web pages, the phone line, the Telegram bot, the web chat and the voice agent all call these
// functions, so a feature added here appears on every channel at once (the bot's menu and /help are
// generated from FEATURES below).
import { guidance, LEVEL_WORD } from './guide.js';
import { keypadCode } from './ivr.js';

const T = (en, fr) => ({ en, fr });

/** What the public can do. Channels build their menus and help from this list. */
export const FEATURES = [
  { id: 'check', command: 'check', title: T('Check the water where you are', "Vérifier l'eau là où vous êtes"),
    help: T('Send your location (or type a town) to get today’s verdict.', 'Envoyez votre position (ou tapez une ville) pour le verdict du jour.') },
  { id: 'use', command: 'use', title: T('How to use this water', 'Comment utiliser cette eau'),
    help: T('Drinking, cooking, babies, washing — and how to make it safe.', 'Boire, cuisiner, bébés, se laver — et comment la rendre sûre.') },
  { id: 'forecast', command: 'forecast', title: T('7-day forecast', 'Prévision sur 7 jours'),
    help: T('Will the water get better or worse this week?', "L'eau va-t-elle s'améliorer ou se dégrader cette semaine ?") },
  { id: 'nearby', command: 'nearby', title: T('Water points near me', "Points d'eau près de moi"),
    help: T('Mapped wells, taps and springs within 3 km.', 'Puits, robinets et sources cartographiés à moins de 3 km.') },
  { id: 'sites', command: 'sites', title: T('Pilot water points', "Points d'eau pilotes"),
    help: T('The water points Aquora watches every day in Cameroon.', "Les points d'eau suivis chaque jour au Cameroun.") },
  { id: 'report', command: 'report', title: T('Report a problem', 'Signaler un problème'),
    help: T('Bad smell, strange colour, people sick, broken pump, dry source.', 'Mauvaise odeur, couleur étrange, malades, pompe cassée, source à sec.') },
  { id: 'alerts', command: 'alerts', title: T('Alert me if it changes', 'Me prévenir si ça change'),
    help: T('Get a message when the verdict for your place changes.', 'Recevez un message quand le verdict de votre lieu change.') },
  { id: 'lang', command: 'lang', title: T('Français / English', 'English / Français'), help: T('Switch language.', 'Changer de langue.') },
];

export const REPORT_KINDS = {
  smell: T('Bad smell', 'Mauvaise odeur'), colour: T('Strange colour', 'Couleur étrange'), illness: T('People are sick', 'Des personnes sont malades'),
  broken: T('Broken pump or tap', 'Pompe ou robinet cassé'), dry: T('The source is dry', 'La source est à sec'),
};

const km = (a, b, c, d) => { const R = 6371, r = Math.PI / 180, x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function createPublic({ pilot, engine, reports }) {
  const sites = () => pilot.sites.map((s) => ({ ...s, keypad: keypadCode(s.id) }));

  /** Find a pilot water point by code (DLA-WOU), keypad number (352968), name or town. */
  function findSite(q) {
    const raw = String(q || '').trim(), up = raw.toUpperCase().replace(/\s+/g, '');
    const all = sites();
    return all.find((s) => s.id === up || s.id.replace('-', '') === up || s.keypad === up)
      || (raw.length >= 4 ? all.find((s) => fold(s.name).includes(fold(raw)) || fold(raw).includes(fold(s.name.split(/[ –-]/)[0])) && fold(s.name.split(/[ –-]/)[0]).length >= 4) : null)
      || null;
  }

  const pack = (result, extra = {}) => ({ result, guide: guidance(result), ...extra });

  async function checkPoint(lat, lon, { name = null } = {}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Object.assign(new Error('Bad coordinates'), { status: 400 });
    // a pilot water point within 2 km: use its richer daily record (field tests, river, population)
    const near = nearestSites(lat, lon, 1)[0];
    if (near && near.km <= 2) { const s = pilot.sites.find((x) => x.id === near.id); return pack({ ...s.live, name: s.name, forecast: s.forecast }, { site: brief(s), lat, lon }); }
    const r = await engine.assess(lat, lon, { name });
    return pack(r, { lat, lon, nearest_site: near || null });
  }

  async function checkPlace(query) {
    const s = findSite(query);
    if (s) return checkSite(s.id);
    const places = await engine.search(String(query).slice(0, 80));
    if (!places.length) return null;
    const p = places.find((x) => x.country_code === 'CM') || places[0];
    const out = await checkPoint(p.lat, p.lon, { name: [p.name, p.admin1, p.country].filter(Boolean).join(', ') });
    return { ...out, place: p, alternatives: places.filter((x) => x !== p).slice(0, 4) };
  }

  function checkSite(idOrCode) {
    const s = typeof idOrCode === 'string' ? findSite(idOrCode) : null;
    if (!s) return null;
    const full = pilot.sites.find((x) => x.id === s.id);
    return pack({ ...full.live, name: full.name, forecast: full.forecast }, { site: brief(full), lat: full.lat, lon: full.lon });
  }

  function brief(s) {
    return { id: s.id, name: s.name, city: s.city, region: s.region, lat: s.lat, lon: s.lon, source_type: s.source_type, keypad: keypadCode(s.id),
      population_served: s.population_served, score: s.score.score, level: guidance(s).kind === 'chemical' ? 'unsafe' : s.score.level };   // the public verdict: chemical water is never "boil"
  }
  const listSites = () => pilot.sites.map(brief);

  function nearestSites(lat, lon, n = 3) {
    return pilot.sites.map((s) => ({ id: s.id, name: s.name, city: s.city, level: s.score.level, score: s.score.score, km: Math.round(km(lat, lon, s.lat, s.lon) * 10) / 10 }))
      .sort((a, b) => a.km - b.km).slice(0, n);
  }

  const nearbyWaterPoints = (lat, lon, radius = 3000) => engine.waterPoints(lat, lon, radius);

  async function report({ site_id = null, lat = null, lon = null, kind, note = '', channel = 'chat' }) {
    if (!REPORT_KINDS[kind]) throw Object.assign(new Error('Unknown kind'), { status: 400 });
    const site = site_id ? findSite(site_id) : (lat != null ? nearestSites(lat, lon, 1).find((x) => x.km <= 2) : null);
    const row = await reports.add({ site_id: site?.id || null, lat: site ? undefined : lat, lon: site ? undefined : lon, kind, note: String(note).slice(0, 500), channel });
    return { ...row, ref: String(row.id).replace(/[^0-9A-Za-z]/g, '').slice(-4).toUpperCase() };
  }

  const alerts = (lang = 'en') => pilot.alerts(lang);

  // ---------------------------------------------------------------- plain text for chat/voice channels
  const L = (o, lang) => o?.[lang] || o?.en || '';
  const EMOJI = { safe: '🟢', caution: '🟡', boil: '🟠', unsafe: '🔴' };

  function verdictText(c, lang = 'en') {
    const g = c.guide, r = c.result, name = r.name || c.place?.name || (lang === 'fr' ? 'Votre position' : 'Your location');
    const lines = [`${EMOJI[g.kind === 'chemical' ? 'unsafe' : g.level]} ${name}`, `${L(g.word, lang).toUpperCase()} · ${Math.round(g.score)}/100`, '', L(g.headline, lang)];
    if (g.why) lines.push(L(g.why, lang));
    const conf = r.score?.confidence;
    if (conf) lines.push(lang === 'fr' ? `Fiabilité : ${{ high: 'élevée', medium: 'moyenne', low: 'faible' }[conf]}.` : `Confidence: ${conf}.`);
    if (g.warnings.length) lines.push('', `❗ ${L(g.warnings[0], lang)}`);
    return lines.join('\n');
  }

  function forecastText(c, lang = 'en') {
    const fc = (c.result.forecast || []).slice(0, 7);
    if (!fc.length) return lang === 'fr' ? 'Pas de prévision disponible pour ce lieu.' : 'No forecast is available for this place.';
    // the same hard rule as today's verdict: without a recent bacteria test, no future day is promised as safe
    const tested = c.result.inputs?.ecoli != null, lvl = (s) => (s >= 75 && tested ? 'safe' : s >= 58 ? 'caution' : s >= 40 ? 'boil' : 'unsafe');
    const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    const lines = [lang === 'fr' ? '📅 Les 7 prochains jours' : '📅 The next 7 days'];
    for (const d of fc) lines.push(`${EMOJI[lvl(d.p50)]} ${day(d.date)} — ${L(LEVEL_WORD[lvl(d.p50)], lang)}${d.rain_p50 != null ? ` · 🌧 ${Math.round(d.rain_p50)} mm` : ''}${lvl(d.p10) !== lvl(d.p50) ? (lang === 'fr' ? ` (pire cas : ${L(LEVEL_WORD[lvl(d.p10)], lang).toLowerCase()})` : ` (worst case: ${L(LEVEL_WORD[lvl(d.p10)], lang).toLowerCase()})`) : ''}`);
    const worst = Math.min(...fc.map((d) => d.p50)), now = c.guide.score;
    lines.push('', worst <= now - 8 ? (lang === 'fr' ? '⚠️ La qualité risque de baisser : traitez et stockez de l’eau propre dès maintenant.' : '⚠️ Quality may drop: treat and store clean water now.')
      : (lang === 'fr' ? 'Pas de dégradation importante attendue.' : 'No big change expected.'));
    return lines.join('\n');
  }

  return { FEATURES, REPORT_KINDS, findSite, checkPoint, checkPlace, checkSite, listSites, nearestSites, nearbyWaterPoints, report, alerts, verdictText, forecastText };
}
