// event-names.spec.ts — the drift guard (plan.md Complexity Tracking row 2),
// extended by feature 102.
//
// Event names are DELIBERATELY duplicated across four files (no Vite SPA
// imports any @landfall/* workspace package today — research.md Decision 10).
// This test reads them all from disk (not via require/import — they live in
// different Nx projects with different tsconfigs) and asserts the sets match.
//
// Feature 102 split the canon in two. The BROWSER half is the duplicated part,
// mirrored in three SPAs. The SERVER half lives only in the library, because
// core-api imports it directly. The new assertion this file adds is the
// important one: **no name may appear in both halves.** A name in both is not
// an error anyone would notice — it is a number that is silently twice its true
// value, which is the exact class of defect feature 102 exists to remove.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(__dirname, '..', '..', '..');

/** The three SPA copies of the browser half, plus the library's own copy. */
const BROWSER_FILES = {
  lib: join(REPO_ROOT, 'libs/product-analytics/src/events.ts'),
  web: join(REPO_ROOT, 'apps/web/src/analytics/events.ts'),
  marketing: join(REPO_ROOT, 'apps/marketing/src/analytics/events.ts'),
  docs: join(REPO_ROOT, 'apps/docs/src/analytics/events.ts'),
};

const SERVER_FILE = join(REPO_ROOT, 'libs/product-analytics/src/server-events.ts');

/** Extracts the quoted string literals inside a `<NAME> = [...] as const` array
 * literal from a raw source file. Deliberately a text-level extraction (not an
 * import) — see the header comment for why. */
function extractNames(source: string, constName: string): string[] {
  const re = new RegExp(`${constName}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as const`);
  const match = re.exec(source);
  if (!match) {
    throw new Error(`Could not find \`export const ${constName} = [...] as const\` in source`);
  }
  const names: string[] = [];
  const literalRe = /'([^']+)'/g;
  let m: RegExpExecArray | null;
  while ((m = literalRe.exec(match[1])) !== null) {
    names.push(m[1]);
  }
  return names;
}

describe('event-name drift guard (plan.md Complexity Tracking)', () => {
  // The library declares the browser half as BROWSER_EVENT_NAMES and composes
  // EVENT_NAMES from it; the SPAs, which never see the server half, keep
  // calling their own copy EVENT_NAMES.
  const lib = extractNames(readFileSync(BROWSER_FILES.lib, 'utf8'), 'BROWSER_EVENT_NAMES');
  const web = extractNames(readFileSync(BROWSER_FILES.web, 'utf8'), 'EVENT_NAMES');
  const marketing = extractNames(readFileSync(BROWSER_FILES.marketing, 'utf8'), 'EVENT_NAMES');
  const docs = extractNames(readFileSync(BROWSER_FILES.docs, 'utf8'), 'EVENT_NAMES');
  const server = extractNames(readFileSync(SERVER_FILE, 'utf8'), 'SERVER_EVENT_NAMES');

  it('each copy is non-empty (sanity check that extraction actually worked)', () => {
    for (const set of [lib, web, marketing, docs, server]) {
      expect(set.length).toBeGreaterThan(0);
    }
  });

  // 9 → 12 (2026-08-17): `onboarding.skipped` renamed to `session.resumed`
  // and the guided-demo trio (`demo.step_completed`/`demo.completed`/
  // `demo.skipped`) added.
  it('the lib declares the 12-event browser canon', () => {
    expect(lib).toHaveLength(12);
  });

  // 13 → 15 (2026-08-17): `integration.connected` and `edge_agent.joined`
  // added (activation instrumentation). 15 → 27 (feature 20260921-101054):
  // the twelve war-room chat-context timeline types, each folded by
  // map-timeline-event.ts. 27 to 28 (20261002-second-brain-learning-cycle):
  // `memory.learned`, the one row the learning pass appends per close.
  it('the lib declares the 28-event server canon', () => {
    expect(server).toHaveLength(28);
  });

  it('apps/web matches the lib browser canon exactly (same set, same order)', () => {
    expect(web).toEqual(lib);
  });

  it('apps/marketing matches the lib browser canon exactly (same set, same order)', () => {
    expect(marketing).toEqual(lib);
  });

  it('apps/docs matches the lib browser canon exactly (same set, same order)', () => {
    expect(docs).toEqual(lib);
  });

  it('all browser copies are identical', () => {
    expect(new Set(web)).toEqual(new Set(lib));
    expect(new Set(marketing)).toEqual(new Set(lib));
    expect(new Set(docs)).toEqual(new Set(lib));
  });

  // Feature 102, FR-005/FR-023. This is the assertion that keeps counts honest.
  it('no event name is emitted by both the browser and the server', () => {
    const overlap = server.filter((name) => lib.includes(name));
    expect(overlap).toEqual([]);
  });
});
