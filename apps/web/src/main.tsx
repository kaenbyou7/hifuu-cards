import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/outfit';
import './theme/material-symbols-subset.css';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { ApiError } from './lib/api.js';
import { documentTitle, locale } from './i18n/index.js';
import { ThemeProvider } from './lib/theme-context.js';
import './theme/tokens.css';

document.documentElement.lang = locale;
document.title = documentTitle();

const queryClient = new QueryClient({
  defaultOptions: {
    mutations: { networkMode: 'always' },
    queries: {
      // Show offline/error UI immediately and retry stale visible reads on reconnect.
      networkMode: 'always',
      refetchOnReconnect: true,
      // A reconnect can reuse the very read that is about to report the
      // old disconnect. Retry one transport failure, never an HTTP error,
      // a timeout, a cancellation or a mutation through this policy.
      retry: (attempt, error) =>
        attempt === 0 && error instanceof ApiError && error.code === 'NETWORK_OFFLINE' && onlineManager.isOnline(),
      retryDelay: 0,
      staleTime: 15_000,
      refetchOnWindowFocus: false,
    },
  },
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root mount element');
}

// A failed stylesheet must leave the inline recovery UI intact.
if (!document.documentElement.hasAttribute('data-boot-failed'))
  createRoot(rootElement, {
    onUncaughtError(error) {
      document.documentElement.dataset.bootFailed = '';
      reportError(error);
    },
  }).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  );

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    // Online play still works when the browser cannot install the offline page.
  });
}
