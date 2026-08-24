// diagnosis-launcher-only.spec.ts — 20260825-service-extraction-roadmap T012:
// the guard that keeps DiagnosisLauncher THE only run starter.
//
// Same mechanism as no-bare-slug-org-reads.spec.ts: a source scan that fails
// the build when a new call site bypasses the seam. Design-review F3 exists
// because the plan's first draft missed one of the three legitimate starters
// (the human endpoint) — this spec is what prevents a fourth from appearing
// silently and re-pinning runs to the API process.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..');

/** Files allowed to call DiagnosisService.startRun / executeRun directly. */
const ALLOWED = new Set([
  'diagnosis/diagnosis.service.ts', // owns both methods
  'diagnosis/diagnosis-launcher.ts', // the seam (inline mode + fallback)
  'worker/diagnosis-consumer.service.ts', // the queue's execution side
]);

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    if (!name.endsWith('.ts') || name.endsWith('.spec.ts')) return [];
    return [full];
  });
}

describe('diagnosis run starters go through DiagnosisLauncher', () => {
  it('no file outside the allow-list calls startRun/executeRun', () => {
    const offenders: string[] = [];
    for (const file of tsFiles(ROOT)) {
      const rel = relative(ROOT, file);
      if (ALLOWED.has(rel)) continue;
      // Per-line, skipping comments — prose about startRun() is fine (the
      // controller's own history comment says it), a CALL is not.
      const codeLines = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => {
          const t = line.trim();
          return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
        });
      if (codeLines.some((line) => /\.(startRun|executeRun)\(/.test(line))) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the three launcher call sites exist (controller, trigger autostart, demo seed)', () => {
    const sites = [
      'diagnosis/diagnosis.controller.ts',
      'triggers/triggers.service.ts',
      'demo/demo-connection.service.ts',
    ];
    for (const rel of sites) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      expect(src).toMatch(/\.launch\(/);
    }
  });
});
