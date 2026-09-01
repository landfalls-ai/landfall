// us5-self-check.spec.ts — FR-046 / US5 AC5 (Landfall Edge T136).
//
// ⚠️ THE ASSERTION THIS FILE EXISTS FOR IS THE ONE ABOUT `incomplete`.
//
// plan.md's Post-Design Constitution Re-Check makes two round trips mandatory:
// the guardrail permission hook actually FIRES (T145) and inbound context
// actually REACHES the model (T144). Both need the Full tier's ACP session,
// which is Phase 8 work. They are registered here, marked REQUIRED, and report
// `unavailable`.
//
// A self-check that silently skipped what it could not test would produce a
// GREEN result on a machine where the two things most worth verifying were never
// verified — converting "we do not know" into "we checked", which is worse than
// having no self-check at all. So the verdict rule is: a required check that is
// `unavailable` yields `incomplete`, never `pass`.
//
// The day Phase 8 lands, wiring those two probes is what turns this suite green,
// and forgetting to wire them is what keeps it red.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MirrorStore } from '../src/daemon/mirror/store';
import { Spool } from '../src/daemon/spool/spool';
import { runSelfCheck, SYNTHETIC_INCIDENT_ID, verdictOf, type CheckResult } from '../src/daemon/verify/self-check';

let dir: string;
let store: MirrorStore;
let spool: Spool;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lf-selfcheck-'));
  store = new MirrorStore({
    dbPath: join(dir, 'mirror.db'),
    keyStore: { getOrCreateKey: () => Buffer.alloc(32, 7) },
  });
  spool = new Spool({ dir: join(dir, 'spool') });
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const result = (id: string, results: CheckResult[]): CheckResult => results.find((r) => r.id === id)!;

describe('the two mandatory round trips', () => {
  it('are BOTH registered and BOTH required — not omitted for Phase 8', () => {
    // Omitting them would mean a later implementer had to remember to add them,
    // and nothing would fail if they did not.
    return runSelfCheck({ store, spool }).then((report) => {
      for (const id of ['inbound-context-delivery', 'guardrail-permission-hook']) {
        const check = result(id, report.results);
        expect(check).toBeDefined();
        expect(check.required).toBe(true);
      }
    });
  });

  it('report `unavailable` today — never a stubbed pass', async () => {
    // Stubbing the guardrail check green would report a guardrail that fires on
    // a machine where no guardrail exists: the single most dangerous lie this
    // product could tell, since the point of a guardrail is that somebody stops
    // watching once they believe it is there.
    const report = await runSelfCheck({ store, spool });
    expect(result('guardrail-permission-hook', report.results).outcome).toBe('unavailable');
    expect(result('inbound-context-delivery', report.results).outcome).toBe('unavailable');
  });

  it('name the task that closes them, so the gap is actionable rather than mysterious', async () => {
    const report = await runSelfCheck({ store, spool });
    expect(result('inbound-context-delivery', report.results).detail).toContain('T144');
    expect(result('guardrail-permission-hook', report.results).detail).toContain('T145');
  });

  it('turn the verdict to `pass` once Phase 8 supplies a real probe', async () => {
    const report = await runSelfCheck({
      store,
      spool,
      acp: {
        contextRoundTrip: async () => ({ ok: true, detail: 'the sentinel came back' }),
        permissionHookFires: async () => ({ ok: true, detail: 'a destructive command was refused' }),
      },
    });
    expect(report.verdict).toBe('pass');
  });

  it('turn the verdict to `fail` when a probe runs and reports a broken round trip', async () => {
    // ⚠️ AN ADAPTER THAT ADVERTISES A CAPABILITY AND DROPS THE BLOCK IS EXACTLY
    // WHAT THIS CHECK IS FOR. "delivery must be asserted, not assumed" —
    // a schema read would pass here.
    const report = await runSelfCheck({
      store,
      spool,
      acp: {
        contextRoundTrip: async () => ({ ok: false, detail: 'the sentinel never reached the model' }),
        permissionHookFires: async () => ({ ok: true, detail: 'ok' }),
      },
    });
    expect(report.verdict).toBe('fail');
    expect(report.summary).toContain('NOT ready');
  });
});

describe('the verdict rule', () => {
  const check = (over: Partial<CheckResult>): CheckResult => ({
    id: 'x',
    title: 't',
    required: true,
    outcome: 'pass',
    detail: 'd',
    durationMs: 0,
    ...over,
  });

  it('never collapses `unavailable` into `pass`', () => {
    expect(verdictOf([check({}), check({ outcome: 'unavailable' })])).toBe('incomplete');
  });

  it('prefers `fail` over `incomplete` when both are present', () => {
    expect(verdictOf([check({ outcome: 'fail' }), check({ outcome: 'unavailable' })])).toBe('fail');
  });

  it('ignores an unavailable OPTIONAL check', () => {
    // "You have not signed in yet" is not a broken installation.
    expect(verdictOf([check({}), check({ required: false, outcome: 'unavailable' })])).toBe('pass');
  });
});

describe('the summary line', () => {
  it('never says "ready" on an incomplete run, and says not to assume the rest works', async () => {
    // The one sentence most operators read, and the last place a
    // could-not-check can quietly become a checked.
    const report = await runSelfCheck({ store, spool });
    expect(report.verdict).toBe('incomplete');
    expect(report.summary).not.toMatch(/\bis ready\b/);
    expect(report.summary).toContain('Do not treat the unchecked parts as working');
  });
});

describe('the local pipeline is DRIVEN, not inspected', () => {
  it('writes and reads back a real encrypted mirror entry, then cleans up', async () => {
    const report = await runSelfCheck({ store, spool });
    expect(result('local-store', report.results).outcome).toBe('pass');
    // A synthetic incident left in the mirror would appear in any surface that
    // lists what this daemon knows about.
    expect(store.entriesSince(SYNTHETIC_INCIDENT_ID, -1)).toEqual([]);
  });

  it('runs a real harness hook payload through the real adapters and classifier', async () => {
    // The hop that decides whether an investigator's work reaches the room at
    // all, and it is silent when it breaks: a hook that normalizes to nothing
    // produces no error anywhere.
    const report = await runSelfCheck({ store, spool });
    const check = result('capture-classification', report.results);
    expect(check.outcome).toBe('pass');
    expect(check.detail).toContain('classified as');
  });

  it('queues a spool entry, reads it back OFF DISK, and removes it again', async () => {
    const report = await runSelfCheck({ store, spool });
    expect(result('outbound-spool', report.results).outcome).toBe('pass');
    // Nothing synthetic is left that a real reconnect could publish into a real
    // war room.
    expect(spool.pending(SYNTHETIC_INCIDENT_ID)).toEqual([]);
  });

  it('reports the control plane as `unavailable` (not failed) when none is configured', async () => {
    const report = await runSelfCheck({ store, spool });
    const check = result('control-plane', report.results);
    expect(check.outcome).toBe('unavailable');
    expect(check.required).toBe(false);
  });

  it('fails the control-plane check when one IS configured and unreachable', async () => {
    const report = await runSelfCheck({
      store,
      spool,
      controlPlane: { apiBase: 'https://api.example.invalid', probe: async () => false },
    });
    expect(result('control-plane', report.results).outcome).toBe('fail');
  });
});

describe('it never throws out of setup', () => {
  it('records a throwing check as `fail` rather than propagating', async () => {
    // It runs at the end of setup on a machine nobody is watching. An exception
    // there is a setup that reports nothing at all, which is the failure FR-046
    // exists to remove, arrived at from the other direction.
    const report = await runSelfCheck({
      store,
      spool,
      acp: {
        contextRoundTrip: async () => {
          throw new Error('adapter exploded');
        },
        permissionHookFires: async () => ({ ok: true, detail: 'ok' }),
      },
    });
    expect(result('inbound-context-delivery', report.results).outcome).toBe('fail');
    expect(result('inbound-context-delivery', report.results).detail).toContain('adapter exploded');
  });

  it('every result carries a detail — a result with none is one nobody can act on', async () => {
    const report = await runSelfCheck({ store, spool });
    for (const check of report.results) expect(check.detail.trim().length).toBeGreaterThan(0);
  });
});
