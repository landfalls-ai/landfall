// room-state-exclusivity.structural.spec.ts — feature 116, FR-011's "exactly
// one implementation" made a CI-enforced fact, not a review-time judgment call
// (mirrors the shape-of-the-code guard genre this codebase already uses:
// no-bare-slug-org-reads.spec.ts, signals/sc010-no-bespoke-wiring.spec.ts,
// diagnosis/diagnosis-scope.structural.spec.ts).
//
// Feature 117 (CXI-1) re-homed the ACTUAL presence storage from
// room-state.port.ts into postgres-context-driver.ts (the driver behind the
// new ContextDriver seam) — the ONE-OWNER property is preserved, just
// re-pointed at the new owner, per plan.md's Project Structure (this file is
// explicitly listed there as MODIFIED, its guarded property unchanged).
//
// Feature 118 (CXI-2) MODIFIES property 3 below a second time (spec.md's own
// Assumptions section names this file as the one deliberately-updated
// pre-existing spec, an Opus review finding, B3): CONTEXT_DRIVER now has
// real runtime selection (research.md R10) — the property FR-014 asserted
// ("exactly one binding, no runtime selection") is superseded by design,
// not violated by accident. What still matters, and is still guarded here:
// the DEFAULT branch resolves to PostgresContextDriver directly (never
// InMemoryContextDriver, never a third undocumented candidate silently
// wired in) — a small, closed, reviewable set of bindings, same as before.
//
// Three properties:
//  1. Nothing outside postgres-context-driver.ts touches the `presence:`
//     Redis key namespace — a second file writing/reading that namespace
//     would be a second, undocumented implementation of presence.
//  2. `EdgeModule` provides exactly one `RoomStateService` — that class
//     itself is STILL injected directly, never behind its own DI token; 117
//     did not add indirection to RoomStateService, only to what it reads
//     FROM (the driver).
//  3. `EdgeModule`'s `CONTEXT_DRIVER` factory's default branch returns
//     `PostgresContextDriver` directly, `InMemoryContextDriver` never
//     appears in this file's production wiring, and no third candidate
//     implementation is silently wired in alongside `GrpcContextDriver`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC_ROOT = join(__dirname, '..');
const OWNER_FILE = 'edge/postgres-context-driver.ts';

function tsFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsFilesUnder(full));
    else if (full.endsWith('.ts') && !full.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');
}

describe('postgres-context-driver.ts is the ONE presence touchpoint (FR-011, re-homed by feature 117)', () => {
  it('no file other than postgres-context-driver.ts references the `presence:` Redis key namespace', () => {
    const offenders: string[] = [];
    for (const file of tsFilesUnder(SRC_ROOT)) {
      const rel = file.slice(SRC_ROOT.length + 1);
      if (rel === OWNER_FILE) continue;
      const code = stripComments(readFileSync(file, 'utf8'));
      if (/presence:\$\{|['"`]presence:/.test(code)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('the guard itself still detects the forbidden shape (negative control)', () => {
    expect(/presence:\$\{|['"`]presence:/.test('const key = `presence:${tenantId}:${incidentId}`;')).toBe(true);
    expect(/presence:\$\{|['"`]presence:/.test('const key = `slo:burn-rate:${tenantId}:${sloId}`;')).toBe(false);
  });

  it('EdgeModule provides exactly one RoomStateService, itself never behind a DI token', () => {
    const code = stripComments(readFileSync(join(SRC_ROOT, 'edge/edge.module.ts'), 'utf8'));
    const occurrences = code.match(/RoomStateService/g) ?? [];
    // one in the import, one in the providers array — never a token/useClass/
    // useFactory pair, which would show up as additional occurrences.
    expect(occurrences.length).toBe(2);
    expect(code).not.toMatch(/ROOM_STATE(_PORT)?['"]?\s*,/); // no injection-token name anywhere
  });

  it('EdgeModule binds CONTEXT_DRIVER to a factory calling resolveContextDriver — no inline decision, no second candidate wired in here (feature 118, research.md R10 — superseding feature 117\'s FR-014 "no runtime selection" by design, not by accident)', () => {
    const code = stripComments(readFileSync(join(SRC_ROOT, 'edge/edge.module.ts'), 'utf8'));
    expect(code).toMatch(/provide:\s*CONTEXT_DRIVER\s*,\s*useFactory:\s*resolveContextDriver/);
    // InMemoryContextDriver is test-only — overridden per-TestingModule,
    // asserted structurally absent from production wiring here. No SECOND
    // driver-selection decision inline in this module either — the resolver
    // function is the one place, checked separately below.
    expect(code).not.toMatch(/InMemoryContextDriver/);
    expect(code).not.toMatch(/GrpcContextDriver/); // constructed only inside resolve-context-driver.ts
    expect(code).not.toMatch(/process\.env\.CONTEXT_DRIVER/); // no bare env-var read here either
  });

  it('resolve-context-driver.ts (feature 118, research.md R10) defaults to PostgresContextDriver, with no third undocumented candidate', () => {
    const code = stripComments(readFileSync(join(SRC_ROOT, 'edge/resolve-context-driver.ts'), 'utf8'));
    // The default branch returns the injected PostgresContextDriver directly —
    // never a second, silent decision about which driver "postgres" means.
    expect(code).toMatch(/return\s+postgresDriver/);
    // The ONLY other candidate this function knows how to construct is
    // GrpcContextDriver, and only behind an explicit config check — never a
    // third, undocumented implementation silently wired in alongside it.
    expect(code).toMatch(/GrpcContextDriver\.connect/);
    expect(code).not.toMatch(/InMemoryContextDriver/);
    // Selection reads AppConfigService (the codebase's own validated-config
    // seam), never a bare process.env read — config.schema.ts is the one
    // place CONTEXT_DRIVER's raw env var is parsed.
    expect(code).not.toMatch(/process\.env\.CONTEXT_DRIVER/);
  });
});
