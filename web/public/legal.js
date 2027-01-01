// Terms and privacy: shows the reader's language and who operates this server (from its configuration).
import { $, $$, LANG, api, initPage, onLang, t } from '/common.js';
import { FR } from '/i18n-fr.js';
import { FR_CONSOLE } from '/i18n-console-fr.js';
Object.assign(FR, FR_CONSOLE);
initPage();
const show = () => $$('[data-lang]').forEach((e) => { e.hidden = e.dataset.lang !== LANG; });
show(); onLang(show);
(async () => {
  const box = $('#operator');
  try { const o = (await api('/api/v1/operator')).data; box.textContent = o.name ? [o.name, o.address, o.email].filter(Boolean).join(' · ') : t('This is a development server: no operator is configured.'); } catch (e) { box.textContent = e.message; }
})();
