// service-entrypoints.structural.spec.ts — issue #160.
//
// The bug this guards against is an OMISSION, not a behaviour:
//
//   No service entrypoint called `app.enableShutdownHooks()`, so NestJS never
//   dispatched lifecycle shutdown events and every `OnModuleDestroy` in the
//   monorepo was dead code on a real SIGTERM — Postgres connections dropped
//   instead of closed, the NATS drain skipped, the 1s outbox relay killed
//   mid-tick, Redis handles left to the process exit.
//
// A behavioural test cannot catch the regression that matters here. Sending a
// real SIGTERM to a booted app means killing the test process, and asserting
// that `PrismaService.onModuleDestroy` calls `$disconnect()` passes with or
// without the fix — `app.close()` runs destroy hooks regardless of whether
// shutdown hooks are wired to a signal. What actually broke was that nobody
// wrote one line in `main.ts`, and what will break it again is a NEW service
// whose entrypoint forgets the same line. So the guard reads the source.
//
// The entrypoint set is DERIVED, never restated: `apps/*/src/main.ts` is
// exactly the NestJS service set (the four Vite SPAs bootstrap from `main.tsx`,
// which this glob does not match). A future service therefore joins this guard
// on the day it is created, with no edit here — which is the whole point, since
// a hand-maintained list would have the same silent-omission failure mode as
// the bug itself.
//
// Precedent: `apps/core-api/src/diagnosis/diagnosis-scope.structural.spec.ts`
// and feature 046's `signals/sc010-no-bespoke-wiring.spec.ts`, which likewise
// assert the shape of the code rather than its output.
//
// This file lives under core-api because core-api's jest project is what
// `pnpm test` (the gate on every PR) sweeps; the assertion itself is
// repo-wide and deliberately not scoped to core-api.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');

/** Strip comments — prose describing the mechanism is not the mechanism. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');
}

/**
 * Every NestJS service entrypoint in the monorepo, found by looking for
 * `src/main.ts` under `apps/`.
 *
 * `.ts` and not `.tsx` is the discriminator that separates a Nest service from
 * a Vite SPA, and it is load-bearing: `apps/web`, `apps/marketing`, `apps/docs`
 * bootstrap React from `src/main.tsx` and have no Nest application object to
 * call this on.
 */
function serviceEntrypoints(): Array<{ app: string; path: string }> {
  return readdirSync(resolve(REPO_ROOT, 'apps'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ app: e.name, path: `apps/${e.name}/src/main.ts` }))
    .filter((e) => existsSync(resolve(REPO_ROOT, e.path)));
}

describe('service entrypoints (issue #160)', () => {
  const entrypoints = serviceEntrypoints();

  it('finds the NestJS service entrypoints to check', () => {
    // A guard that silently checks nothing is worse than no guard. If this
    // ever reads zero entrypoints the glob above has gone stale and every
    // assertion below would vacuously pass.
    expect(entrypoints.length).toBeGreaterThan(0);
    expect(entrypoints.map((e) => e.app).sort()).toEqual(
      expect.arrayContaining(['core-api', 'sandbox-worker']),
    );
  });

  it.each(entrypoints)(
    '$app calls enableShutdownHooks() so OnModuleDestroy runs on SIGTERM',
    ({ path }) => {
      const src = stripComments(readFileSync(resolve(REPO_ROOT, path), 'utf8'));

      expect(src).toMatch(/\benableShutdownHooks\s*\(\s*\)/);
    },
  );

  it.each(entrypoints)(
    '$app registers shutdown hooks BEFORE it starts listening',
    ({ path }) => {
      const src = stripComments(readFileSync(resolve(REPO_ROOT, path), 'utf8'));

      const hooksAt = src.search(/\benableShutdownHooks\s*\(\s*\)/);
      const listenAt = src.search(/\.listen\s*\(/);

      // A process that accepts traffic before it can shut down cleanly has the
      // bug for the whole window in between, which on a slow boot is exactly
      // when a rollout is most likely to be cancelled.
      expect(hooksAt).toBeGreaterThan(-1);
      expect(listenAt).toBeGreaterThan(-1);
      expect(hooksAt).toBeLessThan(listenAt);
    },
  );
});
