// A small client for the Aquora server, used by the voice agent's tools.
// Every fact the voice agent speaks comes from here: the same assistant that answers on Telegram,
// the web chat and the keypad phone line (POST /api/assistant). The voice model only talks.
// No dependencies, so it runs and is tested without installing LiveKit.
import { createHmac } from 'node:crypto';

export interface AssistantButton { label: string; action: string }
export interface AssistantMessage { text: string; buttons?: AssistantButton[][]; location?: boolean; points?: { lat: number; lon: number; title: string }[] }
export interface AssistantReply { lang: 'en' | 'fr'; messages: AssistantMessage[] }

export type ReportKind = 'smell' | 'colour' | 'illness' | 'broken' | 'dry';

export interface AquoraOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Shared with the server (VOICE_AGENT_TOKEN): proves these calls come from the voice agent. */
  token?: string;
}

/** Turns the chat-style reply into something a voice can say: no emoji, no buttons, no bullet marks. */
export function forVoice(reply: AssistantReply, maxChars = 900): string {
  const text = reply.messages
    .map((m) => m.text)
    .join('\n')
    .replace(/\p{Extended_Pictographic}️?/gu, '')
    .replace(/^[ \t]+/gm, '')
    .replace(/^[•\-–]\s*/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\s*·\s*/g, ', ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return text.length > maxChars ? `${text.slice(0, text.lastIndexOf('.', maxChars) + 1 || maxChars)}` : text;
}

export function createAquora({ baseUrl = process.env.AQUORA_URL ?? 'http://127.0.0.1:3000', fetchImpl = fetch, timeoutMs = 45000, token = process.env.VOICE_AGENT_TOKEN ?? '' }: AquoraOptions = {}) {
  const root = baseUrl.replace(/\/+$/, '');

  async function post(user: string, body: Record<string, unknown>): Promise<AssistantReply> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${root}/api/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-aquora-agent': token } : {}) },
        body: JSON.stringify({ user, channel: 'voice', ...body }),
        signal: ctl.signal,
      });
      if (!r.ok) throw new Error(`Aquora answered ${r.status}`);
      return (await r.json()) as AssistantReply;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The caller's id on the Aquora side: a keyed hash, so nobody can work back from it to the phone number. */
  const userId = (callerId: string) => `v${createHmac('sha256', token || 'development').update(callerId).digest('hex').slice(0, 40)}`;

  return {
    userId,
    /** Anything the caller said: a town, a code painted on the water point, or a question. */
    ask: (user: string, text: string, lang?: 'en' | 'fr') => post(user, { text, ...(lang ? { lang } : {}) }),
    /** A water point by the code painted on it (e.g. DLA-WOU) or its keypad number. */
    site: (user: string, code: string) => post(user, { text: code }),
    /** Where the caller is, when the phone network gives it. */
    at: (user: string, lat: number, lon: number) => post(user, { location: { lat, lon } }),
    /** Follow-ups on the last place checked in this call. */
    howToUse: (user: string) => post(user, { action: 'use' }),
    forecast: (user: string) => post(user, { action: 'forecast' }),
    nearby: (user: string) => post(user, { action: 'nearby' }),
    report: (user: string, kind: ReportKind) => post(user, { action: `kind:${kind}` }),
    language: (user: string) => post(user, { action: 'lang' }),
    features: async () => {
      const r = await fetchImpl(`${root}/api/assistant/features`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`Aquora answered ${r.status}`);
      return (await r.json()) as { features: { command: string; title: { en: string; fr: string } }[] };
    },
  };
}
export type Aquora = ReturnType<typeof createAquora>;
