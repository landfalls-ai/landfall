// analytics-isolation.spec.ts — feature 102, structural guard.
//
// Two properties that are easy to state and easy to erode:
//
//   1. The vendor SDK is reachable from exactly ONE file. Keeping it there is
//      what makes the emitter testable with a fake and what makes swapping
//      destinations a one-file change rather than a search.
//
//   2. Nothing outside this directory constructs the emitter or the transport
//      directly. Every caller injects `AnalyticsService`, so the allowlist
//      chokepoint cannot be bypassed by reaching past it — which is the whole
//      basis of the claim, published in the privacy notice, that the analytics
//      processor receives pseudonymous events only.
//
// Asserted here rather than reviewed, because both erode by someone adding a
// reasonable-looking import.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      sourceFiles(full, out);
    } else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('analytics isolation (feature 102)', () => {
  const files = sourceFiles(SRC);

  it('found source files (guards against the walk silently matching nothing)', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('only posthog.client.ts imports the vendor SDK', () => {
    const importers = files.filter((f) => /from 'posthog-node'/.test(readFileSync(f, 'utf8')));
    expect(importers.map((f) => f.replace(SRC, ''))).toEqual(['/analytics/posthog.client.ts']);
  });

  it('nothing outside the analytics directory constructs the transport', () => {
    const offenders = files
      .filter((f) => !f.includes('/analytics/'))
      .filter((f) => /new PostHogTransport\(/.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => f.replace(SRC, ''))).toEqual([]);
  });

  it('nothing outside the analytics directory constructs the emitter directly', () => {
    // `new AnalyticsService(...)` outside this directory means a caller built
    // its own, bypassing the configured one and, with it, the chokepoint.
    const offenders = files
      .filter((f) => !f.includes('/analytics/'))
      .filter((f) => /new AnalyticsService\(/.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => f.replace(SRC, ''))).toEqual([]);
  });
});
