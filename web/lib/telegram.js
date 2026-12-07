// JalMaji on Telegram. A thin channel over the shared assistant: it turns Telegram updates into
// { text | location | action } and renders the assistant's messages (inline buttons, a "send my
// location" keyboard, map pins). No SDK: the Bot API is plain HTTPS + JSON.
//
// Two ways to run, same code:
//   polling  (default) — works on a laptop or any server with no public address
//   webhook  — set TELEGRAM_WEBHOOK_URL=https://your.host; Telegram then POSTs updates to
//              /api/telegram/<secret> (checked against the X-Telegram-Bot-Api-Secret-Token header)
// The bot's command menu is rebuilt from the assistant at every start, so new public features show up
// on Telegram without touching this file.
import { createHash } from 'node:crypto';

export function createTelegram({ token, assistant, webhookUrl = null, fetchImpl = globalThis.fetch, log = console, pollTimeout = 30 }) {
  const api = `https://api.telegram.org/bot${token}`;
  const secret = createHash('sha256').update(`jalmaji:${token}`).digest('hex').slice(0, 32);
  let offset = 0, running = false, me = null;

  async function call(method, body = {}) {
    const r = await fetchImpl(`${api}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout((method === 'getUpdates' ? pollTimeout + 15 : 20) * 1000) });
    const j = await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
    if (!j.ok) throw Object.assign(new Error(`${method}: ${j.description || r.status}`), { code: j.error_code, retryAfter: j.parameters?.retry_after });
    return j.result;
  }

  const locationKeyboard = (lang) => ({ keyboard: [[{ text: lang === 'fr' ? '📍 Envoyer ma position' : '📍 Send my location', request_location: true }]], resize_keyboard: true, is_persistent: true });

  async function send(chat, out, lang = 'en') {
    for (const m of out) {
      const markup = m.buttons ? { inline_keyboard: m.buttons.map((row) => row.map((b) => ({ text: b.label, callback_data: b.action.slice(0, 64) }))) }
        : m.location ? locationKeyboard(lang) : undefined;
      await call('sendMessage', { chat_id: chat, text: m.text.slice(0, 4000), reply_markup: markup, disable_web_page_preview: true });
      for (const p of m.points || []) await call('sendVenue', { chat_id: chat, latitude: p.lat, longitude: p.lon, title: p.title.slice(0, 60), address: `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` }).catch(() => {});
    }
  }

  /** Handle one Telegram update (from polling or the webhook). */
  async function onUpdate(u) {
    const m = u.message || u.edited_message, cb = u.callback_query;
    const chat = m?.chat?.id ?? cb?.message?.chat?.id;
    if (chat == null) return;
    const key = `tg:${chat}`;
    let input;
    if (cb) { input = { action: cb.data }; call('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {}); }
    else if (m.location) input = { location: { lat: m.location.latitude, lon: m.location.longitude } };
    else if (m.venue) input = { location: { lat: m.venue.location.latitude, lon: m.venue.location.longitude } };
    else if (typeof m.text === 'string') input = { text: m.text.replace(me ? new RegExp(`@${me.username}\\b`, 'i') : /$^/, '') };
    else return send(chat, [{ text: 'Send your location 📍 or type a town. / Envoyez votre position 📍 ou tapez une ville.', location: true }]);

    let typing = setInterval(() => call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {}), 4500);
    call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {});
    try {
      let told = false;
      const r = await assistant.handle(key, input, { onProgress: (text) => { if (!told) { told = true; call('sendMessage', { chat_id: chat, text }).catch(() => {}); } } });
      await send(chat, r.messages, r.lang);
    } finally { clearInterval(typing); typing = null; }
  }

  async function setup() {
    me = await call('getMe');
    for (const lang of ['en', 'fr']) await call('setMyCommands', { commands: [{ command: 'start', description: lang === 'fr' ? 'Commencer' : 'Start' }, ...assistant.commands(lang)], ...(lang === 'fr' ? { language_code: 'fr' } : {}) });
    await call('setMyDescription', { description: 'JalMaji tells you if your water is safe and exactly what to do with it — drinking, cooking, babies, washing. Send your location to start. 🇨🇲 EN/FR' }).catch(() => {});
    assistant.onNotify('tg', (chat, msgs) => send(chat, msgs));
    return me;
  }

  async function poll() {
    let backoff = 1000;
    while (running) {
      try {
        const updates = await call('getUpdates', { offset, timeout: pollTimeout, allowed_updates: ['message', 'edited_message', 'callback_query'] });
        backoff = 1000;
        for (const u of updates) { offset = u.update_id + 1; onUpdate(u).catch((e) => log.warn?.(`telegram update: ${e.message}`)); }
      } catch (e) {
        if (!running) break;
        if (e.code === 409) { log.warn?.('telegram: another instance is polling this bot (or a webhook is set) — retrying'); }
        else log.warn?.(`telegram poll: ${e.message}`);
        await new Promise((r) => setTimeout(r, e.retryAfter ? e.retryAfter * 1000 : backoff));
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  async function start() {
    const bot = await setup();
    if (webhookUrl) {
      await call('setWebhook', { url: `${webhookUrl.replace(/\/$/, '')}/api/telegram/${secret}`, secret_token: secret, allowed_updates: ['message', 'edited_message', 'callback_query'] });
      log.info?.(`telegram: @${bot.username} on webhook ${webhookUrl}`);
    } else {
      await call('deleteWebhook', {});
      running = true; poll();
      log.info?.(`telegram: @${bot.username} polling`);
    }
    return bot;
  }
  const stop = () => { running = false; };

  /** Express handler for webhook mode. */
  const webhook = (req, res) => {
    if (req.params.secret !== secret || req.get('x-telegram-bot-api-secret-token') !== secret) return res.status(403).end();
    res.json({ ok: true });
    onUpdate(req.body || {}).catch((e) => log.warn?.(`telegram webhook: ${e.message}`));
  };

  return { start, stop, onUpdate, webhook, secret, get username() { return me?.username; } };
}
