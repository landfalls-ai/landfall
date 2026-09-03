// context-filter.structural.spec.ts — shared-context governance (20260903-101046)
// T012, the structural half of Principle II Obligation 1 (FR-018).
//
// `context-filter.ts` exports ONE entry point production code may call,
// `agentVisible`, which composes the bookkeeping drop, quarantine and admission
// in the one order that keeps every drop honest. The pieces stay exported (unit
// tests and the file's own use need them), which means a future call site could
// call `admittedOnly(` or `excludeQuarantined(` directly, skip the bookkeeping
// drop, and hand a `governance.pulled` row to an agent. That leak would be
// silent: nothing crashes, and the row looks like any other timeline event.
//
// So the rule is enforced on the SOURCE, not on behaviour. Every production
// file under `apps/core-api/src` is read, comments are stripped (a comment may
// legitimately quote the old idiom; only a CALL bypasses the chokepoint), and
// the test fails if any of them still calls either piece directly. The failure
// message names the offending files so the fix is one grep away.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC_ROOT = join(__dirname, '..');

/** The pieces `agentVisible` composes. A direct call to either one bypasses
 * the bookkeeping drop, which is exactly what this test forbids. */
const FORBIDDEN_CALLS = ['admittedOnly(', 'excludeQuarantined('] as const;

/** The one file allowed to call the pieces: the chokepoint itself. */
const CHOKEPOINT = join(__dirname, 'context-filter.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
      continue;
    }
    if (!full.endsWith('.ts')) continue;
    if (full.endsWith('.spec.ts') || full.endsWith('.d.ts')) continue;
    if (full === CHOKEPOINT) continue;
    out.push(full);
  }
  return out;
}

/** Drop `/* … *\/` blocks and whole-line `//` / `*` comments. Deliberately
 * coarse: a URL inside a string survives, and that is fine, because the
 * needles are function CALLS, which never appear inside a URL. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trimStart();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*');
    })
    .join('\n');
}

describe('context-filter chokepoint (FR-018, structural)', () => {
  it('no production file under apps/core-api/src calls admittedOnly( or excludeQuarantined( directly', () => {
    const files = walk(SRC_ROOT);
    // Sanity: the walk actually found the call sites this test exists to guard.
    expect(files.length).toBeGreaterThan(50);

    const offenders: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      const hits = FORBIDDEN_CALLS.filter((needle) => code.includes(needle));
      if (hits.length) offenders.push(`${relative(SRC_ROOT, file)}  (${hits.join(', ')})`);
    }

    if (offenders.length) {
      throw new Error(
        'Direct calls to the context-filter pieces bypass the bookkeeping drop (FR-018). ' +
          'Call `agentVisible(timeline, viewer, opts)` from `vetting/context-filter.ts` instead.\n' +
          'Offending files:\n  ' +
          offenders.join('\n  '),
      );
    }
  });

  it('the chokepoint itself still composes all three drops, in order', () => {
    // Guards the guard: if somebody rewrites `agentVisible` to skip a piece,
    // the first test stays green while the property it exists for is gone.
    const code = stripComments(readFileSync(CHOKEPOINT, 'utf8'));
    expect(code).toContain('admittedOnly(excludeQuarantined(excludeBookkeeping(timeline)), viewer, opts)');
  });
});
