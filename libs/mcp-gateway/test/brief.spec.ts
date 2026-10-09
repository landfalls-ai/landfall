// brief.spec.ts — the manager brief's truthfulness contract (feature 042,
// T033–T036; FR-016, FR-019, FR-020, FR-023, FR-024, FR-026, FR-027;
// SC-004, SC-006; contracts/manager-brief.md invariants 1–10).
import { UNKNOWN_CAUSE, UNKNOWN_CONTAINMENT, UNKNOWN_IMPACT, buildManagerBrief, formatElapsed } from '../src/brief';
import { serializeToolResult } from '../src/redact';
import { briefInput, claim, confidenceInputs } from './fixtures';

describe('invariant 1 — every working theory appears ONLY inside workingTheories', () => {
  const view = buildManagerBrief(
    briefInput({
      confidence: confidenceInputs({ gateEnabled: true }),
      claims: [
        claim({
          seq: 5,
          claimClass: 'causal',
          statement: 'A CDN origin configuration change at 13:58 is causing the 5xx errors.',
          shortfallText: 'To admit this causal claim: get 1 more corroboration.',
        }),
      ],
    }),
  );

  it('puts the uncorroborated hypothesis in workingTheories', () => {
    expect(view.workingTheories).toHaveLength(1);
    expect(view.workingTheories[0].statement).toContain('CDN origin configuration change');
  });

  it('never states it as the cause — impact and containment do not mention it', () => {
    expect(view.impact).toEqual({ unknown: true });
    expect(view.containment.detail ?? '').not.toContain('CDN');
    expect(JSON.stringify(view.severity)).not.toContain('CDN');
    expect(JSON.stringify(view.ownership)).not.toContain('CDN');
  });

  it('never puts it in the stakeholder paragraph (invariant 2)', () => {
    expect(view.stakeholderUpdate).not.toContain('CDN');
    expect(view.stakeholderUpdate).not.toContain('13:58');
    // Mechanical form of the same check: no distinctive word of any working
    // theory may appear in the forwardable paragraph.
    for (const theory of view.workingTheories) {
      for (const word of theory.statement.split(/\W+/).filter((w) => w.length > 6)) {
        expect(view.stakeholderUpdate).not.toContain(word);
      }
    }
  });
});

describe('invariant 3 — quarantined content appears nowhere, under any configuration', () => {
  const flagged = 'The payment provider is returning 500s to every request.';

  it.each([true, false])('is absent from the whole brief with the gate %s', (gateEnabled) => {
    const view = buildManagerBrief(
      briefInput({
        confidence: confidenceInputs({
          gateEnabled,
          admittedSeqs: new Set([7]),
          quarantinedSeqs: new Set([7]),
        }),
        claims: [claim({ seq: 7, claimClass: 'correlation', statement: flagged })],
      }),
    );
    expect(JSON.stringify(view)).not.toContain('payment provider');
    expect(view.workingTheories).toHaveLength(0);
    expect(view.impact).toEqual({ unknown: true });
  });
});

describe('invariant 4 — the gate-off brief is MORE cautious, and says so (SC-005)', () => {
  const view = buildManagerBrief(
    briefInput({
      confidence: confidenceInputs({ gateEnabled: false, admittedSeqs: new Set([1, 2]) }),
      claims: [
        claim({ seq: 1, claimClass: 'observation', statement: 'Checkout failed for 14% of EU sessions.' }),
        claim({ seq: 2, claimClass: 'causal', statement: 'The origin rollback caused it.' }),
      ],
    }),
  );

  it('has no element with basis admitted-claim', () => {
    expect(JSON.stringify(view)).not.toContain('admitted-claim');
  });

  it('leaves impact unknown even though a matching claim exists and is "admitted"', () => {
    expect(view.impact).toEqual({ unknown: true });
    expect(view.unknowns).toContain(UNKNOWN_IMPACT);
  });

  it('states in confidenceNote that the gate is off', () => {
    expect(view.confidenceNote).toContain('has not enabled corroboration');
  });

  it('still answers the recorded-fact questions — this is what keeps it useful', () => {
    expect(view.severity).toEqual({ value: 'sev-1', confidence: 'established', basis: 'recorded-fact' });
    expect(view.lifecycle.confidence).toBe('established');
    expect(view.startedAt).toBe('2026-07-31T14:02:11.000Z');
    expect(view.elapsed).toBe('1h 47m');
  });
});

describe('invariant 5 — determinism (SC-006): no model, no clock, byte-identical', () => {
  it('produces a byte-identical view across repeated calls', () => {
    const input = briefInput({
      claims: [claim({ seq: 1, statement: 'a' }), claim({ seq: 2, statement: 'b' })],
    });
    const a = JSON.stringify(buildManagerBrief(input));
    const b = JSON.stringify(buildManagerBrief(input));
    const c = JSON.stringify(buildManagerBrief({ ...input }));
    expect(a).toBe(b);
    expect(a).toBe(c);
  });

  it('does not read the wall clock — elapsed comes from the injected `now`', () => {
    const one = buildManagerBrief(briefInput({ now: '2026-07-31T15:49:11.000Z' }));
    const two = buildManagerBrief(briefInput({ now: '2026-07-31T20:02:11.000Z' }));
    expect(one.elapsed).toBe('1h 47m');
    expect(two.elapsed).toBe('6h 0m');
  });

  it('constructs no model client — the module imports nothing that could', () => {
    // Structural, not behavioural: the pure lib has no dependency that can reach
    // a network, so a model invocation is not merely absent, it is impossible.
    const pkg = require('../package.json') as { dependencies?: Record<string, string> };
    // 20260904-130050: the widget catalog is a pure, dependency-free workspace lib
    // (types, validators, a gazetteer) — it reaches no network either.
    expect(pkg.dependencies ?? {}).toEqual({ '@landfall/widget-catalog': 'workspace:*' });
    const catalogPkg = require('../../widget-catalog/package.json') as { dependencies?: Record<string, string> };
    expect(catalogPkg.dependencies ?? {}).toEqual({});
  });

  it('formats elapsed deterministically and without a locale', () => {
    expect(formatElapsed('2026-07-31T14:00:00Z', '2026-07-31T14:12:00Z')).toBe('12m');
    expect(formatElapsed('2026-07-31T14:00:00Z', '2026-07-31T15:47:00Z')).toBe('1h 47m');
    expect(formatElapsed('2026-07-28T14:00:00Z', '2026-07-31T18:00:00Z')).toBe('3d 4h');
    expect(formatElapsed('nonsense', '2026-07-31T14:00:00Z')).toBe('unknown');
  });
});

describe('invariant 7 — unknowns are explicit questions, not omitted fields (FR-023)', () => {
  it('names each unanswerable question rather than dropping the field', () => {
    const view = buildManagerBrief(briefInput({ claims: [] }));
    expect(view.unknowns).toContain(UNKNOWN_IMPACT);
    expect(view.unknowns).toContain(UNKNOWN_CAUSE);
    expect(view.unknowns).toContain(UNKNOWN_CONTAINMENT);
    expect(view).toHaveProperty('impact');
    expect(view).toHaveProperty('containment');
  });

  it('drops a question once it has an established answer', () => {
    const view = buildManagerBrief(
      briefInput({
        confidence: confidenceInputs({ gateEnabled: true, admittedSeqs: new Set([1]) }),
        claims: [
          claim({ seq: 1, claimClass: 'observation', statement: 'EU checkout is failing for most customers.' }),
        ],
        remediation: { proposedCount: 1, appliedExternallyCount: 0 },
      }),
    );
    expect(view.impact).toMatchObject({ confidence: 'established' });
    expect(view.unknowns).not.toContain(UNKNOWN_IMPACT);
    expect(view.unknowns).not.toContain(UNKNOWN_CONTAINMENT);
    expect(view.unknowns).toContain(UNKNOWN_CAUSE);
  });
});

describe('invariant 8 — a closed incident yields an honest final brief (FR-027)', () => {
  const view = buildManagerBrief(
    briefInput({
      lifecycle: 'resolved',
      resolution: { at: '2026-07-31T16:32:11.000Z', how: 'The CDN origin was rolled back.' },
    }),
  );

  it('reports it as resolved, with duration and how', () => {
    expect(view.lifecycle.value).toBe('resolved');
    expect(view.resolution).toEqual({
      at: '2026-07-31T16:32:11.000Z',
      duration: '2h 30m',
      how: 'The CDN origin was rolled back.',
    });
    expect(view.elapsed).toBe('2h 30m');
  });

  it('does not report it as ongoing in the stakeholder paragraph', () => {
    expect(view.stakeholderUpdate).toContain('has been resolved');
    expect(view.containment.state).toBe('contained');
  });
});

describe('invariant 9 — coverage always states the window (FR-026)', () => {
  it('reports the window and the truncation flag', () => {
    const view = buildManagerBrief(
      briefInput({ coverage: { window: 'last 200 events', eventsConsidered: 200, truncated: true } }),
    );
    expect(view.coverage).toEqual({ window: 'last 200 events', eventsConsidered: 200, truncated: true });
  });
});

describe('invariant 10 — a brand-new incident still returns a brief', () => {
  const view = buildManagerBrief(
    briefInput({
      claims: [],
      lastUpdated: '2026-07-31T14:02:11.000Z',
      now: '2026-07-31T14:03:11.000Z',
      coverage: { window: 'since the incident opened', eventsConsidered: 1, truncated: false },
    }),
  );

  it('populates recorded facts and puts everything else in unknowns', () => {
    expect(view.severity.value).toBe('sev-1');
    expect(view.elapsed).toBe('1m');
    expect(view.impact).toEqual({ unknown: true });
    expect(view.unknowns.length).toBeGreaterThanOrEqual(3);
    expect(view.workingTheories).toEqual([]);
  });

  it('produces a stakeholder paragraph that says less rather than guessing', () => {
    expect(view.stakeholderUpdate).toContain('We are investigating an issue reported at 14:02 UTC');
    expect(view.stakeholderUpdate).toContain('We have not yet confirmed');
    expect(view.stakeholderUpdate).not.toMatch(/\d+%/);
  });
});

describe('FR-016 — an allow-list cannot leak engineering detail', () => {
  const noisy = [
    'TypeError: Cannot read properties of undefined\n    at Object.<anonymous> (/srv/app/index.js:42:13)',
    '2026-07-31T14:02:11Z ERROR upstream=origin-1 status=502 trace_id=abc',
    'SELECT count(*) FROM orders WHERE created_at > now() - interval \'5 minutes\'',
    'sum(rate(http_requests_total{status=~"5.."}[5m]))',
    'sha256:9f2c1e0a7b3d4f5e6a7b8c9d0e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b',
  ];

  it('excludes stack traces, log lines, query text, metric expressions and hashes', () => {
    const view = buildManagerBrief(
      briefInput({
        // Every one of these is a claim the platform recorded; none is a NAMED
        // source of any brief field, so none can reach the output.
        claims: noisy.map((statement, i) => claim({ seq: 100 + i, claimClass: 'directive', statement })),
        confidence: confidenceInputs({ gateEnabled: true, admittedSeqs: new Set([100, 101, 102, 103, 104]) }),
      }),
    );
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('TypeError');
    expect(serialized).not.toContain('SELECT count');
    expect(serialized).not.toContain('http_requests_total');
    expect(serialized).not.toContain('trace_id');
    expect(view.impact).toEqual({ unknown: true });
    expect(view.stakeholderUpdate).not.toContain('502');
  });

  it('survives the redaction assertion — no raw identifier escapes (SC-013)', () => {
    const view = buildManagerBrief(briefInput());
    expect(() => serializeToolResult(view)).not.toThrow();
  });
});

describe('the stakeholder paragraph', () => {
  it('names a decision without describing how to take it', () => {
    const view = buildManagerBrief(
      briefInput({
        remediation: { proposedCount: 1, appliedExternallyCount: 0 },
        pendingDecisions: [
          {
            kind: 'remediation-proposal',
            track: 'fast-stabilization',
            whatItWouldDo: 'Roll the CDN origin back to the previous configuration',
            whatItWouldAffect: 'EU edge traffic; no data change',
            state: 'suggested',
            proposedBy: 'Diagnosis Agent',
            actionableIn: 'outside-landfall',
          },
        ],
      }),
    );
    expect(view.stakeholderUpdate).toContain('One action is awaiting a decision from our team.');
    expect(view.stakeholderUpdate).not.toContain('CDN');
    expect(view.containment.state).toBe('mitigating');
  });

  it('says explicitly when nothing is waiting on a decision', () => {
    const view = buildManagerBrief(briefInput());
    expect(view.stakeholderUpdate).toContain('No action is currently waiting on a decision.');
  });

  it('never promises a resolution time', () => {
    const view = buildManagerBrief(briefInput());
    expect(view.stakeholderUpdate).not.toMatch(/will be (fixed|resolved) (by|within)/i);
    expect(view.stakeholderUpdate).toContain('The next update will follow as the situation develops.');
  });
});

// ---------------------------------------------------------------------------
// Feature 081 — the outcome-first block for non-ongoing incidents (FR-006)
// ---------------------------------------------------------------------------

describe('feature 081 — outcome-first for non-ongoing incidents', () => {
  const resolution = { at: '2026-07-31T18:02:11.000Z', how: 'CDN configuration reverted.' };

  it('emits outcome as the FIRST key when the incident is closed', () => {
    const view = buildManagerBrief(briefInput({ lifecycle: 'closed', resolution }));
    expect(Object.keys(view)[0]).toBe('outcome');
    expect(view.outcome).toEqual({
      lifecycle: 'closed',
      closedAt: '2026-07-31T18:02:11.000Z',
      how: 'CDN configuration reverted.',
    });
  });

  it('emits outcome for resolved and archived lifecycles too', () => {
    for (const lifecycle of ['resolved', 'archived'] as const) {
      const view = buildManagerBrief(briefInput({ lifecycle, resolution }));
      expect(view.outcome?.lifecycle).toBe(lifecycle);
    }
  });

  it('emits outcome with lifecycle alone when no closing transition was recorded', () => {
    const view = buildManagerBrief(briefInput({ lifecycle: 'closed', resolution: null }));
    expect(view.outcome).toEqual({ lifecycle: 'closed' });
  });

  it('renders an ongoing incident BYTE-IDENTICALLY to before this field existed', () => {
    const view = buildManagerBrief(briefInput({ lifecycle: 'ongoing' }));
    expect('outcome' in view).toBe(false);
    expect(Object.keys(view)[0]).toBe('incident');
  });

  it('treats an archived incident as closed out for containment and the stakeholder update', () => {
    const view = buildManagerBrief(briefInput({ lifecycle: 'archived', resolution }));
    expect(view.containment.state).toBe('contained');
    expect(view.stakeholderUpdate).toContain('has been resolved after');
  });

  it('is deterministic: identical input yields byte-identical serialized output (SC-006 held)', () => {
    const a = JSON.stringify(buildManagerBrief(briefInput({ lifecycle: 'closed', resolution })));
    const b = JSON.stringify(buildManagerBrief(briefInput({ lifecycle: 'closed', resolution })));
    expect(a).toBe(b);
  });
});

describe('onCallSchedule (story #212/#213, epic #193 P0-3, FR-009/FR-010)', () => {
  it('absent input → no onCallSchedule key at all, byte-identical to before this feature', () => {
    const view = buildManagerBrief(briefInput());
    expect(view).not.toHaveProperty('onCallSchedule');
  });

  it('present input → a recorded fact, never a claim classification', () => {
    const view = buildManagerBrief(
      briefInput({
        onCallSchedule: {
          current: [{ displayName: 'Dana Ops', role: 'primary' }],
          next: [{ displayName: 'Ravi On', role: 'primary', startsAt: '2026-07-31T16:00:00.000Z' }],
          handoffWarning: { outgoingDisplayName: 'Dana Ops', incomingDisplayName: 'Ravi On', minutesUntil: 15 },
        },
      }),
    );
    expect(view).toHaveProperty('onCallSchedule');
    expect(view.onCallSchedule).toMatchObject({
      confidence: 'established',
      basis: 'recorded-fact',
      value: {
        current: [{ displayName: 'Dana Ops', role: 'primary' }],
        next: [{ displayName: 'Ravi On', role: 'primary', startsAt: '2026-07-31T16:00:00.000Z' }],
        handoffWarning: { outgoingDisplayName: 'Dana Ops', incomingDisplayName: 'Ravi On', minutesUntil: 15 },
      },
    });
  });

  it('present but no handoff warning applies → the field omits handoffWarning, never a fabricated one', () => {
    const view = buildManagerBrief(
      briefInput({
        onCallSchedule: { current: [{ displayName: 'Dana Ops', role: 'primary' }], next: [] },
      }),
    );
    expect(view.onCallSchedule?.value.handoffWarning).toBeUndefined();
  });

  it('null input is treated the same as absent — no key at all', () => {
    const view = buildManagerBrief(briefInput({ onCallSchedule: null }));
    expect(view).not.toHaveProperty('onCallSchedule');
  });
});
