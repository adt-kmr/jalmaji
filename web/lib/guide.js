// "What do I do with this water?" — the plain-language layer on top of the Safety Score.
// People do not need a number; they need to know whether they can drink it, cook with it, give it to a
// baby or wash with it, and exactly how to make it safe. Every channel (web, phone line, SMS, Telegram,
// voice agent) speaks from this one module, so the advice is always the same everywhere.
//
// Sources for the household steps: WHO "Guidelines for drinking-water quality" (4th ed., household
// treatment and safe storage), WHO/UNICEF household water treatment guidance, CDC emergency disinfection
// (boiling; household bleach), WHO oral rehydration guidance. Boiling kills germs; it does NOT remove
// chemicals (nitrate, salt, metals) — the advice changes when chemistry is the problem.

import { HEALTH_LIMITS } from './assess.js';

const T = (en, fr) => ({ en, fr });

export const LEVEL_WORD = {
  safe: T('Safe to drink', 'Bonne à boire'),
  caution: T('Treat it before drinking', 'À traiter avant de boire'),
  boil: T('Boil it before drinking', 'À faire bouillir avant de boire'),
  unsafe: T('Do not drink it', 'Ne pas la boire'),
};

const HEADLINE = {
  safe: T('You can drink this water. Keep it clean: store it covered.', "Vous pouvez boire cette eau. Gardez-la propre : conservez-la couverte."),
  caution: T('Treat this water before you drink it, especially for children.', "Traitez cette eau avant de la boire, surtout pour les enfants."),
  boil: T('Boil this water before you drink it or cook with it.', "Faites bouillir cette eau avant de la boire ou de cuisiner avec."),
  unsafe: T('Do not drink this water. Find another source if you can.', "Ne buvez pas cette eau. Trouvez une autre source si possible."),
  chemical: T('Do not drink this water: boiling will not fix it. Use another source for drinking and cooking.',
    "Ne buvez pas cette eau : la faire bouillir ne suffit pas. Utilisez une autre source pour boire et cuisiner."),
};

// the everyday uses, in the order people ask about them
export const USES = {
  drink: T('Drinking', 'Boire'),
  cook: T('Cooking', 'Cuisiner'),
  baby: T('Baby food & formula', 'Biberons et bouillies'),
  teeth: T('Brushing teeth', 'Se brosser les dents'),
  dishes: T('Washing dishes, fruit', 'Laver la vaisselle, les fruits'),
  bathe: T('Washing & bathing', 'Se laver'),
  laundry: T('Laundry', 'Lessive'),
  animals: T('Animals', 'Animaux'),
  garden: T('Watering vegetables eaten raw', 'Arroser les légumes mangés crus'),
};
const V = { yes: T('Yes', 'Oui'), treat: T('Treat first', "Traiter d'abord"), boil: T('Boil first', "Bouillir d'abord"), no: T('No', 'Non') };

// verdict per use and level. "treat" = boil, chlorinate or filter; "boil" = boil (or chlorinate) only.
const TABLE = {
  safe: { drink: 'yes', cook: 'yes', baby: 'boil', teeth: 'yes', dishes: 'yes', bathe: 'yes', laundry: 'yes', animals: 'yes', garden: 'yes' },
  caution: { drink: 'treat', cook: 'yes', baby: 'boil', teeth: 'treat', dishes: 'yes', bathe: 'yes', laundry: 'yes', animals: 'yes', garden: 'treat' },
  boil: { drink: 'boil', cook: 'boil', baby: 'boil', teeth: 'boil', dishes: 'treat', bathe: 'yes', laundry: 'yes', animals: 'yes', garden: 'no' },
  unsafe: { drink: 'no', cook: 'boil', baby: 'no', teeth: 'boil', dishes: 'treat', bathe: 'treat', laundry: 'yes', animals: 'treat', garden: 'no' },
  chemical: { drink: 'no', cook: 'no', baby: 'no', teeth: 'yes', dishes: 'yes', bathe: 'yes', laundry: 'yes', animals: 'treat', garden: 'treat' },
};
const NOTE = {
  baby: T('Babies get sick fastest: always use boiled, cooled water.', "Les bébés tombent malades plus vite : utilisez toujours de l'eau bouillie et refroidie."),
  bathe_unsafe: T("Wash with soap and do not swallow it; keep small children's faces dry.", "Lavez-vous au savon sans l'avaler ; évitez le visage des petits enfants."),
  bathe: T('Fine with soap; try not to swallow it.', "Possible avec du savon ; évitez de l'avaler."),
  dishes: T('Rinse with treated water, then dry in the sun.', "Rincez à l'eau traitée, puis séchez au soleil."),
  cook: T('Fine if the food boils for several minutes.', 'Possible si les aliments bouillent plusieurs minutes.'),
  cook_chem: T('Cooking does not remove chemicals: use another source.', "La cuisson n'enlève pas les produits chimiques : utilisez une autre source."),
  baby_chem: T('Babies are most at risk: use bottled water or water from a safe source. Boiling does not remove chemicals.', "Les bébés sont les plus exposés : utilisez de l'eau en bouteille ou d'une source sûre. L'ébullition n'enlève pas les produits chimiques."),
  garden: T('Germs stick to leaves that are eaten raw.', 'Les microbes restent sur les feuilles mangées crues.'),
  animals: T('Give animals the cleanest water you have.', "Donnez aux animaux l'eau la plus propre possible."),
};

const STEP = {
  settle: T('If it is cloudy, let it stand, then pour it through a clean folded cloth.', "Si elle est trouble, laissez-la reposer puis versez-la à travers un tissu propre plié."),
  boil: T('Bring it to a rolling boil for 1 minute (3 minutes in the high mountains). Let it cool with a lid on.',
    "Portez-la à gros bouillons pendant 1 minute (3 minutes en haute montagne). Laissez refroidir avec un couvercle."),
  chlorine: T('No fire? Add 2 drops of household bleach per litre (4 if cloudy), or 1 chlorine tablet as the packet says. Mix and wait 30 minutes.',
    "Pas de feu ? Ajoutez 2 gouttes d'eau de Javel par litre (4 si elle est trouble), ou 1 comprimé de chlore selon la notice. Mélangez et attendez 30 minutes."),
  sodis: T('Or fill clear plastic bottles and leave them in full sun for 6 hours (2 days if cloudy). Only for clear water.',
    "Ou remplissez des bouteilles en plastique transparent et laissez-les en plein soleil 6 heures (2 jours si nuageux). Seulement pour une eau claire."),
  store: T('Keep the water in a clean container with a lid. Pour it out; do not dip cups or hands in.',
    "Gardez l'eau dans un récipient propre avec couvercle. Versez-la ; ne plongez ni gobelet ni main dedans."),
  hands: T('Wash hands with soap before cooking, before eating and after the toilet.', 'Lavez-vous les mains au savon avant de cuisiner, avant de manger et après les toilettes.'),
  other_source: T('Use another source for drinking: a tested borehole, a protected well or bottled water.',
    "Pour boire, utilisez une autre source : un forage contrôlé, un puits protégé ou de l'eau en bouteille."),
  last_resort: T('If there is truly no other water, boil it as below — never drink it as it is.',
    "S'il n'y a vraiment aucune autre eau, faites-la bouillir comme ci-dessous — jamais telle quelle."),
  no_boil: T('Boiling, chlorine and cloth filters do not remove chemicals or salt. Do not use this water for drinking, cooking or babies.',
    "L'ébullition, le chlore et les filtres en tissu n'enlèvent pas les produits chimiques ni le sel. N'utilisez pas cette eau pour boire, cuisiner ou les bébés."),
  report: T('Tell your health centre or water committee, so the source can be tested and fixed.',
    "Prévenez votre centre de santé ou le comité de l'eau pour faire contrôler et réparer la source."),
};

const WARN = {
  outbreak: T('Cholera or diarrhoea has been reported nearby. If someone has diarrhoea, give ORS (or 6 level teaspoons of sugar + half a teaspoon of salt in 1 litre of safe water) and go to the health centre quickly.',
    "Du choléra ou des diarrhées ont été signalés près d'ici. En cas de diarrhée, donnez du SRO (ou 6 cuillères à café rases de sucre + une demi-cuillère de sel dans 1 litre d'eau sûre) et allez vite au centre de santé."),
  flood: T('Floods nearby can push latrine and street water into wells: treat all water for now.',
    "Des inondations proches peuvent faire entrer l'eau des latrines et des rues dans les puits : traitez toute l'eau pour l'instant."),
  worse: T('Heavy rain is expected in the coming days and the water may get worse: treat and store clean water now.',
    "De fortes pluies sont prévues ces prochains jours et l'eau peut se dégrader : traitez et stockez de l'eau propre dès maintenant."),
  better: T('Conditions are expected to improve over the coming days.', "La situation devrait s'améliorer dans les prochains jours."),
  surface: T('River and lake water always carries some germs: never drink it untreated.',
    "L'eau des rivières et des lacs contient toujours des microbes : ne la buvez jamais sans la traiter."),
  untested: T('No one has tested this water recently: this advice is an estimate from satellites, rain and health data.',
    "Personne n'a testé cette eau récemment : ce conseil est une estimation à partir des satellites, de la pluie et des données de santé."),
};

const ORDER = ['safe', 'caution', 'boil', 'unsafe'];
const SURFACE = new Set(['river', 'lake', 'reservoir', 'stream', 'canal', 'pond']);

/** Accepts the result of engine.assess() or a pilot site (which carries the assessment in `.live`). */
function facts(x) {
  const a = x.live || x, score = x.score?.level ? x.score : a.score;
  const sig = a.signals || {}, ft = sig.field_test?.readings || null;
  const comp = score.components || {};
  const top = score.drivers?.[0]?.factor;
  const used = ft && sig.field_test.used !== false;
  const chem = [];   // what is chemically wrong, in words people know
  if (used && (ft.nitrate_mg_l ?? 0) > 50) chem.push(T(`too much nitrate (${ft.nitrate_mg_l} mg/L, from fertiliser or latrines)`, `trop de nitrates (${ft.nitrate_mg_l} mg/L, engrais ou latrines)`));
  const mg = (k, en, fr) => { if (used && (ft[k] ?? 0) > HEALTH_LIMITS[k]) chem.push(T(`contaminated with ${en} (${ft[k]} mg/L)`, `contaminée par ${fr} (${ft[k]} mg/L)`)); };
  mg('arsenic_mg_l', 'arsenic', "l'arsenic"); mg('fluoride_mg_l', 'fluoride', 'le fluorure'); mg('lead_mg_l', 'lead', 'le plomb');
  if (used && (ft.conductivity_us_cm ?? 0) > 2500) chem.push(T('too salty', 'trop salée'));
  if (used && ft.ph != null && ft.ph < 6) chem.push(T(`too acidic (pH ${ft.ph})`, `trop acide (pH ${ft.ph})`));
  if (used && ft.ph != null && ft.ph > 9.5) chem.push(T(`too alkaline (pH ${ft.ph})`, `trop basique (pH ${ft.ph})`));
  const chemical = chem.length > 0 || (top === 'chemistry' && (comp.chemistry ?? 0) >= 0.55 && score.level !== 'safe');
  if (chemical && !chem.length) chem.push(T('poor water chemistry', 'mauvaise qualité chimique'));
  const fc = (x.forecast || a.forecast || []).slice(0, 7);
  const minAhead = fc.length ? Math.min(...fc.map((d) => d.p50)) : null, maxAhead = fc.length ? Math.max(...fc.map((d) => d.p50)) : null;
  return {
    level: score.level, score: score.score, chemical,
    surface: SURFACE.has(sig.source_type || x.source_type),
    cloudy: ft ? (ft.turbidity_ntu ?? 0) > 5 : SURFACE.has(sig.source_type || x.source_type),
    tested: !!(sig.field_test && sig.field_test.days_ago != null && sig.field_test.days_ago <= 30),
    outbreak: (sig.outbreak_news || []).length > 0 || (comp.outbreak ?? 0) >= 0.3,
    flood: (sig.floods_nearby || []).length > 0 || !!sig.river?.high_now || !!sig.river?.flood_ahead,
    worse: minAhead != null && minAhead <= score.score - 8,
    better: maxAhead != null && maxAhead >= score.score + 8 && score.level !== 'safe',
    drivers: score.drivers || [], chem,
  };
}

/**
 * The full guidance for one place, in both languages.
 * { level, kind, headline, uses[], steps[], warnings[], why, sms{en,fr}, voice{en,fr}[] }
 */
export function guidance(x) {
  const f = facts(x);
  const kind = f.chemical ? 'chemical' : f.level;
  const table = TABLE[kind];
  const uses = Object.keys(USES).map((k) => {
    const v = table[k];
    let note = null;
    if (k === 'baby') note = kind === 'chemical' ? NOTE.baby_chem : NOTE.baby;
    else if (k === 'bathe' && v !== 'yes' && kind !== 'chemical') note = NOTE.bathe_unsafe;
    else if (k === 'bathe' && (kind === 'boil' || kind === 'caution')) note = NOTE.bathe;
    else if (k === 'dishes' && v === 'treat') note = NOTE.dishes;
    else if (k === 'cook' && kind === 'chemical') note = NOTE.cook_chem;
    else if (k === 'cook' && v === 'boil') note = NOTE.cook;
    else if (k === 'garden' && v !== 'yes' && kind !== 'chemical') note = NOTE.garden;
    else if (k === 'animals' && v === 'treat') note = NOTE.animals;
    return { use: k, label: USES[k], verdict: v, word: V[v], note };
  });

  const steps = [];
  if (kind === 'chemical') steps.push(STEP.no_boil, STEP.other_source, STEP.report);
  else {
    if (kind === 'unsafe') steps.push(STEP.other_source, STEP.last_resort);
    if (kind !== 'safe') {
      if (f.cloudy) steps.push(STEP.settle);
      steps.push(STEP.boil, STEP.chlorine);
      if (kind === 'caution' && !f.cloudy) steps.push(STEP.sodis);
    }
    steps.push(STEP.store, STEP.hands);
    if (kind === 'unsafe') steps.push(STEP.report);
  }

  const warnings = [];
  if (f.outbreak) warnings.push(WARN.outbreak);
  if (f.flood) warnings.push(WARN.flood);
  if (f.worse) warnings.push(WARN.worse); else if (f.better) warnings.push(WARN.better);
  if (f.surface && kind === 'safe') warnings.push(WARN.surface);
  if (!f.tested) warnings.push(WARN.untested);

  const d = f.drivers[0];
  let why = d ? T(`Main reason: ${d.en}.`, `Raison principale : ${d.fr}.`) : null;
  if (f.chemical) {
    const c = f.chem.map((x) => x.en).join(', '), cf = f.chem.map((x) => x.fr).join(', ');
    const germs = f.drivers.find((x) => x.factor === 'microbial');
    why = T(`Main reasons: the water is ${c}${germs ? `, and ${germs.en}` : ''}.`, `Raisons principales : l'eau est ${cf}${germs ? `, et ${germs.fr}` : ''}.`);
  }
  const headline = HEADLINE[kind];
  const word = kind === 'chemical' ? LEVEL_WORD.unsafe : LEVEL_WORD[f.level];

  const short = (lang) => {   // one line of "what to do", for SMS and voice
    if (kind === 'chemical') return lang === 'fr' ? "Ne pas boire ni cuisiner avec : l'ébullition ne suffit pas. Utilisez une autre source." : 'Do not drink or cook with it: boiling does not help. Use another source.';
    if (kind === 'safe') return lang === 'fr' ? 'Bonne à boire. Gardez-la couverte. Pour les bébés, faites bouillir.' : 'Fine to drink. Keep it covered. Boil it for babies.';
    const s = lang === 'fr' ? "Faites bouillir 1 min ou mettez 2 gouttes d'eau de Javel par litre et attendez 30 min." : 'Boil 1 min, or add 2 drops of bleach per litre and wait 30 min.';
    if (kind === 'unsafe') return (lang === 'fr' ? 'Ne pas boire. Autre source si possible ; sinon : ' : 'Do not drink. Use another source; if none: ') + s;
    return s;
  };
  const sms = Object.fromEntries(['en', 'fr'].map((l) => [l, `${word[l].toUpperCase()}. ${short(l)}${f.outbreak ? (l === 'fr' ? ' Choléra signalé : SRO + centre de santé si diarrhée.' : ' Cholera reported: ORS + health centre if diarrhoea.') : ''}`]));
  const voice = Object.fromEntries(['en', 'fr'].map((l) => [l, [headline[l], ...steps.slice(0, 4).map((s) => s[l]), ...warnings.slice(0, 1).map((w) => w[l])]]));

  return { level: f.level, kind, score: f.score, word, headline, why, uses, steps, warnings, sms, voice, boil_helps: kind !== 'chemical',
    sources: 'WHO Guidelines for drinking-water quality (household treatment, safe storage); CDC emergency disinfection; WHO ORS guidance.' };
}

/** Plain text for chat channels (Telegram, web chat, voice agent tools). */
export function guidanceText(g, lang = 'en', { full = true } = {}) {
  const L = (o) => o?.[lang] || o?.en || '';
  const icon = { yes: '✅', treat: '⚠️', boil: '🔥', no: '⛔' };
  const lines = [L(g.headline)];
  if (g.why) lines.push(L(g.why));
  if (full) {
    lines.push('', lang === 'fr' ? 'Pour quoi puis-je l’utiliser ?' : 'What can I use it for?');
    for (const u of g.uses) lines.push(`${icon[u.verdict]} ${L(u.label)}: ${L(u.word)}${u.note ? ` — ${L(u.note)}` : ''}`);
    lines.push('', lang === 'fr' ? 'Comment la rendre sûre :' : 'How to make it safe:');
    g.steps.forEach((s, i) => lines.push(`${i + 1}. ${L(s)}`));
  }
  if (g.warnings.length) { lines.push(''); for (const w of g.warnings) lines.push(`❗ ${L(w)}`); }
  return lines.join('\n');
}

export const worseThan = (a, b) => ORDER.indexOf(a) > ORDER.indexOf(b);
