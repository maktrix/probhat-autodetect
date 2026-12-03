/**
 * A Vite plugin that serves the repository's `data/` directory as static
 * assets.
 *
 * The wordlists live at the repository root under `data/` because that is
 * where the tests read them from, and the editor must consult the very same
 * files. Moving them into `public/` would give the editor a different copy
 * from the one the tests guard, which is exactly the drift this project is
 * trying to avoid.
 *
 * The plugin serves them under `/data/...` in dev and copies them into the
 * build output, so both builds serve `/data/words.en.txt` and
 * `/data/words.bn.txt`.
 */

import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

const DATA_FILES = ['words.en.txt', 'words.bn.txt'];

export function dataAssets(options: { inline?: boolean } = {}): Plugin {
  const dataDir = resolve(process.cwd(), 'data');
  const inline = options.inline ?? false;

  // The resolved config is only known once Vite has finished resolving it,
  // and it is what tells us where the build output goes — the standard build
  // writes to `dist/`, the single-file build to `dist-single/`.
  let config: ResolvedConfig | undefined;

  return {
    name: 'probhat-data-assets',

    configResolved(resolved) {
      config = resolved;
    },

    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (!url.startsWith('/data/')) {
          next();
          return;
        }

        const name = (url.slice('/data/'.length).split('?')[0] ?? '');
        if (!DATA_FILES.includes(name)) {
          next();
          return;
        }

        const path = resolve(dataDir, name);
        if (!existsSync(path)) {
          next();
          return;
        }

        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(readFileSync(path));
      });
    },

    closeBundle() {
      // Copy the wordlists into the build output so the built app can fetch
      // them from the same relative path.
      //
      // The single-file build inlines the wordlists into the JavaScript
      // instead, so it has nothing to fetch — copying them there would only
      // add two megabytes of dead weight beside a file meant to stand alone.
      if (inline || this.meta?.watchMode || !config) return;

      const dataOutDir = resolve(config.root, config.build.outDir, 'data');

      mkdirSync(dataOutDir, { recursive: true });
      for (const name of DATA_FILES) {
        const from = resolve(dataDir, name);
        if (existsSync(from)) {
          cpSync(from, resolve(dataOutDir, name));
        }
      }
    },
  };
}
