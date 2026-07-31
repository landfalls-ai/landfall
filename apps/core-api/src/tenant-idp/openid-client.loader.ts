// openid-client.loader.ts — feature 043, research Decision 5 / task T003.
//
// THE ONE PLACE `openid-client` IS LOADED. Nothing else in the codebase may
// import it, so the ESM/CommonJS interop problem below has exactly one home.
//
// ── The problem ────────────────────────────────────────────────────────────
// `openid-client` v6 is ESM-only (`"type": "module"`, and its `exports` map
// offers no `require` condition). `core-api` compiles to CommonJS
// (`tsconfig.base.json` → `module: "commonjs"`), and `apps/core-api/webpack.config.js`
// externalises every bare import as `commonjs <request>`. So a plain
// `import { Configuration } from 'openid-client'` becomes `require("openid-client")`
// in the built bundle, which is where an ESM-only package would fail — a Jest
// run proves nothing here, because ts-jest and the bundle resolve differently.
//
// ── What was measured (T003, 2026-08-01) ───────────────────────────────────
// Node 22.23.1: `require('openid-client')` SUCCEEDS. Node ≥ 22.12 ships
// `require(esm)` unflagged, and openid-client's graph is fully synchronous
// (no top-level await), so it is requireable. The deployed image is
// `node:22-alpine` (deploy/docker/core-api.Dockerfile), which currently
// resolves to a 22.x with that support.
//
// ── Why this file still exists ─────────────────────────────────────────────
// `package.json` declares `engines.node: ">=22"`, which admits 22.0–22.11,
// where `require(esm)` is behind a flag and throws ERR_REQUIRE_ESM. Depending
// on a floating base-image tag for a hard correctness property is exactly the
// kind of assumption that fails silently at 3am. So the fast path is tried and
// a genuine dynamic `import()` is the fallback.
//
// The fallback import is built with the `Function` constructor deliberately:
// TypeScript's CommonJS emit downlevels a literal `import()` into
// `require()`, and webpack rewrites any `import()` it can see. Neither can see
// through `new Function`, so what reaches Node is a real dynamic import.

/** The module's own type surface — a type-only import, erased at compile time. */
type OpenIdClientModule = typeof import('openid-client');

/**
 * A dynamic `import()` that survives both the TypeScript CommonJS downlevel and
 * webpack's static analysis. Built once; `new Function` is not called per-load.
 */
const nativeDynamicImport = new Function(
  'specifier',
  'return import(specifier);',
) as (specifier: string) => Promise<unknown>;

/** Memoised so the module graph is evaluated exactly once per process. */
let cached: Promise<OpenIdClientModule> | undefined;

/**
 * Load `openid-client`. Resolves to the module namespace regardless of whether
 * the running Node supports `require(esm)`.
 *
 * Every consumer must go through this function. It is async by necessity — the
 * fallback path cannot be synchronous — which is why `OidcClientFactory` is
 * async all the way down.
 */
export function loadOpenIdClient(): Promise<OpenIdClientModule> {
  if (!cached) {
    cached = resolveOpenIdClient().catch((error) => {
      // Never memoise a failure: a transient resolution problem must not
      // permanently disable tenant sign-in for the life of the process.
      cached = undefined;
      throw error;
    });
  }
  return cached;
}

async function resolveOpenIdClient(): Promise<OpenIdClientModule> {
  // Fast path — Node >= 22.12 `require(esm)`. Also the path taken under
  // ts-jest, where the CommonJS transform would produce this anyway.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('openid-client') as OpenIdClientModule;
  } catch (error) {
    if (!isEsmRequireError(error)) throw error;
  }

  // Fallback — a real dynamic import. Resolve to an absolute file URL first so
  // the bare specifier is not re-resolved relative to `process.cwd()`, which is
  // what Node does for an import() with no well-defined referrer (which is
  // exactly the case for a `new Function` body).
  let specifier = 'openid-client';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { pathToFileURL } = require('node:url') as typeof import('node:url');
    specifier = pathToFileURL(require.resolve('openid-client')).href;
  } catch {
    // require.resolve can itself fail under an exports map with no `require`
    // condition; fall back to the bare specifier.
  }
  return (await nativeDynamicImport(specifier)) as OpenIdClientModule;
}

/** True for the errors Node raises when `require()` meets an ESM-only module. */
function isEsmRequireError(error: unknown): boolean {
  const code = (error as { code?: string } | undefined)?.code;
  return code === 'ERR_REQUIRE_ESM' || code === 'ERR_REQUIRE_ASYNC_MODULE';
}
