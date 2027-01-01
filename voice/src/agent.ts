// Aquora voice agent: a person calls (phone line over SIP, or the browser), speaks in English, French or
// Pidgin, and hears whether their water is safe and what to do with it.
//
// Adapted from the caller module (LiveKit Agents + Gemini native-audio realtime model). What changed:
//  - the prompt is for Cameroon's water, not Indian government services (src/prompt.ts);
//  - the model gets tools that call the Aquora server, so every verdict it speaks comes from the
//    Aquora engine (the same assistant as Telegram, the web chat and the keypad line);
//  - phone callers get telephony noise cancellation, and their number never leaves this process.
import { type JobContext, type JobProcess, ServerOptions, cli, defineAgent, llm, metrics, voice } from '@livekit/agents';
import * as google from '@livekit/agents-plugin-google';
import * as livekit from '@livekit/agents-plugin-livekit';
import * as silero from '@livekit/agents-plugin-silero';
import { BackgroundVoiceCancellation, TelephonyBackgroundVoiceCancellation } from '@livekit/noise-cancellation-node';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { type Aquora, createAquora, forVoice } from './aquora.js';
import { GREETING, INSTRUCTIONS } from './prompt.js';

dotenv.config({ path: '.env.local' });

const REQUIRED = ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'GOOGLE_API_KEY'];
const MODEL = process.env.VOICE_MODEL ?? 'gemini-2.5-flash-native-audio-preview-12-2025';
const VOICE = process.env.VOICE_NAME ?? 'Charon';

/** The tools the voice model may call. Each one asks Aquora and returns text ready to be spoken. */
export function waterTools(jm: Aquora, user: string) {
  const say = async (p: Promise<Parameters<typeof forVoice>[0]>) => {
    try { return forVoice(await p); }
    catch (e) { return `TOOL_FAILED (${(e as Error).message}). Tell the caller you cannot check right now and give the safe default.`; }
  };
  return {
    check_place: llm.tool({
      description: 'Check the water at a town, village, river, lake or water point the caller names. Returns the verdict and what to do.',
      parameters: z.object({ place: z.string().describe('The place as the caller said it, e.g. "Edéa", "Wouri river at Bonabéri", "Garoua"') }),
      execute: async ({ place }) => say(jm.ask(user, place)),
    }),
    check_site: llm.tool({
      description: 'Check a Aquora pilot water point by the code painted on it (like DLA-WOU) or its keypad number (like 3529).',
      parameters: z.object({ code: z.string() }),
      execute: async ({ code }) => say(jm.site(user, code)),
    }),
    how_to_use: llm.tool({
      description: 'What to do with the water last checked in this call: drinking, cooking, babies, washing, animals, gardens, and how to make it safe.',
      parameters: z.object({}),
      execute: async () => say(jm.howToUse(user)),
    }),
    forecast: llm.tool({
      description: 'The next 7 days for the water last checked: will it get better or worse.',
      parameters: z.object({}),
      execute: async () => say(jm.forecast(user)),
    }),
    nearby: llm.tool({
      description: 'Mapped water points near the place last checked (from OpenStreetMap; not tested).',
      parameters: z.object({}),
      execute: async () => say(jm.nearby(user)),
    }),
    report: llm.tool({
      description: 'Report a problem at the water point last checked. It reaches the Aquora dashboard and the health team. Returns a reference number to read to the caller.',
      parameters: z.object({ kind: z.enum(['smell', 'colour', 'illness', 'broken', 'dry']) }),
      execute: async ({ kind }) => say(jm.report(user, kind)),
    }),
    ask: llm.tool({
      description: 'Any other question about water safety or the place checked, answered from the same facts. Pass the caller’s own words.',
      parameters: z.object({ question: z.string(), lang: z.enum(['en', 'fr']).optional() }),
      execute: async ({ question, lang }) => say(jm.ask(user, question, lang)),
    }),
  };
}

class WaterAgent extends voice.Agent {
  constructor(jm: Aquora, user: string) {
    super({ instructions: INSTRUCTIONS, tools: waterTools(jm, user) });
  }
}

export default defineAgent({
  prewarm: async (proc: JobProcess) => { proc.userData.vad = await silero.VAD.load(); },
  entry: async (ctx: JobContext) => {
    const jm = createAquora();
    await ctx.connect();
    const caller = await ctx.waitForParticipant();
    // a phone call arrives as a SIP participant; its number is used only to keep the conversation
    // together on the Aquora side, and only as a one-way token
    const isPhone = caller.kind === 2 /* ParticipantKind.SIP */ || Boolean(caller.attributes?.['sip.phoneNumber']);
    const user = jm.userId(caller.attributes?.['sip.phoneNumber'] || caller.identity);

    const session = new voice.AgentSession({
      llm: new google.beta.realtime.RealtimeModel({ model: MODEL, voice: VOICE, temperature: 0.6, apiKey: process.env.GOOGLE_API_KEY!, instructions: INSTRUCTIONS }),
      turnDetection: new livekit.turnDetector.MultilingualModel(),
      vad: ctx.proc.userData.vad as silero.VAD,
    });
    const usage = new metrics.UsageCollector();
    session.on(voice.AgentSessionEventTypes.MetricsCollected, (ev) => { usage.collect(ev.metrics); });
    session.on(voice.AgentSessionEventTypes.Error, (err) => console.error('[aquora-voice] session error:', err));
    ctx.addShutdownCallback(async () => console.log(`[aquora-voice] usage ${JSON.stringify(usage.getSummary())}`));

    await session.start({
      agent: new WaterAgent(jm, user),
      room: ctx.room,
      inputOptions: { noiseCancellation: isPhone ? TelephonyBackgroundVoiceCancellation() : BackgroundVoiceCancellation() },
    });
    const lang = process.env.VOICE_DEFAULT_LANG === 'fr' ? 'fr' : 'en';
    await session.generateReply({ instructions: `Greet the caller with: "${GREETING[lang]}" Then, in one short sentence in the other language, say they can also speak ${lang === 'fr' ? 'English' : 'French'}.` });
  },
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // the image build downloads the turn-detection files; that needs no account
  const missing = process.argv.includes('download-files') ? [] : REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(`[aquora-voice] missing ${missing.join(', ')} in .env.local (see .env.example)`);
    process.exit(1);
  }
  cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url), agentName: process.env.AGENT_NAME ?? 'aquora-voice' }));
}
