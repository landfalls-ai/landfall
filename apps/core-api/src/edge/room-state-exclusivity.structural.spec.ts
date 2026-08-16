// room-state-exclusivity.structural.spec.ts — feature 116, FR-011's "exactly
// one implementation" made a CI-enforced fact, not a review-time judgment call
// (mirrors the shape-of-the-code guard genre this codebase already uses:
// no-bare-slug-org-reads.spec.ts, signals/sc010-no-bespoke-wiring.spec.ts,
// diagnosis/diagnosis-scope.structural.spec.ts).
//
// Two independent properties:
//  1. Nothing outside room-state.port.ts touches the `presence:` Redis key
//     namespace — a second file writing/reading that namespace would be a
//     second, undocumented implementation of presence.
//  2. `EdgeModule` provides exactly one `RoomStateService` — no DI-token/
//     interface indirection, no runtime-selectable second provider (spec.md
//     FR-011 explicitly forbids both in this feature).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC_ROOT = join(__dirname, '..');
const OWNER_FILE = 'edge/room-state.port.ts';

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

describe('room-state.port.ts is the ONE presence touchpoint (FR-011)', () => {
  it('no file other than room-state.port.ts references the `presence:` Redis key namespace', () => {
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

  it('EdgeModule provides exactly one RoomStateService, never a second or a DI-token indirection', () => {
    const code = stripComments(readFileSync(join(SRC_ROOT, 'edge/edge.module.ts'), 'utf8'));
    const occurrences = code.match(/RoomStateService/g) ?? [];
    // one in the import, one in the providers array — never a token/useClass/
    // useFactory pair, which would show up as additional occurrences.
    expect(occurrences.length).toBe(2);
    expect(code).not.toMatch(/ROOM_STATE(_PORT)?['"]?\s*,/); // no injection-token name anywhere
  });
});
