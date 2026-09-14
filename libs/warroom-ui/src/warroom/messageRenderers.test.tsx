// messageRenderers.test.tsx — feature 20260818 (incident-lifecycle-workflows,
// senior review M4/T024): the two new render cases (stage.changed,
// workflow.finding). No prior direct unit test existed for this file
// (exercised indirectly via ChatStream) — these are narrowly scoped to the
// two new cases this feature adds, not a full-file test pass.
import { renderToStaticMarkup } from 'react-dom/server';
import { renderMessage } from './messageRenderers';
import type { IncidentEvent } from '../api/incidents';

const CTX = {
  onFlashWidget: () => undefined,
  appliedExternally: new Map(),
};

function render(e: IncidentEvent): string {
  const el = renderMessage(e, 0, CTX);
  return el ? renderToStaticMarkup(el) : '';
}

describe('renderMessage — stage.changed / workflow.finding (feature 20260818)', () => {
  it('renders a stage advance as a system line', () => {
    const html = render({ type: 'stage.changed', payload: { stage: 'converging' } });
    expect(html).toContain('Advanced to');
    expect(html).toContain('Converging');
  });

  it('reaching landfall points at the Postmortem tab', () => {
    const html = render({ type: 'stage.changed', payload: { stage: 'landfall' } });
    expect(html).toContain('Landfall');
    expect(html).toContain('Postmortem tab');
  });

  it('a missing stage payload renders nothing', () => {
    expect(render({ type: 'stage.changed', payload: {} })).toBe('');
  });

  it('renders a successful workflow.finding', () => {
    const html = render({
      type: 'workflow.finding',
      payload: { stage: 'converging', integrationId: 'datadog', operation: 'query_metrics' },
    });
    expect(html).toContain('Workflow step');
    expect(html).toContain('datadog');
  });

  it('renders an unavailable workflow.finding distinctly', () => {
    const html = render({
      type: 'workflow.finding',
      payload: {
        stage: 'converging',
        integrationId: 'pagerduty',
        operation: 'x',
        unavailable: true,
      },
    });
    expect(html).toContain('skipped — not connected');
  });

  it('renders a failed workflow.finding distinctly', () => {
    const html = render({
      type: 'workflow.finding',
      payload: { stage: 'converging', integrationId: 'datadog', operation: 'x', error: 'timeout' },
    });
    expect(html).toContain('failed');
    expect(html).toContain('timeout');
  });
});

// Feature 056 (epic #191 "P0-2", FR-011b/research.md R13): before this, every
// oncall.* type fell through to `return null` — these pin that the three
// escalation event types are now rendered, not silently dropped.
describe('renderMessage — oncall.escalation.* (feature 056)', () => {
  it('renders an escalation page as a loud system line', () => {
    const html = render({
      type: 'oncall.escalation.paged',
      payload: {
        resolutionSeq: 1,
        level: 2,
        responderIds: ['r2'],
        chainSource: 'org-fallback',
        policyRef: '',
      },
    });
    expect(html).toContain('Escalated to Level 2');
    expect(html).toContain('r2');
  });

  it('a missing level/responderIds renders nothing', () => {
    expect(render({ type: 'oncall.escalation.paged', payload: { resolutionSeq: 1 } })).toBe('');
  });

  it('renders exhaustion loudly, with the ascending levels tried', () => {
    const html = render({
      type: 'oncall.escalation.exhausted',
      payload: { resolutionSeq: 1, levelsTried: [1, 2], chainSource: 'org-fallback' },
    });
    expect(html).toContain('exhausted');
    expect(html).toContain('1, 2');
  });

  it('renders a no-approval refusal with an actionable hint', () => {
    const html = render({
      type: 'oncall.escalation.refused',
      payload: { resolutionSeq: 1, reason: 'no-approval' },
    });
    expect(html).toContain('refused');
    expect(html).toContain('no standing approval');
    expect(html).toContain('on-call settings');
  });

  it('renders a version-mismatch refusal distinctly from a plain no-approval one', () => {
    const html = render({
      type: 'oncall.escalation.refused',
      payload: { resolutionSeq: 1, reason: 'approval-version-mismatch' },
    });
    expect(html).toContain('configuration changed since it was last approved');
  });

  it('renders a revoked-approval refusal distinctly', () => {
    const html = render({
      type: 'oncall.escalation.refused',
      payload: { resolutionSeq: 1, reason: 'approval-revoked' },
    });
    expect(html).toContain('was revoked');
  });
});

// ---------------------------------------------------------------------------
// 20260822-beacon-core-loop-hardening (Story 4, FR-008/009): the room-visible
// "not directed at Beacon" indicator. isDirectedAddress.ts is a DELIBERATE
// duplicate of reaction-policy.ts's own predicate (research.md R4 — apps/web
// cannot import @landfall/contracts) — the cases below mirror
// reaction-policy.spec.ts's own so a future edit to one that isn't mirrored
// in the other fails a test here, not just silently drifts.
// ---------------------------------------------------------------------------
import { isDirectedAddress, isIncidentOpen } from './isDirectedAddress';

function renderWithCtx(e: IncidentEvent, ctxOverrides: Record<string, unknown>): string {
  const el = renderMessage(e, 0, { ...CTX, ...ctxOverrides });
  return el ? renderToStaticMarkup(el) : '';
}

const HUMAN_MSG = (text: string): IncidentEvent => ({
  type: 'chat.message',
  actorType: 'human',
  actorId: 'u-1',
  payload: { text },
});

describe('isDirectedAddress (mirrors reaction-policy.spec.ts)', () => {
  it('matches a leading "Beacon," address', () => {
    expect(isDirectedAddress('Beacon, check the deploy log')).toBe(true);
  });
  it('matches a leading "Beacon:" address', () => {
    expect(isDirectedAddress('Beacon: do Y')).toBe(true);
  });
  it('matches bare "Beacon"', () => {
    expect(isDirectedAddress('Beacon')).toBe(true);
  });
  it('matches an explicit @agent mention anywhere', () => {
    expect(isDirectedAddress('can @agent take a look?')).toBe(true);
  });
  it('does NOT match a mid-sentence "Beacon"', () => {
    expect(isDirectedAddress('I think Beacon already covers this')).toBe(false);
  });
  it('does NOT match a plain bare question', () => {
    expect(isDirectedAddress('is this still failing?')).toBe(false);
  });
  it('does NOT match ordinary undirected chatter', () => {
    expect(isDirectedAddress('you didnt create a widget')).toBe(false);
  });
  it('handles empty/whitespace text', () => {
    expect(isDirectedAddress('')).toBe(false);
    expect(isDirectedAddress('   ')).toBe(false);
  });
});

describe('isIncidentOpen (mirrors reaction-policy.spec.ts, plus archived)', () => {
  it('treats an unset status as open', () => {
    expect(isIncidentOpen(undefined)).toBe(true);
    expect(isIncidentOpen(null)).toBe(true);
  });
  it('treats resolved/closed/archived as not open', () => {
    expect(isIncidentOpen('resolved')).toBe(false);
    expect(isIncidentOpen('closed')).toBe(false);
    expect(isIncidentOpen('archived')).toBe(false);
  });
  it('treats any other status as open', () => {
    expect(isIncidentOpen('triggered')).toBe(true);
    expect(isIncidentOpen('converging')).toBe(true);
  });
});

describe('renderMessage — chat.message "not directed at Beacon" indicator (Story 4, retired 2026-09-13)', () => {
  it('2026-09-13: no indicator on a plain human message — Beacon answers every message now', () => {
    const html = renderWithCtx(HUMAN_MSG('you didnt create a widget'), { incidentOpen: true });
    expect(html).not.toContain('not addressed to Beacon');
    expect(html).toContain('you didnt create a widget');
  });

  it('does NOT show the indicator for a message explicitly addressed to Beacon', () => {
    const html = renderWithCtx(HUMAN_MSG('Beacon, what changed in the last hour?'), {
      incidentOpen: true,
    });
    expect(html).not.toContain('not addressed to Beacon');
  });

  it('does NOT show the indicator when the incident is not open (resolved/closed/archived)', () => {
    const html = renderWithCtx(HUMAN_MSG('you didnt create a widget'), { incidentOpen: false });
    expect(html).not.toContain('not addressed to Beacon');
  });

  it('does NOT show the indicator when incidentOpen is simply omitted (safe default)', () => {
    const html = renderWithCtx(HUMAN_MSG('you didnt create a widget'), {});
    expect(html).not.toContain('not addressed to Beacon');
  });

  it('does NOT show the indicator under an agent/edge-authored chat.message, even if undirected', () => {
    const html = renderWithCtx(
      {
        type: 'chat.message',
        actorType: 'system',
        actorId: 'agent',
        payload: { text: 'a system note' },
      },
      { incidentOpen: true },
    );
    expect(html).not.toContain('not addressed to Beacon');
  });

  it('never adds a new event to the timeline — this is purely a render-time decision (no side effects to assert; the absence of any mutation to CTX/ports is the point)', () => {
    // No ports/append mechanism is even passed into renderMessage — structurally
    // incapable of writing a new event, unlike a durable timeline entry would be.
    expect(() => renderWithCtx(HUMAN_MSG('anything'), { incidentOpen: true })).not.toThrow();
  });
});

// 20260903-223324 (US1): a remediation is a suggestion — one line, no controls.
describe('renderMessage — suggestions (feature 20260903-223324, US1)', () => {
  const proposed = (extra: Record<string, unknown> = {}): IncidentEvent => ({
    seq: 7,
    type: 'remediation.proposed',
    payload: {
      remediationId: 'rem-fast',
      version: 'v1',
      track: 'fast-stabilization',
      kind: 'action',
      description: 'Roll the origin back',
      dryRunPreview: 'origin',
      agentInstanceId: 'diagnosis-agent',
      ...extra,
    },
  });

  it("renders the agent's track proposal as one suggestion line pointing at the Remediation widget", () => {
    const html = render(proposed());
    expect(html).toContain('Beacon');
    expect(html).toContain('suggests (fast fix): Roll the origin back');
    expect(html).toContain('Remediation widget');
    expect(html).not.toMatch(/Approve|Not yet|Run now|dry-run|needs approval/);
  });

  it('names a workflow step and a member as the source', () => {
    expect(
      render(proposed({ origin: 'workflow', agentInstanceId: undefined, track: undefined })),
    ).toContain('A workflow step');
    expect(
      render(proposed({ humanActorId: 'u-1', agentInstanceId: undefined, track: undefined })),
    ).toContain('A member');
  });

  it('a no-action proposal is informational', () => {
    const html = render(
      proposed({ kind: 'none', insufficientEvidence: true, dryRunPreview: '(no action)' }),
    );
    expect(html).toContain('has no evidence-backed fix to suggest yet');
    expect(html).not.toContain('Remediation widget');
  });

  it('suffixes an applied-externally record when the room has one', () => {
    const el = renderMessage(proposed(), 0, {
      ...CTX,
      appliedExternally: new Map([[7, { by: 'Dana Ops', seq: 9 }]]),
    });
    expect(renderToStaticMarkup(el!)).toContain('applied externally by Dana Ops');
  });

  it('an edge companion suggestion is one line too', () => {
    const html = render({
      seq: 3,
      type: 'edge.action.proposed',
      payload: { description: 'Drain the pool', humanActorId: 'u-2', displayName: 'Ravi IC' },
    });
    expect(html).toContain('suggests: Drain the pool');
    expect(html).not.toMatch(/Approve|needs approval|promote/);
  });

  it('the raw agent proposal, the historical approve/execute events and the widget rows render nothing', () => {
    for (const type of [
      'agent.remediation.proposed',
      'remediation.approved',
      'remediation.executed',
      'remediation.failed',
      'agent.widget.requested',
      'agent.widget.executed',
      'edge.widget',
    ]) {
      expect(
        render({
          seq: 1,
          type,
          payload: { remediationId: 'r', widgetId: 'w', description: 'x', title: 't' },
        }),
      ).toBe('');
    }
  });

  it('the applied-externally record says suggestion, not proposal', () => {
    expect(
      render({
        seq: 9,
        type: 'remediation.applied-externally',
        payload: { sourceSeq: 7, displayName: 'Dana Ops' },
      }),
    ).toContain('suggestion #7 was applied externally');
  });
});

// 20260904-090804 (alert dedup and recovery): repeat and recovery lines.
describe('renderMessage — trigger.repeated / trigger.recovered (feature 20260904-090804)', () => {
  const ref = { system: 'datadog', id: 'datadog:alert:42', deliveryId: 'evt-2' };
  it('renders a repeat as one system line naming the provider', () => {
    const html = render({
      seq: 5,
      type: 'trigger.repeated',
      occurredAt: '2026-09-04T09:46:00Z',
      payload: {
        source: 'datadog',
        externalRef: ref,
        occurredAt: '2026-09-04T09:46:00Z',
        message: 'p99 still above 2s',
        kind: 'repeat',
      },
    });
    expect(html).toContain('Datadog notified again');
    expect(html).toContain('p99 still above 2s');
  });
  it('renders no-data distinctly', () => {
    const html = render({
      seq: 6,
      type: 'trigger.repeated',
      payload: {
        source: 'cloudwatch',
        externalRef: ref,
        occurredAt: 'x',
        message: 'insufficient data',
        kind: 'no-data',
      },
    });
    expect(html).toContain('CloudWatch reports no data');
  });
  it('renders a recovery as a success line that says the room stays open', () => {
    const html = render({
      seq: 7,
      type: 'trigger.recovered',
      payload: {
        source: 'datadog',
        externalRef: ref,
        occurredAt: 'x',
        message: 'p99 back under 2s',
      },
    });
    expect(html).toContain('Datadog reports the alert recovered');
    expect(html).toContain('room still open');
    expect(html).toContain('wr-sysline--success');
  });
});

// 2026-09-13 — an admitted claim renders under its author, not under Beacon.
describe('renderMessage — claim.staged is attributed to its author', () => {
  it("a human's claim renders as that human's contribution, never as Beacon's", () => {
    const html = render({
      seq: 9,
      type: 'claim.staged',
      actorType: 'human',
      payload: {
        humanActorId: 'h-carol',
        agentInstanceId: 'a1',
        displayName: 'collab-carol',
        edgeAgentLabel: 'carol-1',
        claimClass: 'observation',
        statement: 'cache hit ratio collapsed',
      },
    } as unknown as IncidentEvent);
    expect(html).toContain('collab-carol');
    expect(html).toContain('cache hit ratio collapsed');
    expect(html).not.toContain('>Beacon<');
  });
  it("the central agent's own claim still renders as Beacon", () => {
    const html = render({
      seq: 10,
      type: 'claim.staged',
      actorType: 'system',
      payload: {
        displayName: 'Diagnosis Agent',
        claimClass: 'causal',
        statement: 'the TTL change caused it',
      },
    } as unknown as IncidentEvent);
    expect(html).toContain('Beacon');
    expect(html).toContain('the TTL change caused it');
  });
});

// 2026-09-13 — the voice room in the feed.
describe('renderMessage — voice rows', () => {
  it('a final segment renders under its speaker with the words', () => {
    const html = render({
      seq: 11,
      type: 'voice.segment',
      occurredAt: '2026-09-13T10:00:00Z',
      payload: {
        speaker: 'bob',
        text: 'the CDN config was not touched',
        startMs: 0,
        endMs: 1200,
        lang: 'en',
      },
    } as unknown as IncidentEvent);
    expect(html).toContain('wr-voiceline');
    expect(html).toContain('<b>bob</b>');
    expect(html).toContain('the CDN config was not touched');
  });
  it('an empty segment renders nothing', () => {
    expect(
      render({
        seq: 12,
        type: 'voice.segment',
        payload: { speaker: 'bob', text: '   ' },
      } as unknown as IncidentEvent),
    ).toBe('');
  });
  it('start and stop are system lines; stop names the kept chunks', () => {
    expect(
      render({
        seq: 13,
        type: 'voice.recording_started',
        payload: { consent: true, startedBy: 'h1' },
      } as unknown as IncidentEvent),
    ).toContain('recording started');
    const stopped = render({
      seq: 14,
      type: 'voice.recording_stopped',
      payload: { stoppedBy: 'h1', chunkCount: 3 },
    } as unknown as IncidentEvent);
    expect(stopped).toContain('recording stopped');
    expect(stopped).toContain('3 audio chunks kept');
  });
});
