// Runs before the page is drawn (no flash): the saved theme, or the device setting.
(function () {
  var t = null; try { t = localStorage.getItem('jalmaji.theme'); } catch (e) { /* private mode */ }
  var dark = t ? t === 'dark' : window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  var l = null; try { l = localStorage.getItem('jalmaji.lang'); } catch (e) { /* */ }
  document.documentElement.lang = l === 'fr' || (!l && /^fr\b/i.test(navigator.language || '')) ? 'fr' : 'en';
})();
