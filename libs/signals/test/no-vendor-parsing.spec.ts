// no-vendor-parsing.spec.ts, 20260906-204144-data-source-sdk (T048, SC-003): the guard that
// keeps per-vendor payload parsing inside the source plugins. A consumer (the dashboard
// engine, the timeline watcher, live metrics, the diagnosis agent) reads a source's answer
// through its `toSeries`/`toEntries`; it must not know that CloudWatch says `Datapoints`,
// Datadog says `pointlist`, or Prometheus says `resultType`. The only lines allowed to name
// those tokens outside `libs/signals/src/plugins/**` carry a `// vendor-fallback:` marker,
// and there are at most FOUR of them:
//
//   1. `libs/dashboard-engine/src/widget-plan/widget-plan.ts` `classifyRaw`: recognizes a
//      CloudWatch metric envelope AS A METRIC SHAPE when no adapter shaped it (research R3,
//      "classifyRaw keeps structural sniffing as the raw fallback only"); nothing is parsed.
//   2. `apps/core-api/src/incidents/watcher/watcher.service.ts` `extractCrossingValue`: the
//      pre-SDK crossing parse, reached only when the source offers no `toSeries`.
//   3. `apps/core-api/src/live-metrics/live-metrics.service.ts` `fallbackPoints`: the same
//      fallback for the demo widgets.
//   4. One spare, so a future consumer's documented fallback does not need this file edited
//      before it is reviewed; a fifth marker is a design smell and fails here on purpose.
//
// Test files are not scanned: a spec may name a vendor shape to prove the fallback.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const SCANNED = [
  'libs/dashboard-engine/src',
  'apps/core-api/src/incidents/watcher',
  'apps/core-api/src/live-metrics',
  'libs/diagnosis-agent/src',
];
const ALLOWED_PREFIX = 'libs/signals/src/plugins/';
const VENDOR_TOKEN = /Datapoints|MetricDataResults|pointlist|resultType/;
const MARKER = '// vendor-fallback:';
const MAX_MARKED_LINES = 4;
const SOURCE_EXT = /\.(ts|mts|cts|js|mjs|cjs)$/;
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]s$|(^|\/)(test|__tests__|local-harness)\//;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (abs: string): void => {
    for (const name of readdirSync(abs)) {
      const full = join(abs, name);
      if (name === 'node_modules' || name === 'dist') continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (SOURCE_EXT.test(name) && !TEST_FILE.test(relative(ROOT, full))) out.push(full);
    }
  };
  walk(dir);
  return out;
}

interface Hit {
  file: string;
  line: number;
  text: string;
  marked: boolean;
}

function scan(): Hit[] {
  const hits: Hit[] = [];
  for (const dir of SCANNED) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      const rel = relative(ROOT, file);
      if (rel.startsWith(ALLOWED_PREFIX)) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((text, i) => {
          if (VENDOR_TOKEN.test(text)) hits.push({ file: rel, line: i + 1, text: text.trim(), marked: text.includes(MARKER) });
        });
    }
  }
  return hits;
}

describe('no vendor parsing outside the source plugins (20260906-204144-data-source-sdk, SC-003)', () => {
  const hits = scan();

  it('scans the four consumer trees', () => {
    for (const dir of SCANNED) expect(statSync(join(ROOT, dir)).isDirectory()).toBe(true);
  });

  it('names no vendor payload token on an unmarked line', () => {
    const unmarked = hits.filter((h) => !h.marked).map((h) => `${h.file}:${h.line}: ${h.text}`);
    expect(unmarked).toEqual([]);
  });

  it(`keeps at most ${MAX_MARKED_LINES} marked fallback lines`, () => {
    const marked = hits.filter((h) => h.marked).map((h) => `${h.file}:${h.line}`);
    expect(marked.length).toBeLessThanOrEqual(MAX_MARKED_LINES);
  });
});
