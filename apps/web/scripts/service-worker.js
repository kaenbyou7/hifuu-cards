const { defaultLocale, style, script, policy, paths } = /* OFFLINE_PAGE_COPY */ {};

const offlinePage = `<!doctype html>
<html lang="${defaultLocale}" data-theme="dark">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#141318">
<title></title>
<style>${style}</style>
<main class="boot-status">
  <h1 id="boot-heading"></h1>
  <p id="boot-help"></p>
  <button id="boot-retry" type="button"></button>
</main>
<script>${script}</script>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !paths.includes(url.pathname)) return;

  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(offlinePage, {
          status: 503,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': policy,
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          },
        }),
    ),
  );
});
