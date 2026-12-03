/**
 * Build-time constants.
 *
 * `__PROBHAT_WORDLISTS__` is defined by `vite.config.ts` only for the
 * single-file build, where there is no server to fetch the dictionaries
 * from. The standard build leaves it undefined and the loader fetches the
 * files instead.
 */
declare const __PROBHAT_WORDLISTS__: { english: string; bengali: string } | undefined;
