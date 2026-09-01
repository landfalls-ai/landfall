// gitleaks-corpus.spec.ts — the drift check on the ADOPTED corpus (T019).
//
// `src/gitleaks.generated.ts` is committed rather than built, so the lib stays
// dependency-free at runtime (see `rules/generate.mjs` for why). A committed
// generated file is only safe if something notices when it stops matching its
// source, and "somebody will remember to regenerate" is not that something —
// the failure mode is silent and the consequence is shipping an old secret
// corpus while the repo appears to carry a new one.
//
// So this spec RE-RUNS the generator into a temp file and diffs. It is the same
// discipline `apps/edge/test/ci-wiring.spec.ts` applies to CI wiring: assert the
// mechanism, do not trust the comment describing it.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { GITLEAKS_RULES } from '../src/gitleaks.generated';

const LIB_ROOT = resolve(__dirname, '..');
const GENERATED = join(LIB_ROOT, 'src', 'gitleaks.generated.ts');
const GENERATOR = join(LIB_ROOT, 'rules', 'generate.mjs');
const TOML = join(LIB_ROOT, 'rules', 'gitleaks.toml');

describe('the committed corpus matches its source', () => {
  it('regenerates byte-identically from rules/gitleaks.toml', () => {
    // Read the COMMITTED file first, keep a copy outside the repo, run the
    // generator, compare, and restore unconditionally. Without the restore this
    // test would repair the very drift it is meant to report — a test that
    // fixes what it checks can never fail, which is worse than not having it.
    const committed = readFileSync(GENERATED, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'edge-redaction-corpus-'));
    const backup = join(dir, 'committed.ts');
    copyFileSync(GENERATED, backup);
    let regenerated: string;
    try {
      execFileSync(process.execPath, [GENERATOR], { cwd: LIB_ROOT, stdio: 'pipe' });
      regenerated = readFileSync(GENERATED, 'utf8');
    } finally {
      copyFileSync(backup, GENERATED);
      rmSync(dir, { recursive: true, force: true });
    }
    expect(regenerated).toBe(committed);
  });

  it('vendors gitleaks own configuration, unedited at the top', () => {
    // "Adopted as data" means the file is theirs. If somebody starts hand-
    // editing rules into it, this is where that becomes visible.
    const toml = readFileSync(TOML, 'utf8');
    expect(toml).toContain('This file has been auto-generated. Do not edit manually.');
    expect(toml).toContain('title = "gitleaks config"');
  });

  it('ships the MIT license alongside the data it licenses', () => {
    const license = readFileSync(join(LIB_ROOT, 'rules', 'GITLEAKS-LICENSE'), 'utf8');
    expect(license).toContain('MIT License');
  });

  it('compiled a real corpus, not a handful of rules', () => {
    // A generator that silently dropped most of the corpus would still produce
    // a passing suite; the number is the guard.
    expect(GITLEAKS_RULES.length).toBeGreaterThan(150);
  });

  it('every compiled rule is a valid RegExp with no inline flag group left in it', () => {
    // The generator's lossy-in-one-direction translation (see its header) must
    // leave nothing that would throw at module load on a responder's laptop.
    for (const rule of GITLEAKS_RULES) {
      expect(() => new RegExp(rule.source, rule.flags)).not.toThrow();
      expect(rule.source).not.toMatch(/\(\?-?[ims]+[:)]/);
      expect(rule.source).not.toContain('(?P<');
    }
  });

  it('does not adopt trufflehog, and says why in the generated header', () => {
    // Recorded in the artifact rather than only in research.md: AGPL, and its
    // distinguishing feature makes live network calls USING the discovered
    // secret — unacceptable on a responder's laptop during an incident.
    const generated = readFileSync(GENERATED, 'utf8');
    expect(generated).toContain('trufflehog');
    expect(generated).toContain('AGPL');
  });
});
