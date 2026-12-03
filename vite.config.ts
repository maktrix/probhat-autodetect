import { defineConfig, type PluginOption } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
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
    );
  }

  plugins.push(dataAssets({ inline: singleFile }));

  return {
    plugins,

    // The wordlists are served by the plugin, not by `publicDir`.
    publicDir: false,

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
