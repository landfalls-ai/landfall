// event-names.spec.ts — the drift guard (plan.md Complexity Tracking row 2).
// Event names are DELIBERATELY duplicated across three files (neither Vite
// SPA imports any @landfall/* workspace package today — research.md
// Decision 10). This test reads all three files from disk (not via
// require/import — they live in different Nx projects with different
// tsconfigs) and asserts the event-name sets are byte-for-byte identical.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(__dirname, '..', '..', '..');

const FILES = {
  lib: join(REPO_ROOT, 'libs/product-analytics/src/events.ts'),
  web: join(REPO_ROOT, 'apps/web/src/analytics/events.ts'),
  marketing: join(REPO_ROOT, 'apps/marketing/src/analytics/events.ts'),
};

/** Extracts the quoted string literals inside the `EVENT_NAMES = [...]`
 * array literal from a raw source file. Deliberately a text-level extraction
 * (not an import) — see the header comment for why. */
function extractEventNames(source: string): string[] {
  const match = /EVENT_NAMES\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(source);
  if (!match) {
    throw new Error('Could not find `export const EVENT_NAMES = [...] as const` in source');
  }
  const body = match[1];
  const names: string[] = [];
  const literalRe = /'([^']+)'/g;
  let m: RegExpExecArray | null;
  while ((m = literalRe.exec(body)) !== null) {
    names.push(m[1]);
  }
  return names;
}

describe('event-name drift guard (plan.md Complexity Tracking)', () => {
  const lib = extractEventNames(readFileSync(FILES.lib, 'utf8'));
  const web = extractEventNames(readFileSync(FILES.web, 'utf8'));
  const marketing = extractEventNames(readFileSync(FILES.marketing, 'utf8'));

  it('each copy is non-empty (sanity check that extraction actually worked)', () => {
    expect(lib.length).toBeGreaterThan(0);
    expect(web.length).toBeGreaterThan(0);
    expect(marketing.length).toBeGreaterThan(0);
  });

  it('the lib is the 13-event canon (data-model.md §2)', () => {
    expect(lib).toHaveLength(13);
  });

  it('apps/web/src/analytics/events.ts matches the lib exactly (same set, same order)', () => {
    expect(web).toEqual(lib);
  });

  it('apps/marketing/src/analytics/events.ts matches the lib exactly (same set, same order)', () => {
    expect(marketing).toEqual(lib);
  });

  it('all three sets are identical', () => {
    expect(new Set(web)).toEqual(new Set(lib));
    expect(new Set(marketing)).toEqual(new Set(lib));
  });
});
