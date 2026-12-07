// JalMaji by phone: an interactive voice response (IVR) flow for people who cannot read, have no smartphone
// or no data. One state machine drives both the in-browser call simulator (/call) and a real telephone line
// (the /api/ivr/voice adapter speaks Africa's Talking voice XML; any provider with "say + get digits" fits).
//
//   welcome -> language (1 English, 2 Français) -> main menu
//     code + #   check a pilot water point by its code on the keypad (DLA-WOU = 352968, as on any phone)
//     0          check the place you are calling from (live, any point on Earth)
//     7          report a problem at a water point
//   verdict -> 1 repeat · 2 SMS · 3 report a problem here · 0 main menu
import { randomUUID } from 'node:crypto';

const T9 = { A: 2, B: 2, C: 2, D: 3, E: 3, F: 3, G: 4, H: 4, I: 4, J: 5, K: 5, L: 5, M: 6, N: 6, O: 6, P: 7, Q: 7, R: 7, S: 7, T: 8, U: 8, V: 8, W: 9, X: 9, Y: 9, Z: 9 };
export const keypadCode = (id) => id.replace(/[^A-Z]/gi, '').toUpperCase().split('').map((c) => T9[c]).join('');

const LEVEL = { en: { safe: 'safe to drink', caution: 'use with care', boil: 'boil before drinking', unsafe: 'do not drink' },
  fr: { safe: 'eau sûre', caution: 'à utiliser avec prudence', boil: 'à faire bouillir avant de boire', unsafe: 'ne pas boire' } };
const KINDS = ['smell', 'colour', 'illness', 'broken', 'dry'];

const S = {
  en: {
    welcome: 'Welcome to JalMaji, know your water before you drink it.',
    lang: 'For English, press 1. Pour le français, appuyez sur 2.',
    menu: 'To check a water point, type the number painted on it, then press hash. To check the place you are calling from, press 0. To report a problem, press 7.',
    wait: 'Please wait a few seconds while we check the satellites, the rain and the rivers.',
    unknownCode: 'Sorry, we did not find that water point. Please try again.',
    noLocation: 'Sorry, we cannot see where you are calling from. Please type the number of your water point instead.',
    verdict: (n, lvl, why, adv) => `${n}. Today's verdict: ${lvl}. ${why ? `The main reason is ${why}. ` : ''}${adv}`,
    after: 'To hear this again, press 1. To get it by text message, press 2. To report a problem here, press 3. For the main menu, press 0.',
    sms: 'We have sent you a text message. Goodbye, and stay safe.',
    report: 'What did you notice? Bad smell, press 1. Strange colour, press 2. People are sick, press 3. Broken pump or tap, press 4. The source is dry, press 5.',
    reportCode: 'Type the number of the water point, then press hash.',
    thanks: (ref) => `Thank you. Your report has been sent to the health district. Your reference is ${ref.split('').join(' ')}. Goodbye.`,
    invalid: 'Sorry, that is not one of the choices.',
    bye: 'Goodbye.',
  },
  fr: {
    welcome: "Bienvenue chez JalMaji : connaissez votre eau avant de la boire.",
    lang: 'For English, press 1. Pour le français, appuyez sur 2.',
    menu: "Pour vérifier un point d'eau, tapez le numéro peint dessus, puis dièse. Pour vérifier l'endroit d'où vous appelez, appuyez sur 0. Pour signaler un problème, appuyez sur 7.",
    wait: 'Veuillez patienter quelques secondes : nous consultons les satellites, la pluie et les rivières.',
    unknownCode: "Désolé, nous n'avons pas trouvé ce point d'eau. Veuillez réessayer.",
    noLocation: "Désolé, nous ne voyons pas d'où vous appelez. Tapez plutôt le numéro de votre point d'eau.",
    verdict: (n, lvl, why, adv) => `${n}. Verdict du jour : ${lvl}. ${why ? `La raison principale : ${why}. ` : ''}${adv}`,
    after: 'Pour réécouter, appuyez sur 1. Pour le recevoir par SMS, appuyez sur 2. Pour signaler un problème ici, appuyez sur 3. Pour le menu principal, appuyez sur 0.',
    sms: 'Nous vous avons envoyé un SMS. Au revoir et prenez soin de vous.',
    report: "Qu'avez-vous remarqué ? Mauvaise odeur, 1. Couleur étrange, 2. Des personnes sont malades, 3. Pompe ou robinet cassé, 4. La source est à sec, 5.",
    reportCode: "Tapez le numéro du point d'eau, puis dièse.",
    thanks: (ref) => `Merci. Votre signalement a été transmis au district de santé. Votre référence est ${ref.split('').join(' ')}. Au revoir.`,
    invalid: "Désolé, ce choix n'existe pas.",
    bye: 'Au revoir.',
  },
};

export function createIvr({ pilot, engine, reports, ttlMs = 15 * 60e3 }) {
  const sessions = new Map();
  const sweep = () => { const now = Date.now(); for (const [k, v] of sessions) if (now - v.at > ttlMs) sessions.delete(k); };

  const sites = () => pilot.sites.map((s) => ({ ...s, keypad: keypadCode(s.id) }));
  const byKeypad = (digits) => sites().find((s) => s.keypad === digits || s.id.replace('-', '') === String(digits).toUpperCase());

  function sayVerdict(st, name, score) {
    const L = S[st.lang], d = score.drivers[0];
    st.last = { name, level: score.level, score: score.score, why: d ? d[st.lang] : null, advice: score.advice[st.lang] };
    return L.verdict(name, LEVEL[st.lang][score.level], st.last.why, st.last.advice);
  }
  const smsText = (st) => {
    const l = st.last; if (!l) return null;
    const head = st.lang === 'fr' ? { safe: 'OK', caution: 'PRUDENCE', boil: 'FAITES BOUILLIR', unsafe: 'NE PAS BOIRE' } : { safe: 'OK', caution: 'CAUTION', boil: 'BOIL WATER', unsafe: 'DO NOT DRINK' };
    return `JalMaji ${l.name}: ${head[l.level]} (${Math.round(l.score)}/100). ${l.advice}`.slice(0, 300);
  };

