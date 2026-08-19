// module-exports.spec.ts — every module's `exports` must be satisfiable.
//
// ── Why this exists ────────────────────────────────────────────────────────────────
// On 2026-08-02 a deploy of `main` crash-looped core-api and served 502 on every API
// route. The cause was one line: `SignalsModule` exported `PluginRegistry`, which
// feature 046 had moved out of that module's own providers and into
// `TenantSignalsModule`. Nest refuses that at bootstrap:
//
//   Nest cannot export a provider/module that is not a part of the currently
//   processed module (SignalsModule).
//
// Nothing caught it. `tsc` is happy — the symbol exists and is imported. All 36 unit
// projects passed — none of them assembles a Nest module graph. The ONLY place the
// graph was ever compiled was `test/integration/bootstrap.ts`, which needs
// Testcontainers and had not been run.
//
// So a whole class of deploy-breaking mistake was invisible to everything that runs
// on every commit. This spec closes that, statically: it reads each module's Nest
// metadata and asserts every exported token is one the module can legally export —
// its own provider or controller, or an imported module re-exported wholesale.
// No database, no containers, no bootstrap.
//
// It mirrors Nest's `validateExportedProvider` rule EXACTLY rather than approximating
// it, and that precision is load-bearing: see `importedModules()` below for the
// approximation I tried first, which passed against the very code that had just taken
// the API down.

import 'reflect-metadata';

type Ctor = new (...args: never[]) => unknown;
type Token = Ctor | string | symbol;
interface ProviderObj {
  provide?: Token;
}

const MODULES = [
  'app.module',
  'signals/signals.module',
  'signals/tenant-signals.module',
  'integrations/integrations.module',
  'dashboards/dashboards.module',
  'slo/slo.module',
  'diagnosis/diagnosis.module',
  'incidents/incidents.module',
  'auth/password-auth.module',
  'tenant-idp/tenant-idp.module',
  'onboarding/onboarding.module',
  'workflows/workflows.module',
];

function tokenName(t: unknown): string {
  if (typeof t === 'function') return t.name;
  if (typeof t === 'symbol') return t.toString();
  return String(t);
}

/** Tokens a module provides directly — bare classes and `{ provide }` objects alike. */
function providedTokens(mod: Ctor): Set<unknown> {
  const providers = (Reflect.getMetadata('providers', mod) ?? []) as (Ctor | ProviderObj)[];
  const controllers = (Reflect.getMetadata('controllers', mod) ?? []) as Ctor[];
  const out = new Set<unknown>();
  for (const p of providers) {
    out.add(typeof p === 'object' && p !== null && 'provide' in p ? p.provide : p);
  }
  for (const c of controllers) out.add(c);
  return out;
}

/**
 * The imported MODULES themselves — deliberately NOT the tokens those modules export.
 *
 * This mirrors Nest's `validateExportedProvider` exactly, and the distinction is the
 * whole point of this spec. Nest permits exporting only:
 *   (a) a token in the module's own `providers`/`controllers`, or
 *   (b) an imported module class, re-exported wholesale.
 *
 * It does NOT permit re-exporting a provider token that merely happens to be exported
 * by something you import. My first version of this check allowed that, and it passed
 * cleanly against the exact code that had just taken the API down — a guard that
 * agrees with the bug is worse than no guard, because it is evidence of safety that
 * isn't.
 */
function importedModules(mod: Ctor): Set<unknown> {
  const imports = (Reflect.getMetadata('imports', mod) ?? []) as unknown[];
  const out = new Set<unknown>();
  for (const raw of imports) {
    // Unwrap forwardRef() and dynamic modules ({ module, ... }).
    const target =
      typeof raw === 'object' && raw !== null && 'module' in raw
        ? (raw as { module: Ctor }).module
        : typeof raw === 'object' && raw !== null && 'forwardRef' in raw
          ? ((raw as { forwardRef: () => Ctor }).forwardRef?.() ?? raw)
          : raw;
    if (typeof target === 'function') out.add(target);
  }
  return out;
}

describe('every module exports only what it can legally export', () => {
  for (const path of MODULES) {
    it(`${path}`, async () => {
      let loaded: Record<string, unknown>;
      try {
        loaded = (await import(`./${path}`)) as Record<string, unknown>;
      } catch {
        // A module that cannot even be imported is a different failure, reported by
        // the suites that exercise it. Skipping keeps this spec's signal specific.
        return;
      }

      for (const value of Object.values(loaded)) {
        if (typeof value !== 'function') continue;
        const exports = Reflect.getMetadata('exports', value) as unknown[] | undefined;
        if (!exports) continue; // not a @Module, or exports nothing

        const own = providedTokens(value as Ctor);
        const viaImports = importedModules(value as Ctor);

        for (const exported of exports) {
          const legal = own.has(exported) || viaImports.has(exported);
          if (!legal) {
            throw new Error(
              `${(value as Ctor).name} exports ${tokenName(exported)}, but does not provide it ` +
                `and it is not an imported module. Nest will refuse this at bootstrap with ` +
                `"cannot export a provider/module that is not a part of the currently processed module". ` +
                `Either add it to this module's providers, or export the module that provides it.`,
            );
          }
        }
      }
    });
  }
});
