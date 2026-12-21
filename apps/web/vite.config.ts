import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { SITE_DOCUMENT_PATHS } from '@hifuu/shared';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { catalogs, defaultLocale } from './src/i18n/catalog.js';
import { createTranslator, documentTitle, LOCALE_KEY, matchLocale } from './src/i18n/index.js';
import { DEFAULT_PALETTE, PALETTES, PALETTE_KEY, THEME_KEY } from './src/theme/palettes.js';

function escapeHtml(value: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  return value.replace(/[&<>"]/g, (character) => entities[character] ?? character);
}

const inlineHash = (content: string) => `'sha256-${createHash('sha256').update(content).digest('base64')}'`;

function localizeStaticDocuments(): Plugin {
  const translations = Object.entries(catalogs).map(([locale, catalog]) => ({
    locale,
    translate: createTranslator(locale, catalog),
  }));
  const language = readFileSync(new URL('./scripts/entry-language.js', import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n')
    .replace('__HIFUU_LOCALE_KEY__', LOCALE_KEY)
    .replace('__HIFUU_MATCH_LOCALE__', () => matchLocale.toString());
  const retry = "document.getElementById('boot-retry').addEventListener('click', () => location.reload());";
  function entryScript(copy: (translate: ReturnType<typeof createTranslator>) => Record<string, string>) {
    const messages = Object.fromEntries(translations.map(({ locale, translate }) => [locale, copy(translate)]));
    return language.replace('__HIFUU_ENTRY_COPY__', () => JSON.stringify(messages).replaceAll('<', '\\u003c')) + retry;
  }
  const entry = entryScript((translate) => ({
    title: documentTitle(translate),
    'boot-message': translate('app.loading', { name: translate('brand.name') }),
    'boot-error': translate('app.bootFailed'),
    'boot-retry': translate('app.reloadSite'),
  }));
  const noScript = translations
    .map(
      ({ locale, translate }) =>
        `<span lang="${escapeHtml(locale)}">${escapeHtml(translate('app.enableScripts'))}</span>`,
    )
    .join('<br><br>');
  const style = readFileSync(new URL('./src/theme/entry.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const theme = readFileSync(new URL('./scripts/entry-theme.js', import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n')
    .replace('__HIFUU_THEME_KEY__', THEME_KEY);
  const script =
    theme +
    entryScript((translate) => ({
      title: translate('network.offlineTitle', { name: translate('brand.name') }),
      'boot-heading': translate('network.cannotConnect'),
      'boot-help': translate('network.offlineHelp'),
      'boot-retry': translate('app.retryConnection'),
    }));
  const policy = `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src ${inlineHash(script)}; style-src ${inlineHash(style)}`;
  return {
    name: 'hifuu-localized-documents',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replace('__HIFUU_LOCALE__', escapeHtml(defaultLocale))
          .replace('__HIFUU_PALETTE_KEY__', PALETTE_KEY)
          .replace('__HIFUU_PRESETS__', () => JSON.stringify(PALETTES).replaceAll('<', '\\u003c'))
          .replace('/* ENTRY_THEME */', () => theme)
          .replace('/* ENTRY_STYLES */', () => style)
          .replace('/* ENTRY_LANGUAGE */', () => entry)
          .replace('__HIFUU_SEED__', DEFAULT_PALETTE.seed)
          .replace('__HIFUU_VARIANT__', DEFAULT_PALETTE.variant)
          .replace('__HIFUU_SCRIPT_REQUIRED__', () => noScript)
          .replace('__HIFUU_TITLE__', () => escapeHtml(documentTitle())),
    },
    generateBundle() {
      const source = readFileSync(new URL('./scripts/service-worker.js', import.meta.url), 'utf8').replace(
        '/* OFFLINE_PAGE_COPY */ {}',
        () => JSON.stringify({ defaultLocale, style, script, policy, paths: SITE_DOCUMENT_PATHS }),
      );
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// Discover render-blocking CSS before module preloads occupy the connection pool.
function buildLinks(): Plugin {
  return {
    name: 'hifuu-build-links',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_, { chunk }) {
        const preload = [...(chunk?.viteMetadata?.importedCss ?? [])].map((file) => ({
          tag: 'link',
          attrs: { rel: 'preload', as: 'style', href: `/${file}`, crossorigin: true },
          injectTo: 'head-prepend' as const,
        }));
        return [...preload, { tag: 'link', attrs: { rel: 'license', href: '/licenses.txt' } }];
      },
    },
  };
}

function precompressAssets(): Plugin {
  return {
    name: 'hifuu-precompress-assets',
    writeBundle({ dir }, bundle) {
      if (!dir) return;
      // Compress only final emitted bytes, including rewritten asset URLs.
      for (const name of Object.keys(bundle)) {
        if (!/^assets\/.*\.(js|css)$/.test(name)) continue;
        const file = join(dir, name);
        writeFileSync(`${file}.br`, brotliCompressSync(readFileSync(file)));
      }
    },
  };
}

export default defineConfig({
  // Match production. The game keeps navigation in history state, never a path.
  appType: 'mpa',
  plugins: [react(), tailwindcss(), localizeStaticDocuments(), buildLinks(), precompressAssets()],
  build: {
    license: { fileName: '.vite/bundle-licenses.json' },
    // Even tiny font shards must obey font-src 'self' and retain their own cache key.
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep frequently edited game logic out of long-lived framework chunks.
          includeDependenciesRecursively: false,
          groups: [
            // The two SVG plates per work travel with the first load and
            // keep their own cache keys across changes to the renderer.
            { name: 'card-plates', test: /\/src\/prints\/art\/faces\//, maxSize: 440_000 },
            // Preload the catalogs with the app and cache them separately from game logic.
            { name: 'translations', test: /\/src\/(i18n\/locales\/|assets\/brand\.ts$)/ },
            { name: 'vendor-react', test: /\/node_modules\/(react|react-dom|scheduler|@tanstack)\// },
            // M3E imports tslib helpers. Leaving them in the entry makes the vendor graph cyclic.
            {
              name: 'vendor-lit',
              test: /\/node_modules\/(lit|lit-html|lit-element|tslib|@lit|@material\/material-color-utilities)\//,
            },
            {
              name: 'vendor-m3e-core',
              test: /\/node_modules\/@m3e\/web\/dist\/(core|theme|gestures|anchoring|bidi|layout|platform|a11y)/,
              priority: 2,
            },
            {
              name: 'vendor-m3e-data',
              test: /\/node_modules\/@m3e\/(web|react)\/dist\/(search|chips|list|button-group|scroll-container)/,
              priority: 1,
            },
            { name: 'vendor-m3e-ui', test: /\/node_modules\/@m3e\// },
          ],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
      },
      '/avatars': {
        target: 'http://127.0.0.1:3000',
      },
      '/memes': {
        target: 'http://127.0.0.1:3000',
      },
    },
  },
});
