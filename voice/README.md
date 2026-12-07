# JalMaji voice agent

A person calls and speaks in English, French or Cameroonian Pidgin. They hear whether their water is safe and exactly what to do with it.

This is the caller module (LiveKit Agents + Gemini native-audio realtime model), adapted from its original use (a companion for rural Indian citizens, government services) to JalMaji.

## Was the caller module valid for JalMaji?

| Part | Verdict | What we did |
|---|---|---|
| LiveKit Agents pipeline (VAD, multilingual turn detection, noise cancellation) | Valid as is | Kept. Phone callers get the telephony noise filter. |
| Gemini native-audio realtime model | Valid for English and French, workable for Pidgin; weak for Fulfulde, Ewondo, Duala and other local languages | Kept, behind `VOICE_MODEL`. The prompt tells the agent to admit when it does not speak a language well and to point to the keypad line. |
| Prompt (India, Hindi, government schemes) | Not applicable | Rewritten for Cameroon's water ([src/prompt.ts](src/prompt.ts)). |
| No tools: the model answered from its own knowledge | Not acceptable for water safety: it could invent a verdict | Added 7 tools ([src/agent.ts](src/agent.ts)). Each calls the JalMaji server, so every verdict comes from the JalMaji engine. |
| No telephony: browser only | Not enough for basic phones | It works with a LiveKit SIP trunk (below). The keypad IVR on `/api/ivr/voice` stays the fallback that works on any phone, in any language, with no AI. |
| Next.js LiveKit frontend | Valid | Reuse `caller-module/frontend` and set `agentName: 'jalmaji-voice'` in `app-config.ts`. |

## How it stays in step with the rest of JalMaji

The tools call `POST /api/assistant` with `channel: "voice"`. Telegram, the web chat (`/chat`) and the voice agent share this assistant. A feature added there reaches all three.

| Tool | What it asks JalMaji |
|---|---|
| `check_place` | A town, river or water point by name |
| `check_site` | A pilot water point by its painted code (`DLA-WOU`) or keypad number |
| `how_to_use` | Drinking, cooking, babies, washing, animals, gardens; how to make it safe |
| `forecast` | The next 7 days |
| `nearby` | Mapped water points nearby (OpenStreetMap) |
| `report` | Smell, colour, illness, broken pump or dry source. Returns a reference number |
| `ask` | Any other question, answered from the same facts |

If JalMaji cannot be reached, the agent says so. It then gives the safe default: boil for one minute, or 2 drops of bleach per litre and 30 minutes.

The caller's phone number is never sent to JalMaji. Only a one-way token keeps the conversation together.

## Run it

You need a LiveKit project and a Google AI Studio key. Then:

```powershell
cd JalMaji\voice
copy .env.example .env.local   # fill in the keys
npm install
npm run download-files         # turn-detector and VAD model files
npm run dev
```

The JalMaji web server must be running (`JALMAJI_URL`, default `http://127.0.0.1:3000`).

The client is tested without installing anything:

```powershell
npm test
```

## A real phone number in Cameroon

1. Get a SIP trunk with a Cameroonian number (MTN or Orange, through a SIP provider such as Africa's Talking or Twilio).
2. In LiveKit, create an **inbound SIP trunk** for that number. Add a **dispatch rule** that sends each call to a new room with agent `jalmaji-voice`.
3. Calls now reach this agent. Keep the keypad line (`/api/ivr/voice`) on a second number, or as the fallback when the voice model is down.

## Costs and caveats

- The realtime model is billed per audio minute. Use the keypad line for high volume, and the voice agent where speaking helps most (people who cannot read, or cannot use a keypad).
- The model ID is a preview. Pin a stable one when it exists.
- Local-language speech (Fulfulde, Ewondo, Duala) needs recorded prompts or a dedicated speech model. That is future work.
