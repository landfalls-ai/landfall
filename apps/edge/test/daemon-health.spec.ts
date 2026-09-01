// daemon-health.spec.ts — T218's operator-facing health report.
//
// ⚠️ WHAT THIS FILE IS ACTUALLY GUARDING is a set of JUDGMENTS, not a data
// shape. Every one of the five checks encodes a decision about what deserves to
// wake somebody up, and every one of them is wrong in an obvious-looking
// direction:
//
//   * disconnected reported as `down` — pages an operator for a daemon doing
//     exactly what FR-004/SC-011 designed it to do, and trains them to mute it;
//   * a spool REFUSAL reported as `degraded` — the one case where captured work
//     was actually lost, filed alongside "wifi blipped";
//   * no harness reported as unhealthy — fires on every machine every morning;
//   * `guardrail: 'inactive'` reported as a fault — the default-off posture the
//     whole config surface is built around, reported as broken for every org
//     that never opted in;
//   * `guardrail: 'stale'` reported as fine — a policy surface lying, silently.
//
// So each is asserted in BOTH directions rather than only the healthy one.
import { buildDaemonHealth, MIRROR_STALE_DEGRADED_MS, SPOOL_PENDING_DEGRADED } from '../src/daemon/verify/health';
import { EMPTY_CAPTURE_STATS } from '../src/daemon/ipc/read-verbs';
import type { StatusResult } from '../src/daemon/ipc/protocol';

const NOW = Date.parse('2026-09-01T12:00:00.000Z');

function status(overrides: Partial<StatusResult> = {}): StatusResult {
  return {
    daemon: { version: '0.1.0', startedAt: '2026-09-01T09:00:00.000Z', pid: 4242 },
    controlPlane: { connected: true },
    attach: [],
    guardrail: { state: 'inactive', enforcement: 'advisory' },
    mirror: { asOfSeq: 12, freshnessMs: 1_000 },
    capture: { ...EMPTY_CAPTURE_STATS },
    ...overrides,
  };
}

function check(report: ReturnType<typeof buildDaemonHealth>, key: string) {
  const found = report.checks.find((c) => c.key === key);
  expect(found).toBeDefined();
  return found!;
}

describe('buildDaemonHealth — the operator-facing report (T218)', () => {
  it('is ok when everything is', () => {
    const report = buildDaemonHealth(status(), () => NOW);
    expect(report.state).toBe('ok');
    expect(report.observedAt).toBe('2026-09-01T12:00:00.000Z');
    expect(report.daemon).toEqual({
      version: '0.1.0',
      pid: 4242,
      startedAt: '2026-09-01T09:00:00.000Z',
    });
    // Five components, in a fixed order so a diff between two collections reads.
    expect(report.checks.map((c) => c.key)).toEqual([
      'control-plane',
      'mirror',
      'spool',
      'attach',
      'guardrail',
    ]);
  });

  it('every check carries an actionable detail, never a bare verdict', () => {
    // `self-check.ts`'s rule: a result with no detail is a result an operator
    // cannot act on. Asserted across a report where several checks are unhappy,
    // because the empty-detail bug shows up on the branches nobody exercises.
    const report = buildDaemonHealth(
      status({
        controlPlane: { connected: false, reason: 'dns' },
        guardrail: { state: 'stale', asOf: '2026-08-25T00:00:00.000Z', enforcement: 'blocking' },
        capture: { ...EMPTY_CAPTURE_STATS, refusedSpoolFull: 3 },
      }),
      () => NOW,
    );
    for (const c of report.checks) expect(c.detail.length).toBeGreaterThan(0);
  });

  describe('control-plane connectivity', () => {
    it('reports a partition as DEGRADED, not down — the product working as designed', () => {
      const report = buildDaemonHealth(
        status({ controlPlane: { connected: false, reason: 'network unreachable' } }),
        () => NOW,
      );
      expect(check(report, 'control-plane').state).toBe('degraded');
      // The detail says why it is not an outage, so an operator reading it at
      // 3am does not go looking for one.
      expect(check(report, 'control-plane').detail).toContain('network unreachable');
      expect(check(report, 'control-plane').detail).toMatch(/mirror|spool/);
      expect(report.state).toBe('degraded');
    });
  });

  describe('mirror freshness', () => {
    it('is ok inside the window and degraded outside it', () => {
      expect(
        check(
          buildDaemonHealth(status({ mirror: { asOfSeq: 9, freshnessMs: MIRROR_STALE_DEGRADED_MS } }), () => NOW),
          'mirror',
        ).state,
      ).toBe('ok');
      expect(
        check(
          buildDaemonHealth(
            status({ mirror: { asOfSeq: 9, freshnessMs: MIRROR_STALE_DEGRADED_MS + 1 } }),
            () => NOW,
          ),
          'mirror',
        ).state,
      ).toBe('degraded');
    });

    it('names the seq, so "stale" and "never synced" are distinguishable', () => {
      const never = buildDaemonHealth(
        status({ mirror: { asOfSeq: -1, freshnessMs: 10 * 60_000 } }),
        () => NOW,
      );
      expect(check(never, 'mirror').detail).toContain('seq -1');
    });
  });

  describe('the outbound spool', () => {
    it('treats a REFUSAL as down — captured work was turned away', () => {
      // The asymmetry with the control-plane check is the point: a partition
      // loses nothing, a refusal loses a finding somebody produced.
      const report = buildDaemonHealth(
        status({ capture: { ...EMPTY_CAPTURE_STATS, refusedSpoolFull: 2 } }),
        () => NOW,
      );
      expect(check(report, 'spool').state).toBe('down');
      expect(report.state).toBe('down');
      expect(check(report, 'spool').detail).toContain('2');
    });

    it('warns on depth BEFORE the bound refuses, not after', () => {
      // A fleet signal that only fired at the refusal would tell the operator
      // after the loss rather than before it.
      expect(
        check(
          buildDaemonHealth(
            status({ capture: { ...EMPTY_CAPTURE_STATS, pending: SPOOL_PENDING_DEGRADED } }),
            () => NOW,
          ),
          'spool',
        ).state,
      ).toBe('ok');
      expect(
        check(
          buildDaemonHealth(
            status({ capture: { ...EMPTY_CAPTURE_STATS, pending: SPOOL_PENDING_DEGRADED + 1 } }),
            () => NOW,
          ),
          'spool',
        ).state,
      ).toBe('degraded');
    });
  });

  describe('attach tier', () => {
    it('does NOT report "no harness on this machine" as a fault', () => {
      const report = buildDaemonHealth(status({ attach: [] }), () => NOW);
      expect(check(report, 'attach').state).toBe('ok');
      expect(check(report, 'attach').detail).toContain('no harness discovered');
    });

    it('DOES report a discovered harness that failed to attach', () => {
      const report = buildDaemonHealth(
        status({
          attach: [
            { harnessId: 'claude-code', tier: 'full' },
            { harnessId: 'codex', tier: 'detached' },
          ],
        }),
        () => NOW,
      );
      expect(check(report, 'attach').state).toBe('degraded');
      expect(check(report, 'attach').detail).toContain('codex');
    });

    it('names each harness and its tier when all are attached', () => {
      const report = buildDaemonHealth(
        status({ attach: [{ harnessId: 'claude-code', tier: 'default' }] }),
        () => NOW,
      );
      expect(check(report, 'attach').detail).toContain('claude-code=default');
    });
  });

  describe('guardrail rule-set staleness', () => {
    it('reports `inactive` as OK — default-off is the common case, not a fault', () => {
      const report = buildDaemonHealth(status({ guardrail: { state: 'inactive', enforcement: 'advisory' } }), () => NOW);
      expect(check(report, 'guardrail').state).toBe('ok');
      expect(check(report, 'guardrail').detail).toContain('default-off');
    });

    it('reports `stale` as DOWN — a policy surface enforcing the wrong rules', () => {
      // The most dangerous state this product has: somebody deleted a rule and
      // it is still firing, or added one and it is not.
      const report = buildDaemonHealth(
        status({ guardrail: { state: 'stale', asOf: '2026-08-25T00:00:00.000Z', enforcement: 'blocking' } }),
        () => NOW,
      );
      expect(check(report, 'guardrail').state).toBe('down');
      expect(report.state).toBe('down');
      expect(check(report, 'guardrail').detail).toContain('2026-08-25');
    });

    it('reports `active` as ok', () => {
      expect(
        check(buildDaemonHealth(status({ guardrail: { state: 'active', enforcement: 'blocking' } }), () => NOW), 'guardrail')
          .state,
      ).toBe('ok');
    });
  });

  describe('counters', () => {
    it('carries the drop/refusal counts T218 asks for, with a denominator', () => {
      const report = buildDaemonHealth(
        status({
          capture: {
            ...EMPTY_CAPTURE_STATS,
            offered: 200,
            pending: 4,
            refusedSpoolFull: 1,
            droppedForBackpressure: 7,
            droppedOverRedacted: 3,
            errors: 2,
          },
        }),
        () => NOW,
      );
      expect(report.counters).toEqual({
        spoolPending: 4,
        spoolRefused: 1,
        captureDroppedBackpressure: 7,
        captureDroppedOverRedacted: 3,
        captureErrors: 2,
        // Without this, a broken redactor and a quiet hour produce the same
        // drop count.
        captureOffered: 200,
      });
    });

    it('keeps backpressure drops and over-redaction drops APART', () => {
      // Different decisions with different fixes (FR-013 vs FR-009). Summing
      // them would tell an operator "capture is dropping things" and nothing
      // about which knob to turn.
      const report = buildDaemonHealth(
        status({ capture: { ...EMPTY_CAPTURE_STATS, droppedForBackpressure: 5 } }),
        () => NOW,
      );
      expect(report.counters.captureDroppedBackpressure).toBe(5);
      expect(report.counters.captureDroppedOverRedacted).toBe(0);
    });
  });

  it('takes the WORST component state as the overall verdict', () => {
    const report = buildDaemonHealth(
      status({
        controlPlane: { connected: false },
        guardrail: { state: 'stale', enforcement: 'blocking' },
      }),
      () => NOW,
    );
    // degraded + down => down. The reverse (reporting the best, or an average)
    // is how a fleet dashboard shows green over a broken guardrail.
    expect(report.state).toBe('down');
  });
});
