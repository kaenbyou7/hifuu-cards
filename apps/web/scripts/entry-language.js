// Runs in both documents, before any application module is available.
{
  const messages = __HIFUU_ENTRY_COPY__;
  const matchLocale = __HIFUU_MATCH_LOCALE__;
  const root = document.documentElement;
  let saved;
  try {
    saved = localStorage.getItem('__HIFUU_LOCALE_KEY__');
  } catch {
    /* Browser preferences still work when storage is blocked. */
  }
  root.lang = Object.hasOwn(messages, saved)
    ? saved
    : (matchLocale(navigator.languages, Object.keys(messages)) ?? root.lang);
  const { title, ...labels } = messages[root.lang];
  document.title = title;
  for (const [id, text] of Object.entries(labels)) document.getElementById(id).textContent = text;
}
