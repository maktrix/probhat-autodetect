import { defineConfig, type PluginOption, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { dataAssets } from './vite-plugin-data.ts';

/**
 * The wordlists live at the repository root under `data/`, because that is
 * where the tests read them from and the editor must use the very same
 * files. They are served as static assets rather than bundled into the JS,
 * so the standard build stays small and the dictionaries stay cacheable.
 *
 * The single-file build has no server to fetch from, so the wordlists are
 * inlined as strings instead.
 */
const DATA_DIR = resolve(import.meta.dirname, 'data');

/**
 * Read a wordlist for inlining.
 */
function readWordlist(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf8');
}

/**
 * Inline the favicon as a data URI.
 *
 * The single-file build has no `public/` directory, so a `<link>` to
 * `/favicon.svg` would point at nothing. Rewriting the link to a data URI
 * keeps the icon working without a second file beside the single file.
 *
 * The standard build is left alone: there the icon is a real, cacheable
 * asset, which is the better arrangement.
 */
function inlineFavicon(): Plugin {
  const publicDir = resolve(import.meta.dirname, 'public');
  const svg = readFileSync(resolve(publicDir, 'favicon.svg'), 'utf8');
  const uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;

  return {
    name: 'probhat-inline-favicon',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string) {
        return html.replace(
          /href="\/favicon\.svg"/,
          `href="${uri}"`,
        );
      },
    },
  };
}

/**
 * The standard build: separate, cacheable assets.
 */
export default defineConfig(({ mode }) => {
  const singleFile = mode === 'single-file';

  const plugins: PluginOption[] = [];

  if (singleFile) {
    plugins.push(
      viteSingleFile({
        removeViteModuleLoader: true,
      }),
      inlineFavicon(),
    );
  }

  plugins.push(dataAssets({ inline: singleFile }));

  /**
   * The offline PWA.
   *
   * The app is a single-page editor with no server behind it, so the whole
   * thing has to be precached for it to be usable offline. Three things have
   * to survive a disconnection:
   *
   *   - **The app shell and its JavaScript.** Pre-cached by the workbox
   *     `globPatterns`.
   *   - **The Bengali font.** The font is self-hosted — it is imported from
   *     `@fontsource` in `main.ts` — so it is precached rather than fetched
   *     from a font CDN. The glob covers the `.woff2` files under the
   *     `assets/` directory, which is where Vite puts them.
   *   - **The wordlists.** These are served from `/data/words.*.txt`, which
   *     the `dataAssets` plugin copies into the build output. Without them
   *     the detector has no dictionaries and stops converting, so they are
   *     precached by an explicit `globPatterns` entry.
   *
   * The single-file build is *not* a PWA. A single file has no separate
   * assets to precache, and a service worker registered against a
   * `file://` URL does nothing. The plugin is skipped there so the
   * single-file build stays a single file and does not ship a worker that
   * cannot run.
   */
  if (!singleFile) {
    plugins.push(
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.svg',
          'apple-touch-icon.png',
          'robots.txt',
        ],
        manifest: {
          name: 'Probhat Auto-Detect Editor',
          short_name: 'Probhat Editor',
          description:
            'Type on an English keyboard; words that are really Probhat Bangla are converted as you finish them.',
          theme_color: '#1f2933',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'any',
          start_url: '.',
          scope: '.',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: [
            '**/*.{js,css,html,svg,png,ico,woff,woff2}',
            'data/words.en.txt',
            'data/words.bn.txt',
          ],
          // The wordlists are large — the English one alone is over a
          // megabyte — and they never change between builds of the same
          // version. Caching them under their own revision means a new
          // deployment refreshes them, and an unchanged one is served from
          // the cache.
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          navigateFallback: 'index.html',
          cleanupOutdatedCaches: true,
        },
        devOptions: {
          enabled: false,
        },
      }),
    );
  }

  return {
    plugins,

    // The wordlists are served by the `dataAssets` plugin rather than by
    // `publicDir`, because they live at the repository root under `data/`
    // and must be the very same files the tests read. `publicDir` is still
    // enabled for the static assets that do belong there: the PWA icons and
    // the favicon.
    //
    // The single-file build turns `publicDir` off: the point of that build
    // is that the output is one file, and copying icons beside it would
    // defeat that. The favicon is inlined instead, as a data URI, so the
    // single file still has an icon.
    publicDir: singleFile ? false : 'public',

    build: {
      outDir: singleFile ? 'dist-single' : 'dist',
      emptyOutDir: true,
      target: 'es2022',
      // The Bengali font is inlined as a data URI in the single-file build.
      assetsInlineLimit: singleFile ? 1024 * 1024 : 4096,
    },

    define: singleFile
      ? {
          __PROBHAT_WORDLISTS__: JSON.stringify({
            english: readWordlist('words.en.txt'),
            bengali: readWordlist('words.bn.txt'),
          }),
        }
      : {},

    server: {
      fs: {
        allow: ['.'],
      },
    },
  };
});
