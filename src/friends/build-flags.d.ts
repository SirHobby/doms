/**
 * Replaced by esbuild with a plain true or false. True only in the build made by
 * `node esbuild.config.mjs demo`, which is never the one that is released.
 *
 * Read it in load.ts and nowhere else.
 */
declare const DOMS_DEMO: boolean;

/**
 * Replaced by esbuild. Undefined in a release, and the address of a server on
 * this computer in the build made by `node esbuild.config.mjs local`.
 *
 * Read it in real/address.ts and nowhere else.
 */
declare const DOMS_LOCAL_SERVER: string | undefined;
