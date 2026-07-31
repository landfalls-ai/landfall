// watch.spec.ts — runWatch against the fake ports (contracts/watcher-issue.md
// §7). One issue for `regressed`; zero when a matching open issue exists
// (FR-009); zero within the 14-day cooldown after a matching CLOSED issue;
// zero for `low-volume` and `outage`; zero for `recovered`; non-zero exit and
// zero create() calls for `query-failure`; no test can call a mutate/close
// method because none exists on IssueTracker (FR-008, US3 AS3).
import { runWatch } from '../src/watch';
import { DEFAULT_THRESHOLDS } from '../src/thresholds';
import { fingerprint, renderMarker } from '../src/fingerprint';
import { FIXTURE_TRANSITION, FIXTURE_NOW, fakeSource, failingSource, fixtureCounts } from './fixtures';
import type { AutomatedIssue, IssueTracker } from '../src/ports';

const FP = fingerprint(FIXTURE_TRANSITION);

function fakeTracker(opts: { open?: AutomatedIssue[]; closed?: AutomatedIssue[] } = {}): {
  tracker: IssueTracker;
  created: Array<{ title: string; body: string; labels: string[] }>;
} {
  const created: Array<{ title: string; body: string; labels: string[] }> = [];
  const tracker: IssueTracker = {
    async listAutomated(state) {
      return state === 'open' ? (opts.open ?? []) : (opts.closed ?? []);
    },
    async create(input) {
      created.push(input);
      return { number: created.length, url: `https://github.com/pickjonathan/landfall/issues/${created.length}` };
    },
  };
  return { tracker, created };
}

const silentLogger = { log: () => undefined };

describe('runWatch — filing', () => {
  it('files exactly one issue for the regressed fixture, with correct evidence', async () => {
    const { tracker, created } = fakeTracker();
    const result = await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });

    expect(created).toHaveLength(1);
    expect(created[0].labels).toEqual(['analytics-regression', 'automated']);
    expect(created[0].body).toContain(renderMarker(FP));
    expect(result.filed).toHaveLength(1);
    expect(result.filed[0].fingerprint).toBe(FP);
  });

  it('files nothing for the ok fixture', async () => {
    const { tracker, created } = fakeTracker();
    await runWatch({
      source: fakeSource(fixtureCounts('ok')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(0);
  });

  it('files nothing for the low-volume fixture (FR-010)', async () => {
    const { tracker, created } = fakeTracker();
    await runWatch({
      source: fakeSource(fixtureCounts('low-volume')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(0);
  });

  it('files nothing for the outage fixture (volume-anomaly, not a regression)', async () => {
    const { tracker, created } = fakeTracker();
    await runWatch({
      source: fakeSource(fixtureCounts('outage')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(0);
  });

  it('files nothing for the recovered fixture', async () => {
    const { tracker, created } = fakeTracker();
    await runWatch({
      source: fakeSource(fixtureCounts('recovered')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(0);
  });
});

describe('runWatch — duplicate suppression (FR-009)', () => {
  it('files zero when a matching OPEN issue already exists', async () => {
    const { tracker, created } = fakeTracker({
      open: [{ number: 1, body: renderMarker(FP) }],
    });
    const result = await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(0);
    expect(result.filed).toHaveLength(0);
  });

  it('files zero when a matching issue was closed 3 days ago (within the 14-day cooldown)', async () => {
    const closedAt = new Date(FIXTURE_NOW.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const { tracker, created } = fakeTracker({
      closed: [{ number: 1, body: renderMarker(FP), closedAt }],
    });
    await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(0);
  });

  it('files again once the cooldown has fully elapsed (15 days since close)', async () => {
    const closedAt = new Date(FIXTURE_NOW.getTime() - 15 * 24 * 60 * 60 * 1000).toISOString();
    const { tracker, created } = fakeTracker({
      closed: [{ number: 1, body: renderMarker(FP), closedAt }],
    });
    await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(1);
  });

  it('an open issue for a DIFFERENT fingerprint does not suppress this one', async () => {
    const { tracker, created } = fakeTracker({
      open: [{ number: 1, body: renderMarker('golden-path:org.created>onboarding.completed') }],
    });
    await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(1);
  });
});

describe('runWatch — --dry-run', () => {
  it('files nothing but still returns the verdicts', async () => {
    const { tracker, created } = fakeTracker();
    const result = await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
      dryRun: true,
    });
    expect(created).toHaveLength(0);
    expect(result.filed).toHaveLength(0);
    expect(result.verdicts[0].verdict).toBe('regression');
  });
});

describe('runWatch — data-source failure (query-failure)', () => {
  it('rejects, and calls create() zero times', async () => {
    const { tracker, created } = fakeTracker();
    await expect(
      runWatch({
        source: failingSource(),
        tracker,
        thresholds: DEFAULT_THRESHOLDS,
        now: FIXTURE_NOW,
        logger: silentLogger,
      }),
    ).rejects.toThrow();
    expect(created).toHaveLength(0);
  });
});

describe('runWatch — determinism (FR-014 / SC-007)', () => {
  it('two runs over identical input produce identical verdicts and identical filed bodies', async () => {
    const run = () => {
      const { tracker, created } = fakeTracker();
      return runWatch({
        source: fakeSource(fixtureCounts('regressed')),
        tracker,
        thresholds: DEFAULT_THRESHOLDS,
        now: FIXTURE_NOW,
        logger: silentLogger,
      }).then((result) => ({ result, created }));
    };
    const first = await run();
    const second = await run();
    expect(second.result.verdicts).toEqual(first.result.verdicts);
    expect(second.created[0].body).toBe(first.created[0].body);
    expect(second.created[0].title).toBe(first.created[0].title);
  });
});

describe('IssueTracker — structurally cannot mutate/close (FR-008, US3 AS3)', () => {
  it('has no update/comment/close method at all', async () => {
    const { tracker } = fakeTracker();
    expect((tracker as unknown as Record<string, unknown>).update).toBeUndefined();
    expect((tracker as unknown as Record<string, unknown>).comment).toBeUndefined();
    expect((tracker as unknown as Record<string, unknown>).close).toBeUndefined();
    // @ts-expect-error — IssueTracker has no `close` method; this is a
    // COMPILE-TIME guarantee, not just a runtime one (ports.ts).
    expect(tracker.close).toBeUndefined();
  });

  it('runWatch never calls anything other than listAutomated/create even on a recovered metric', async () => {
    const calls: string[] = [];
    const tracker: IssueTracker = {
      async listAutomated(state) {
        calls.push(`listAutomated:${state}`);
        return [];
      },
      async create(input) {
        calls.push('create');
        return { number: 1, url: 'https://example.com/1' };
      },
    };
    await runWatch({
      source: fakeSource(fixtureCounts('recovered')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    // No regression -> listAutomated is never even called (nothing to suppress-check).
    expect(calls).toEqual([]);
  });
});

describe('FR-012 — a filed issue carries no tenant/org dimension', () => {
  const TENANT_KEYS = /tenant|organization|org_id|orgid|tenant_id|tenantid/i;

  it('the title and body of a filed issue are globally aggregated only', async () => {
    const { tracker, created } = fakeTracker();
    await runWatch({
      source: fakeSource(fixtureCounts('regressed')),
      tracker,
      thresholds: DEFAULT_THRESHOLDS,
      now: FIXTURE_NOW,
      logger: silentLogger,
    });
    expect(created).toHaveLength(1);
    expect(created[0].title).not.toMatch(TENANT_KEYS);
    expect(created[0].body).not.toMatch(TENANT_KEYS);
  });
});
