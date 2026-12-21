try {
  if (localStorage.getItem('__HIFUU_THEME_KEY__') === 'light') {
    document.documentElement.dataset.theme = 'light';
    document.querySelector('meta[name="theme-color"]').content = '#faf8ff';
  }
} catch {
  /* Storage may be unavailable. */
}
