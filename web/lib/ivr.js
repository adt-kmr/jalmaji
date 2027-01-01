// Aquora by phone: an interactive voice response (IVR) flow for people who cannot read, have no smartphone
// or no data. One state machine drives both the in-browser call simulator (/call) and a real telephone line
// (the /api/ivr/voice adapter speaks Africa's Talking voice XML; any provider with "say + get digits" fits).
//
//   welcome -> language (1 English, 2 Français) -> main menu
//     code + #   check a pilot water point by its code on the keypad (DLA-WOU = 352968, as on any phone)
//     0          check the place you are calling from (live, any point on Earth)
//     7          report a problem at a water point
//   verdict -> 1 repeat · 2 SMS · 3 report a problem here · 4 what to do with this water · 0 main menu
import { randomUUID } from 'node:crypto';
import { guidance } from './guide.js';

const T9 = { A: 2, B: 2, C: 2, D: 3, E: 3, F: 3, G: 4, H: 4, I: 4, J: 5, K: 5, L: 5, M: 6, N: 6, O: 6, P: 7, Q: 7, R: 7, S: 7, T: 8, U: 8, V: 8, W: 9, X: 9, Y: 9, Z: 9 };
export const keypadCode = (id) => id.replace(/[^A-Z]/gi, '').toUpperCase().split('').map((c) => T9[c]).join('');

const LEVEL = { en: { safe: 'safe to drink', caution: 'use with care', boil: 'boil before drinking', unsafe: 'do not drink' },
  fr: { safe: 'eau sûre', caution: 'à utiliser avec prudence', boil: 'à faire bouillir avant de boire', unsafe: 'ne pas boire' } };
const KINDS = ['smell', 'colour', 'illness', 'broken', 'dry'];

const S = {
  en: {
    welcome: 'Welcome to Aquora, know your water before you drink it.',
    lang: 'For English, press 1. Pour le français, appuyez sur 2.',
    menu: 'To check a water point, type the number painted on it, then press hash. To check the place you are calling from, press 0. To report a problem, press 7.',
    wait: 'Please wait a few seconds while we check the satellites, the rain and the rivers.',
    unknownCode: 'Sorry, we did not find that water point. Please try again.',
    noLocation: 'Sorry, we cannot see where you are calling from. Please type the number of your water point instead.',
    verdict: (n, lvl, why, adv) => `${n}. Today's verdict: ${lvl}. ${why ? `The main reason is ${why}. ` : ''}${adv}`,
    after: 'To hear what to do with this water, press 4. To hear this again, press 1. To get it by text message, press 2. To report a problem here, press 3. For the main menu, press 0.',
    howIntro: 'Here is what to do.',
    sms: 'We are sending you a text message. Goodbye, and stay safe.',
    noSms: (t) => `Text messages are not available on this line. Please note: ${t} Goodbye.`,
    report: 'What did you notice? Bad smell, press 1. Strange colour, press 2. People are sick, press 3. Broken pump or tap, press 4. The source is dry, press 5.',
    reportCode: 'Type the number of the water point, then press hash.',
    thanks: (ref) => `Thank you. Your report is recorded. If someone is sick, go to the health centre now. Your reference is ${ref.split('').join(' ')}. Goodbye.`,
    invalid: 'Sorry, that is not one of the choices.',
    bye: 'Goodbye.',
  },
  fr: {
    welcome: "Bienvenue chez Aquora : connaissez votre eau avant de la boire.",
    lang: 'For English, press 1. Pour le français, appuyez sur 2.',
    menu: "Pour vérifier un point d'eau, tapez le numéro peint dessus, puis dièse. Pour vérifier l'endroit d'où vous appelez, appuyez sur 0. Pour signaler un problème, appuyez sur 7.",
    wait: 'Veuillez patienter quelques secondes : nous consultons les satellites, la pluie et les rivières.',
    unknownCode: "Désolé, nous n'avons pas trouvé ce point d'eau. Veuillez réessayer.",
    noLocation: "Désolé, nous ne voyons pas d'où vous appelez. Tapez plutôt le numéro de votre point d'eau.",
    verdict: (n, lvl, why, adv) => `${n}. Verdict du jour : ${lvl}. ${why ? `La raison principale : ${why}. ` : ''}${adv}`,
    after: 'Pour savoir quoi faire avec cette eau, appuyez sur 4. Pour réécouter, appuyez sur 1. Pour le recevoir par SMS, appuyez sur 2. Pour signaler un problème ici, appuyez sur 3. Pour le menu principal, appuyez sur 0.',
    howIntro: 'Voici quoi faire.',
    sms: 'Nous vous envoyons un SMS. Au revoir et prenez soin de vous.',
    noSms: (t) => `Les SMS ne sont pas disponibles sur cette ligne. À retenir : ${t} Au revoir.`,
    report: "Qu'avez-vous remarqué ? Mauvaise odeur, 1. Couleur étrange, 2. Des personnes sont malades, 3. Pompe ou robinet cassé, 4. La source est à sec, 5.",
    reportCode: "Tapez le numéro du point d'eau, puis dièse.",
    thanks: (ref) => `Merci. Votre signalement est enregistré. Si quelqu'un est malade, allez tout de suite au centre de santé. Votre référence est ${ref.split('').join(' ')}. Au revoir.`,
    invalid: "Désolé, ce choix n'existe pas.",
    bye: 'Au revoir.',
  },
};

/** Sessions in memory: fine for one process. With PostgreSQL a shared pgKV is passed in instead, so any instance can answer the next key press. */
function memorySessions(ttlMs) {
  const m = new Map();
  return { get: (k) => m.get(k), delete: (k) => m.delete(k),
    set(k, v) { const now = Date.now(); if (m.size > 5000) for (const [i, x] of m) if (now - x.at > ttlMs) m.delete(i); if (m.size > 20000) m.delete(m.keys().next().value); m.set(k, v); } };
}

export function createIvr({ pilot, engine, reports, ttlMs = 15 * 60e3, sessions = memorySessions(ttlMs), sendSms = null }) {

  const sites = () => pilot.sites.map((s) => ({ ...s, keypad: keypadCode(s.id) }));
  const byKeypad = (digits) => sites().find((s) => s.keypad === digits || s.id.replace('-', '') === String(digits).toUpperCase());

  // x is a pilot site or a live assessment: both carry the Safety Score, and the guidance layer turns it
  // into "what do I do with this water" (the same words as the web, SMS and Telegram)
  function sayVerdict(st, name, x) {
    const L = S[st.lang], score = x.score, d = score.drivers[0], g = guidance(x);
    const lvl = g.kind === 'chemical' ? 'unsafe' : score.level;
    st.last = { name, level: lvl, score: score.score, why: d ? d[st.lang] : null, advice: g.headline[st.lang], how: g.voice[st.lang].slice(1), sms: g.sms[st.lang] };
    st.last.text = L.verdict(name, LEVEL[st.lang][lvl], st.last.why, st.last.advice);
    return st.last.text;
  }
  const smsText = (st) => {
    const l = st.last; if (!l) return null;
    return `Aquora ${l.name} (${Math.round(l.score)}/100): ${l.sms}`.slice(0, 300);
  };

  /**
   * One turn of the call. `input` is what the caller did: digits typed (string), or { text } spoken.
   * Returns what to say, what to expect next, and side effects (sms, report) for the channel to deliver.
   */
  async function turn(id, input = null, ctx = {}) {
    let st = id && await sessions.get(id);
    if (st && Date.now() - st.at > ttlMs) st = null;
    if (st) {
      const r = await step(st, input, ctx);
      if (r.end) await sessions.delete(st.id); else await sessions.set(st.id, st);
      return r;
    }
    { st = { id: ctx.id || randomUUID(), state: 'lang', lang: 'en', at: Date.now(), lat: ctx.lat ?? null, lon: ctx.lon ?? null }; await sessions.set(st.id, st);
      return { session: st.id, say: [S.en.welcome, S.en.lang], lang: 'en', expect: { digits: 1 } }; }
  }

  async function step(st, input, ctx) {
    st.at = Date.now();
    if (ctx.lat != null) { st.lat = ctx.lat; st.lon = ctx.lon; }
    const L = () => S[st.lang], out = (say, expect, extra = {}) => ({ session: st.id, say: [].concat(say), lang: st.lang, expect, ...extra });
    const menu = (pre = []) => { st.state = 'menu'; return out([...pre, L().menu], { digits: 8, finishOn: '#', speech: true }); };
    const after = (pre, extra = {}) => { st.state = 'after'; return out([...pre, L().after], { digits: 1 }, extra); };
    const digits = typeof input === 'string' ? input.replace(/[^0-9*#]/g, '') : '';
    const spoken = input && typeof input === 'object' && input.text ? String(input.text).slice(0, 80) : null;

    switch (st.state) {
      case 'lang':
        if (digits === '1' || digits === '2') { st.lang = digits === '2' ? 'fr' : 'en'; return menu(); }
        return out([S.en.invalid, S.en.lang], { digits: 1 });

      case 'menu': {
        if (spoken) {   // a town or water point said out loud
          const q = spoken.toLowerCase();
          const hit = sites().find((s) => q.includes(s.city.toLowerCase()) || q.includes(s.name.toLowerCase().split(' ')[0]));
          if (hit) return after([sayVerdict(st, hit.name, hit)]);
          const places = await engine.search(spoken).catch(() => []);
          if (!places.length) return menu([L().unknownCode]);
          const p = places[0], r = await engine.assess(p.lat, p.lon, { name: p.name });
          return after([sayVerdict(st, `${p.name}${p.country ? `, ${p.country}` : ''}`, r)], { checked: { lat: p.lat, lon: p.lon, name: p.name } });
        }
        const d = digits.replace('#', '');
        if (d === '0') {
          if (st.lat == null) return menu([L().noLocation]);
          const r = await engine.assess(st.lat, st.lon);
          return after([sayVerdict(st, r.country?.name ? (st.lang === 'fr' ? `Votre position, ${r.country.name}` : `Your location, ${r.country.name}`) : '', r)]);
        }
        if (d === '7') { st.state = 'reportCode'; return out(L().reportCode, { digits: 8, finishOn: '#' }); }
        const s = byKeypad(d);
        if (!s) return menu([L().unknownCode]);
        st.site = s.id;
        return after([sayVerdict(st, s.name, s)]);
      }

      case 'after':
        if (digits === '1') return after([st.last.text]);
        if (digits === '4') return after([L().howIntro, ...st.last.how]);
        if (digits === '2') { return out(L().sms, null, { end: true, sms: smsText(st) }); }
        if (digits === '3') { if (!st.site) { st.state = 'reportCode'; return out(L().reportCode, { digits: 8, finishOn: '#' }); } st.state = 'report'; return out(L().report, { digits: 1 }); }
        if (digits === '0') return menu();
        return after([L().invalid]);

      case 'reportCode': {
        const s = byKeypad(digits.replace('#', ''));
        if (!s) return out([L().unknownCode, L().reportCode], { digits: 8, finishOn: '#' });
        st.site = s.id; st.state = 'report'; return out(L().report, { digits: 1 });
      }

      case 'report': {
        const k = KINDS[+digits - 1];
        if (!k) return out([L().invalid, L().report], { digits: 1 });
        const row = await reports.add({ site_id: st.site, kind: k, note: st.lang === 'fr' ? 'Signalé par téléphone (Aquora appel)' : 'Reported by phone (Aquora call line)' });
        const ref = String(row.id || row.created_at || Date.now()).replace(/[^0-9A-Za-z]/g, '').slice(-4).toUpperCase();
        return out(L().thanks(ref), null, { end: true, report: { site_id: st.site, kind: k, ref } });
      }
      default: return out(L().bye, null, { end: true });
    }
  }

  /** Africa's Talking voice callback: same flow, spoken by the provider over a real phone line. */
  async function voiceXml({ sessionId, dtmfDigits, callerNumber = null }) {
    const key = `at:${String(sessionId).slice(0, 80)}`;
    const r = await turn(key, dtmfDigits || null, { id: key });
    if (r.sms) {   // never say "we are sending a text" unless a provider really accepted it
      const sent = sendSms && /^\+\d{8,15}$/.test(callerNumber || '') ? await sendSms(callerNumber, r.sms).then(() => true, () => false) : false;
      if (!sent) r.say = [S[r.lang].noSms(r.sms)];
    }
    const x = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
    const voice = r.lang === 'fr' ? ' voice="fr-FR-Standard-A"' : '';
    const say = r.say.map((s) => `<Say${voice}>${x(s)}</Say>`).join('');
    if (r.end || !r.expect) return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}</Response>`;
    return `<?xml version="1.0" encoding="UTF-8"?><Response><GetDigits timeout="20" numDigits="${r.expect.digits}"${r.expect.finishOn ? ` finishOnKey="${r.expect.finishOn}"` : ''}>${say}</GetDigits></Response>`;
  }

  return { turn, voiceXml, keypadCodes: () => sites().map((s) => ({ id: s.id, name: s.name, city: s.city, keypad: s.keypad })) };
}
