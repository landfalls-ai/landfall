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
// Three properties:
//  1. Nothing outside postgres-context-driver.ts touches the `presence:`
//     Redis key namespace — a second file writing/reading that namespace
//     would be a second, undocumented implementation of presence.
//  2. `EdgeModule` provides exactly one `RoomStateService` — that class
//     itself is STILL injected directly, never behind its own DI token; 117
//     did not add indirection to RoomStateService, only to what it reads
//     FROM (the driver).
//  3. `EdgeModule` binds the `CONTEXT_DRIVER` token to exactly one
//     implementation (`PostgresContextDriver`) — the DELIBERATE, feature-117
//     indirection, and the ENTIRE point of this feature (FR-014: no runtime
//     selection — exactly one binding, always the same one, in code).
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

  it('EdgeModule binds CONTEXT_DRIVER to exactly one implementation (feature 117, FR-014 — no runtime selection)', () => {
    const code = stripComments(readFileSync(join(SRC_ROOT, 'edge/edge.module.ts'), 'utf8'));
    expect(code).toMatch(/provide:\s*CONTEXT_DRIVER\s*,\s*useExisting:\s*PostgresContextDriver/);
    // never a second candidate implementation wired into the same module
    // (InMemoryContextDriver is test-only — overridden per-TestingModule,
    // asserted structurally absent from production wiring here).
    expect(code).not.toMatch(/InMemoryContextDriver/);
    expect(code).not.toMatch(/process\.env\.CONTEXT_DRIVER/); // no env-var runtime selection
  });
});
