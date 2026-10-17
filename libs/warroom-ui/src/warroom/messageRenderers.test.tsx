// messageRenderers.test.tsx — feature 20260818 (incident-lifecycle-workflows,
// senior review M4/T024): the two new render cases (stage.changed,
// workflow.finding). No prior direct unit test existed for this file
// (exercised indirectly via ChatStream) — these are narrowly scoped to the
// two new cases this feature adds, not a full-file test pass.
import { renderToStaticMarkup } from 'react-dom/server';
import { renderMessage, followUpLine, type RenderContext } from './messageRenderers';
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

  it('renders a skipped step with the schedule names', () => {
    const html = render({
      type: 'oncall.escalation.skipped',
      payload: { level: 2, chainId: 'c', reason: 'nobody-on-call', scheduleIds: ['s1'], scheduleNames: ['Platform secondary'] },
    });
    expect(html).toContain('Step 2 skipped: nobody on call on Platform secondary');
  });

  it('renders a skipped step without names, and nothing without a level', () => {
    const html = render({ type: 'oncall.escalation.skipped', payload: { level: 3, scheduleIds: ['s1'] } });
    expect(html).toContain('Step 3 skipped: nobody on call');
    expect(html).not.toContain('on call on');
    expect(render({ type: 'oncall.escalation.skipped', payload: {} })).toBe('');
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

describe('renderMessage — catchup.sent (handoff brief)', () => {
  const responder = (outcome: string, extra: Record<string, unknown> = {}) =>
    render({
      type: 'catchup.sent',
      payload: {
        moment: 'handoff',
        destination: { kind: 'responder', displayName: 'Maya K', responderRef: 'PD123' },
        channel: 'slack',
        outcome,
        ...extra,
      },
    });

  it('renders each responder outcome exactly', () => {
    expect(responder('delivered')).toContain('Handoff brief sent to Maya K via Slack.');
    expect(responder('simulated')).toContain('Handoff brief for Maya K sent in simulation (real messaging is off).');
    expect(responder('unreachable')).toContain('Handoff brief could not be delivered to Maya K: no reachable channel.');
    expect(responder('failed', { reason: 'timeout' })).toContain('Handoff brief to Maya K failed: timeout.');
    expect(responder('skipped-synthetic')).toContain('Practice room: handoff brief not sent outside Landfall.');
  });

  it('words each skip reason', () => {
    expect(responder('skipped', { reason: 'same-person' })).toContain('not sent: the same responder continues.');
    expect(responder('skipped', { reason: 'resolved' })).toContain('the incident is already resolved');
    expect(responder('skipped', { reason: 'auto-send-off' })).toContain('automatic sending is off');
    expect(responder('skipped', { reason: 'responder-not-found' })).toContain(
      'the responder was not on the last schedule read',
    );
  });

  it('never renders the external responder reference', () => {
    expect(responder('delivered')).not.toContain('PD123');
  });

  it('renders a channel outcome as a resolve summary line', () => {
    const html = render({
      type: 'catchup.sent',
      payload: { moment: 'resolve', destination: { kind: 'channel', channelLabel: 'inc' }, channel: 'channel-mirror', outcome: 'delivered' },
    });
    expect(html).toContain('Resolve summary posted to the incident channel');
  });

  const view = {
    title: 'Checkout errors',
    asOf: '2026-10-17T10:30:00.000Z',
    asOfSeq: 9,
    audience: 'room',
    pagesIncluded: true,
    empty: false,
    known: { items: [{ seq: 1, text: 'Pool saturated', kind: 'established' }], more: 0 },
    tried: { items: [], more: 0 },
    pending: { items: [{ seq: 4, text: 'Roll back the deploy', kind: 'suggested' }], more: 0 },
  };

  it('renders the room post as a Resolved card with Still open at resolution', () => {
    const html = render({
      type: 'catchup.sent',
      payload: { moment: 'resolve', destination: { kind: 'room' }, channel: 'room', outcome: 'delivered', view },
    });
    expect(html).toContain('Resolved: catch-up');
    expect(html).toContain('Still open at resolution');
    expect(html).toContain('Pool saturated');
    expect(html).not.toContain('Pending');
  });

  it('labels a re-resolution', () => {
    const html = render({
      type: 'catchup.sent',
      payload: { moment: 'resolve', destination: { kind: 'room' }, channel: 'room', view, reResolution: true },
    });
    expect(html).toContain('Resolved again: catch-up');
  });

  it('a room post without a view renders nothing', () => {
    expect(render({ type: 'catchup.sent', payload: { destination: { kind: 'room' } } })).toBe('');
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
  it('matches "@Beacon", as the room tells people to write it, but not an email or a longer name', () => {
    expect(isDirectedAddress('@Beacon put 5xx by region on the canvas')).toBe(true);
    expect(isDirectedAddress('can you check this @beacon?')).toBe(true);
    expect(isDirectedAddress('mail dana@beacon.example')).toBe(false);
    expect(isDirectedAddress('@Beaconish is not the name')).toBe(false);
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

describe('renderMessage — chat.message "not directed at Beacon" indicator (Story 4, restored 2026-09-21)', () => {
  // 2026-09-21 review: this whole describe block used to assert the
  // indicator NEVER shows (the 2026-09-13 "Beacon answers everything"
  // directive made `isDirectedAddress`/`ctx.incidentOpen` dead reads here,
  // via `void isDirectedAddress; void ctx.incidentOpen;`). That directive was
  // itself reversed 2026-09-21 (`CHAT_REACTION_ALWAYS_REPLY` defaults to
  // `false` again, `libs/config/src/config.schema.ts`), so the cue is live
  // again in the default deployment and `HumanRow`'s `notDirected` prop
  // (dropped in the FR-004 anatomy rewrite, restored here) renders it.
  it('shows the indicator on a plain, undirected human message when the incident is open', () => {
    const html = renderWithCtx(HUMAN_MSG('you didnt create a widget'), { incidentOpen: true });
    expect(html).toContain('not addressed to Beacon');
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

// 20260903-223324 (US1): a remediation is a suggestion, one line. 2026-09-28:
// its only control records that it was applied outside Landfall.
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

  it("renders the agent's track proposal as one suggestion line pointing at the Suggestions section", () => {
    const html = render(proposed());
    expect(html).toContain('Beacon');
    expect(html).toContain('suggests (fast fix): Roll the origin back');
    expect(html).toContain('>Suggestions</button>');
    expect(html).not.toMatch(/Approve|Not yet|Run now|dry-run|needs approval|Execute/);
  });

  // What ChatStream folds from the room: seq 7 (Beacon's fast lane) and seq 3
  // (an agent's suggestion) are current and not yet applied.
  const OPEN = new Map([
    [7, 'open' as const],
    [3, 'open' as const],
  ]);

  it('offers "Record as applied" only with a write path, on an open room', () => {
    const onMarkApplied = jest.fn();
    const withHandler = (extra: Record<string, unknown> = {}) =>
      renderToStaticMarkup(renderMessage(proposed(), 0, { ...CTX, onMarkApplied, suggestionStates: OPEN, ...extra })!);
    expect(withHandler({ incidentOpen: true })).toContain('Record as applied');
    // No handler (a read-only viewer) → no control; a closed room → no control.
    expect(render(proposed())).not.toContain('Record as applied');
    expect(withHandler({ incidentOpen: false })).not.toContain('Record as applied');
    // The form stays closed until asked for; nothing is recorded by rendering.
    expect(withHandler({ incidentOpen: true })).not.toContain('apply-externally-form');
    expect(onMarkApplied).not.toHaveBeenCalled();
  });

  it("an agent's suggestion is recordable from its row too (not only Beacon's)", () => {
    const html = renderToStaticMarkup(
      renderMessage(
        { seq: 3, type: 'edge.action.proposed', payload: { description: 'Drain the pool', humanActorId: 'u-2', displayName: 'Ravi IC' } },
        0,
        { ...CTX, incidentOpen: true, onMarkApplied: () => true, suggestionStates: OPEN },
      )!,
    );
    expect(html).toContain('suggests: Drain the pool');
    expect(html).toContain('Record as applied');
  });

  // 2026-09-28: Beacon keeps one remediationId per lane and a re-proposal only
  // bumps the version, so a record against an older version would read as
  // applying the current one. Only the current version offers the control.
  it('a version of a lane that a re-proposal replaced offers no control and says so', () => {
    const ctx = { ...CTX, incidentOpen: true, onMarkApplied: () => true };
    // seq 7 is no longer in the room's suggestions: seq 20 replaced it.
    const replaced = renderToStaticMarkup(renderMessage(proposed(), 0, { ...ctx, suggestionStates: new Map([[20, 'open' as const]]) })!);
    expect(replaced).toContain('suggests (fast fix): Roll the origin back');
    expect(replaced).not.toContain('Record as applied');
    expect(replaced).toContain('suggestion-replaced');
    expect(replaced).toContain('no longer current');
    // The current version offers it and is not marked replaced.
    const current = renderToStaticMarkup(renderMessage(proposed(), 0, { ...ctx, suggestionStates: OPEN })!);
    expect(current).toContain('Record as applied');
    expect(current).not.toContain('suggestion-replaced');
    // Nothing folded (no suggestion list at all): no control, and no claim it was replaced.
    const unknown = renderToStaticMarkup(renderMessage(proposed(), 0, ctx)!);
    expect(unknown).not.toContain('Record as applied');
    expect(unknown).not.toContain('suggestion-replaced');
  });

  it("an agent's suggestion is never marked replaced", () => {
    const html = renderToStaticMarkup(
      renderMessage(
        { seq: 3, type: 'edge.action.proposed', payload: { description: 'Drain the pool', humanActorId: 'u-2', displayName: 'Ravi IC' } },
        0,
        { ...CTX, incidentOpen: true, onMarkApplied: () => true, suggestionStates: new Map() },
      )!,
    );
    expect(html).not.toContain('suggestion-replaced');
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
    expect(html).not.toContain('Suggestions');
    expect(html).not.toContain('Record as applied');
  });

  it('suffixes who recorded it as applied and what was done, and drops the control', () => {
    const el = renderMessage(proposed(), 0, {
      ...CTX,
      incidentOpen: true,
      onMarkApplied: () => true,
      suggestionStates: new Map([[7, 'applied-externally' as const]]),
      appliedExternally: new Map([[7, { by: 'Dana Ops', action: 'rolled back from the deploy console', seq: 9 }]]),
    });
    const html = renderToStaticMarkup(el!);
    // "Recorded by": the server knows who wrote the record, not who applied it.
    expect(html).toContain('Applied outside Landfall, recorded by <b>Dana Ops</b>: rolled back from the deploy console');
    expect(html).not.toContain('Applied outside Landfall by');
    expect(html).not.toContain('Record as applied');
    expect(html).not.toContain('suggestion-replaced');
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

  it('the applied-externally record names the suggestion by its words, never by a number', () => {
    const html = renderToStaticMarkup(
      renderMessage(
        {
          seq: 9,
          type: 'remediation.applied-externally',
          payload: { sourceSeq: 7, displayName: 'dana@acme.test', action: 'rolled back', note: 'took two minutes' },
        },
        0,
        { ...CTX, suggestionText: new Map([[7, 'Roll the origin back']]) },
      )!,
    );
    // It says who RECORDED it: the person may be writing down someone else's work.
    expect(html).toContain('dana recorded “Roll the origin back” as applied outside Landfall: rolled back (took two minutes)');
    expect(html).not.toContain('dana applied');
    expect(html).not.toContain('#7');
    // An older record (note only) and an unknown suggestion still read plainly.
    expect(
      render({ seq: 9, type: 'remediation.applied-externally', payload: { sourceSeq: 7, displayName: 'Dana Ops', note: 'via the CLI' } }),
    ).toContain('Dana Ops recorded a suggestion as applied outside Landfall: via the CLI');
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
  // 20260921-101054 (FR-031): renderMessage now decides full-row-vs-placeholder
  // itself, off `ctx.admittedClaimSeqs` — these claims are admitted, so they
  // render in full, same as before that change.
  it("a human's claim renders as that human's contribution, never as Beacon's", () => {
    const html = renderWithCtx(
      {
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
      } as unknown as IncidentEvent,
      { admittedClaimSeqs: new Set([9]) },
    );
    expect(html).toContain('collab-carol');
    expect(html).toContain('cache hit ratio collapsed');
    expect(html).not.toContain('>Beacon<');
  });
  it("the central agent's own claim still renders as Beacon", () => {
    const html = renderWithCtx(
      {
        seq: 10,
        type: 'claim.staged',
        actorType: 'system',
        payload: {
          displayName: 'Diagnosis Agent',
          claimClass: 'causal',
          statement: 'the TTL change caused it',
        },
      } as unknown as IncidentEvent,
      { admittedClaimSeqs: new Set([10]) },
    );
    expect(html).toContain('Beacon');
    expect(html).toContain('the TTL change caused it');
  });
  it('an UN-admitted claim renders the muted placeholder instead, naming the agent and offering review (FR-031)', () => {
    const html = render({
      seq: 11,
      type: 'claim.staged',
      actorType: 'system',
      payload: { displayName: 'Diagnosis Agent', claimClass: 'causal', statement: 'hidden for now' },
    } as unknown as IncidentEvent);
    expect(html).toContain('staged-placeholder');
    expect(html).toContain('waiting for admission');
    expect(html).toContain('review');
    expect(html).not.toContain('hidden for now');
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

// ---------------------------------------------------------------------------
// 20260921-101054-war-room-chat-context (T017/T018): one left-aligned row
// anatomy, the confidence ladder instead of percentages, citation chips, the
// fold, markdown bodies.
// ---------------------------------------------------------------------------
import { CitationChips, ExternalAgentRow, Fold, HumanRow } from './messageRenderers';

describe('rows (FR-004): one anatomy, avatar shape + name hue say who is talking', () => {
  it('a human message is a left-aligned row with round initials in the member hue and a markdown body', () => {
    const html = render({
      type: 'chat.message',
      actorId: 'u-1',
      payload: { text: 'we **rolled back** the origin', displayName: 'Dana Ops' },
    });
    expect(html).toContain('wr-msg wr-msg--human');
    expect(html).not.toContain('wr-bubble');
    expect(html).toContain('wr-avatar wr-avatar--round');
    expect(html).toMatch(/wr-avatar--round" style="background:var\(--hue-[1-4]\)/);
    expect(html).toContain('>DO</span>');
    expect(html).toMatch(/wr-row-name" style="color:var\(--hue-[1-4]\)"[^>]*>Dana Ops</);
    expect(html).toContain('<strong>rolled back</strong>');
  });

  it('a human message never uses innerHTML: pasted HTML is shown as text', () => {
    const html = render({
      type: 'chat.message',
      actorId: 'u-1',
      payload: { text: '<img src=x onerror=alert(1)>', displayName: 'Dana' },
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it("Beacon's row is a square mark on --ac with the name in --ac; nobody else gets --ac", () => {
    const html = render({ type: 'agent.message', payload: { text: 'on it' } });
    expect(html).toContain('wr-avatar wr-avatar--square wr-avatar--beacon');
    expect(html).toContain('ds-agentmark--avatar');
    expect(html).toMatch(/wr-row-name" style="color:var\(--ac\)"[^>]*>Beacon</);
    expect(html).toContain('<p>on it</p>');
  });

  it("an external agent is named after its owner with a 'via <host>' qualifier, square ◆ in the owner hue", () => {
    const html = render({
      type: 'edge.finding',
      payload: {
        text: 'the TTL was changed at 09:40',
        resource: 'cache:ttl',
        humanActorId: 'h-1',
        displayName: 'Ravi IC',
        edgeAgentLabel: 'claude-code',
        publishedVia: 'bridge',
      },
    });
    expect(html).toContain('wr-msg wr-msg--edge');
    expect(html).toContain('Ravi IC&#x27;s claude-code');
    expect(html).toContain('via claude-code');
    expect(html).toMatch(
      /wr-avatar wr-avatar--square" style="background:color-mix\(in srgb, var\(--hue-[1-4]\) 14%, transparent\);border-color:var\(--hue-[1-4]\);color:var\(--hue-[1-4]\)"/,
    );
    expect(html).toContain('◆');
    expect(html).not.toContain('h-1');
  });

  it("an external agent without a label is '<owner>'s agent'; without a bridge stamp there is no via", () => {
    const html = render({
      type: 'edge.hypothesis',
      payload: { statement: 'DNS', humanActorId: 'h-2', displayName: 'Mia' },
    });
    expect(html).toContain('Mia&#x27;s agent');
    expect(html).not.toContain('via ');
  });

  it('a host on the payload wins the via qualifier', () => {
    const html = renderToStaticMarkup(
      <ExternalAgentRow owner="Mia" hue="var(--hue-2)" label="cursor" via="Cursor" text="x" />,
    );
    expect(html).toContain('via Cursor');
  });

  it('a guest owner keeps the guest tag', () => {
    const html = render({
      type: 'edge.finding',
      payload: { text: 'n', humanActorId: 'h-3', displayName: 'Guest Gil', kind: 'guest' },
    });
    expect(html).toContain('Guest Gil&#x27;s agent (guest)');
  });

  it('answered-by links survive on the human row', () => {
    const el = renderMessage(
      {
        seq: 4,
        type: 'chat.message',
        actorId: 'u-1',
        payload: { text: 'why?', displayName: 'Dana' },
      },
      0,
      {
        ...CTX,
        answers: new Map([[4, [{ seq: 9, displayName: 'Ravi', edgeAgentLabel: 'claude-code' }]]]),
      },
    );
    const html = renderToStaticMarkup(el!);
    expect(html).toContain('↳ answered by');
    expect(html).toContain('Ravi · claude-code');
  });

  it('HumanRow accepts pre-rendered children', () => {
    const html = renderToStaticMarkup(
      <HumanRow who="Dana" actorId="u-1">
        <i>custom</i>
      </HumanRow>,
    );
    expect(html).toContain('<i>custom</i>');
  });

  // 2026-09-21 review (non-blocking): HumanRow used to fall back to the
  // DISPLAY NAME (`agentColor(actorId ?? who)`) when `actorId` was absent —
  // agentColor's own doc comment is explicit that hue is keyed by
  // `humanActorId`, never a name, and a name fallback means two different
  // people who happen to share a display name get the SAME hue instead of
  // each falling back to the same default (--hue-1) independently of name.
  it('an absent actorId gets the default hue, never one derived from the display name', () => {
    const withoutActorId = renderToStaticMarkup(<HumanRow who="Alice From Sales">hi</HumanRow>);
    const anotherName = renderToStaticMarkup(<HumanRow who="Zed The Other Alice">hi</HumanRow>);
    expect(withoutActorId).toContain('background:var(--hue-1)');
    expect(anotherName).toContain('background:var(--hue-1)');
  });
});

describe('confidence (FR-006, SC-007): a ladder word, never a percentage', () => {
  it('a hypothesis at 0.78 reads "validated" and shows no number', () => {
    const html = render({
      type: 'agent.hypothesis.raised',
      payload: { statement: 'the TTL change caused it', confidence: 0.78, evidence: ['cache:ttl'] },
    });
    expect(html).toContain('wr-chip wr-chip--conf wr-chip--conf-validated');
    expect(html).toContain('>validated</span>');
    expect(html).not.toMatch(/\d+%/);
    expect(html).not.toContain('78');
    expect(html).not.toContain('Root-cause hypothesis');
  });

  it('the four numeric bands map to the four words', () => {
    const at = (c: number): string =>
      render({ type: 'agent.hypothesis.raised', payload: { statement: 's', confidence: c } });
    expect(at(0.1)).toContain('wr-chip--conf-observation');
    expect(at(0.3)).toContain('wr-chip--conf-pattern-match');
    expect(at(0.6)).toContain('wr-chip--conf-supported');
    expect(at(0.9)).toContain('wr-chip--conf-validated');
  });

  it('a finding with a resource is "supported by context"; without one it is an observation', () => {
    const withRes = render({
      type: 'agent.finding',
      payload: { text: 'p99 doubled', resource: 'alb:latency' },
    });
    expect(withRes).toContain('wr-chip--conf-supported');
    expect(withRes).toContain('supported by context');
    const noRes = render({ type: 'agent.finding', payload: { text: 'p99 doubled' } });
    expect(noRes).toContain('wr-chip--conf-observation');
  });

  it("an edge finding's worded confidence maps too; a note gets no chip", () => {
    const high = render({
      type: 'edge.finding',
      payload: { text: 'x', confidence: 'high', humanActorId: 'h', displayName: 'D' },
    });
    expect(high).toContain('wr-chip--conf-validated');
    const note = render({
      type: 'edge.finding',
      payload: {
        text: 'just a note',
        contributionKind: 'note',
        humanActorId: 'h',
        displayName: 'D',
      },
    });
    expect(note).toContain('note');
    expect(note).not.toContain('wr-chip--conf');
  });

  it('a row the room ruled out reads "ruled out" regardless of its number', () => {
    const el = renderMessage(
      {
        seq: 21,
        type: 'agent.hypothesis.raised',
        payload: { statement: 'DNS', confidence: 0.9 },
      },
      0,
      { ...CTX, ruledOutSeqs: new Set([21]) },
    );
    const html = renderToStaticMarkup(el!);
    expect(html).toContain('wr-chip--conf-ruled-out');
    expect(html).toContain('ruled out');
  });

  it("an admitted claim of Beacon's carries its class as the qualifier and a chip", () => {
    const html = renderWithCtx(
      {
        seq: 4,
        type: 'claim.staged',
        payload: { displayName: 'Diagnosis Agent', claimClass: 'causal', statement: 'TTL' },
      },
      { admittedClaimSeqs: new Set([4]) },
    );
    expect(html).toContain('claim · causal');
    expect(html).toContain('wr-chip--conf');
    expect(html).not.toContain('✦ Claim');
  });
});

describe('CitationChips (FR-006/FR-007, T018)', () => {
  const queries: IncidentEvent[] = [
    {
      seq: 3,
      type: 'agent.query',
      payload: { source: 'cloudwatch', operation: 'getMetricData', resource: 'alb:latency' },
    },
  ];

  it('a resource becomes a query chip; hover names the matching query and carries its seq', () => {
    const html = renderToStaticMarkup(
      <CitationChips
        event={{ seq: 5, type: 'agent.finding', payload: { text: 't', resource: 'alb:latency' } }}
        queries={queries}
      />,
    );
    expect(html).toContain('wr-chip wr-chip--cite wr-chip--query');
    expect(html).toContain('title="cloudwatch/getMetricData · alb:latency"');
    expect(html).toContain('data-seq="3"');
    expect(html).toContain('alb:latency');
  });

  it('without the queries the hover is the resource itself and there is no seq', () => {
    const html = renderToStaticMarkup(
      <CitationChips
        event={{ seq: 5, type: 'agent.finding', payload: { text: 't', resource: 'alb:latency' } }}
      />,
    );
    expect(html).toContain('title="alb:latency"');
    expect(html).not.toContain('data-seq');
  });

  it('a codeRef becomes a permalink chip labelled owner/repo:path#L', () => {
    const html = renderToStaticMarkup(
      <CitationChips
        event={{
          seq: 5,
          type: 'agent.finding',
          payload: {
            text: 't',
            codeRef: {
              owner: 'acme',
              repo: 'edge',
              ref: 'abcdef1234567890',
              path: 'src/cache.ts',
              lineStart: 10,
              lineEnd: 14,
              permalink: 'https://github.com/acme/edge/blob/abcdef1234567890/src/cache.ts#L10-L14',
            },
          },
        }}
      />,
    );
    expect(html).toContain('wr-chip--code');
    expect(html).toContain(
      'href="https://github.com/acme/edge/blob/abcdef1234567890/src/cache.ts#L10-L14"',
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('acme/edge:src/cache.ts#L10-14');
  });

  it('evidence resources become evidence chips, deduplicated against the resource', () => {
    const html = renderToStaticMarkup(
      <CitationChips
        event={{
          seq: 5,
          type: 'agent.hypothesis.raised',
          payload: { statement: 's', resource: 'a', evidence: ['a', 'b', 'b'] },
        }}
      />,
    );
    expect(html.match(/wr-chip--query/g)).toHaveLength(1);
    expect(html.match(/wr-chip--evidence/g)).toHaveLength(1);
    expect(html).toContain('>b</button>');
  });

  it('memory refs become memory chips, linked when they carry an href', () => {
    const html = renderToStaticMarkup(
      <CitationChips
        event={{ seq: 5, type: 'agent.finding', payload: { text: 't' } }}
        memoryRefs={[
          { id: 'm1', title: 'Cache TTL incident (Aug)', href: '/o/acme/memory/m1' },
          { title: 'unlinked' },
        ]}
      />,
    );
    expect(html).toContain(
      '<a class="wr-chip wr-chip--cite wr-chip--memory" href="/o/acme/memory/m1"',
    );
    expect(html).toContain('Cache TTL incident (Aug)');
    expect(html).toContain('<span class="wr-chip wr-chip--cite wr-chip--memory"');
  });

  it('renders nothing when there is nothing to cite', () => {
    expect(
      renderToStaticMarkup(
        <>
          <CitationChips event={{ type: 'agent.finding', payload: { text: 't' } }} />
        </>,
      ),
    ).toBe('');
  });

  it('renderMessage threads queries, memory refs and the focus callback through', () => {
    const el = renderMessage(
      { seq: 5, type: 'agent.finding', payload: { text: 't', resource: 'alb:latency' } },
      0,
      {
        ...CTX,
        queries,
        memoryRefs: new Map([[5, [{ title: 'past' }]]]),
        onFocusQuery: () => undefined,
      },
    );
    const html = renderToStaticMarkup(el!);
    expect(html).toContain('data-seq="3"');
    expect(html).toContain('wr-chip--memory');
  });

  it('a finding with a trace gets a collapsed "how I got here" holding the queries', () => {
    const el = renderMessage(
      { seq: 5, type: 'agent.finding', payload: { text: 't', resource: 'alb:latency' } },
      0,
      {
        ...CTX,
        traceFor: () => ({
          kind: 'query-group',
          events: queries,
          total: 1,
          denied: 0,
          firstSeq: 3,
          by: ['Beacon'],
        }),
      },
    );
    const html = renderToStaticMarkup(el!);
    expect(html).toContain('wr-howigothere');
    expect(html).toContain('how I got here · 1 query');
    expect(html).toContain('getMetricData');
  });
});

describe('Fold and markdown (FR-008)', () => {
  const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n\n');

  it('a short message is not folded', () => {
    const html = renderToStaticMarkup(<Fold text={'one\n\ntwo'} />);
    expect(html).not.toContain('wr-fold');
    expect(html).toContain('<p>one</p><p>two</p>');
  });

  it('past about twelve lines the rest sits behind "show more"', () => {
    const html = renderToStaticMarkup(<Fold text={long} />);
    expect(html).toContain('class="wr-fold"');
    expect(html).toContain('<details class="wr-fold-more"><summary>');
    expect(html).toContain('show more');
    expect(html).toContain('<p>line 1</p>');
    expect(html).toContain('<p>line 20</p>');
    // the preview stops before the details, the rest is inside it
    expect(html.indexOf('<p>line 20</p>')).toBeGreaterThan(html.indexOf('<details'));
  });

  it('never cuts inside a fenced block', () => {
    const code =
      '```ts\n' + Array.from({ length: 30 }, (_, i) => `const a${i} = ${i};`).join('\n') + '\n```';
    const html = renderToStaticMarkup(<Fold text={code} />);
    expect(html).not.toContain('<details');
    expect(html).toContain('<pre><code data-lang="ts">');
  });

  it('a long agent finding folds its body but keeps the headline visible', () => {
    const html = render({
      type: 'agent.finding',
      payload: { text: `The headline sentence.\n\n${long}`, resource: 'r' },
    });
    expect(html).toContain('wr-headline');
    expect(html).toContain('<p>The headline sentence.</p>');
    expect(html).toContain('show more');
  });

  it('fenced code in a message renders as a code block', () => {
    const html = render({
      type: 'agent.message',
      payload: { text: 'run this:\n\n```sh\nkubectl rollout undo deploy/edge\n```' },
    });
    expect(html).toContain(
      '<pre><code data-lang="sh">kubectl rollout undo deploy/edge</code></pre>',
    );
  });
});

// 20260921-101054 (FR-028..FR-030, T053): the three new card kinds, each
// wrapped in Beacon's AgentRow (FR-032's shared anatomy).
describe('renderMessage — memory.proposed / related.suggested / changes.observed (feature 20260921-101054)', () => {
  // 20261002-second-brain-learning-cycle: read-only. Nothing decides a
  // proposal any more; the card is the record of a past room.
  it('renders a memory.proposed card under Beacon, read-only', () => {
    const html = render({
      seq: 20,
      type: 'memory.proposed',
      payload: {
        origin: 'resolution',
        facts: [{ key: 'f1', title: 'TTL must stay low', summary: 'Because X.' }],
      },
    });
    expect(html).toContain('Beacon');
    expect(html).toContain('Proposed for the second brain');
    expect(html).toContain('Proposals were replaced by self-learning');
    expect(html).toContain('TTL must stay low');
    expect(html).toContain('left undecided');
    expect(html).not.toContain('Accept');
    expect(html).not.toContain('<button');
  });

  it('renders a memory.learned card under Beacon, naming the second brain, with no control', () => {
    const html = renderWithCtx(
      {
        seq: 30,
        type: 'memory.learned',
        payload: {
          closeSeq: 29,
          reviewId: 'rev-1',
          generatedBy: 'fallback',
          lessons: [{ entryId: 'e1', title: 'TTL must stay low', lens: 'stability', outcome: 'corroborated' }],
          architecture: { elements: 0, relationships: 1 },
          improvements: 0,
        },
      },
      { orgSlug: 'acme', incidentId: 'inc-1' },
    );
    expect(html).toContain('second brain');
    expect(html).toContain('The second brain learned from this incident');
    expect(html).toContain('TTL must stay low');
    expect(html).toContain('>corroborated<');
    expect(html).toContain('It assumed 1 dependency in the architecture.');
    expect(html).toContain('No model drew conclusions here; these are the findings as they were admitted.');
    expect(html).toContain('postmortem=1&amp;slug=acme&amp;incident=inc-1');
    expect(html).not.toContain('<button');
  });

  it('renders a related.suggested card under Beacon with the "something to test" framing', () => {
    const html = render({
      seq: 22,
      type: 'related.suggested',
      payload: {
        candidates: [{ incidentId: 'inc-1', displayId: '900', title: 'earlier outage', score: 0.5, entryIds: [] }],
      },
    });
    expect(html).toContain('Beacon');
    expect(html).toContain('We have seen this before');
    expect(html).toContain('900');
    expect(html).toContain('earlier outage');
  });

  it('renders a changes.observed card under Beacon with the merges headline', () => {
    const html = render({
      seq: 23,
      type: 'changes.observed',
      payload: {
        repo: { owner: 'acme', repo: 'checkout' },
        window: { since: '2026-01-01T00:00:00Z', until: '2026-01-01T01:00:00Z' },
        commits: [],
        pulls: [{ number: 7, title: 'fix', url: 'https://github.com/acme/checkout/pull/7' }],
        mappingStatus: 'attached',
      },
    });
    expect(html).toContain('Beacon');
    expect(html).toContain('1 merge to');
    expect(html).toContain('acme/checkout');
  });

  it('changes.observed with no repo renders nothing', () => {
    expect(
      render({ seq: 24, type: 'changes.observed', payload: { commits: [], pulls: [], mappingStatus: 'attached' } }),
    ).toBe('');
  });

  it('decisions/judgments/confirmations fold in via ctx, keyed by the proposing row\'s own seq', () => {
    const html = renderWithCtx(
      {
        seq: 25,
        type: 'memory.proposed',
        payload: { origin: 'resolution', facts: [{ key: 'f1', title: 't', summary: 's' }] },
      },
      {
        memoryDecisions: new Map([[25, new Map([['f1', { decision: 'accepted', displayName: 'Dana' }]])]]),
      },
    );
    expect(html).toContain('kept by Dana');
    expect(html).not.toContain('Accept');
    expect(html).not.toContain('left undecided');
  });
});

// 2026-09-28 (room copy and declare): the room's system lines say things in
// plain words: a pin names the widget, a declaration says who and what, a
// severity change says who and to what.
describe('renderMessage — declare, severity and pin lines', () => {
  it('a pin names the widget by its title, never a timeline number', () => {
    const html = renderWithCtx(
      { seq: 30, type: 'widget.pinned', payload: { sourceSeq: 12, displayName: 'dana@acme.test' } },
      { widgetTitles: new Map([[12, 'p99 latency, checkout']]) },
    );
    expect(html).toContain('dana pinned <b>p99 latency, checkout</b> to the shared canvas');
    expect(html).not.toContain('#12');
  });

  it('a pin whose widget is not loaded says "a widget", still without a number', () => {
    const html = render({ seq: 31, type: 'widget.unpinned', payload: { sourceSeq: 12, displayName: 'Dana' } });
    expect(html).toContain('Dana unpinned a widget from the shared canvas');
    expect(html).not.toContain('#12');
  });

  it('a declaration says who declared it, what it is called, how bad and what they said', () => {
    const html = render({
      seq: 0,
      type: 'incident.opened',
      payload: { title: 'Checkout errors', severity: 'sev2', description: '5xx on /pay since 14:02', displayName: 'Dana Levi', number: 4 },
    });
    expect(html).toContain('Dana Levi declared this incident');
    expect(html).toContain('<b>Checkout errors</b>');
    expect(html).toContain('SEV2');
    expect(html).toContain('5xx on /pay since 14:02');
    expect(html).not.toContain('number');
  });

  it('a bare legacy declaration is not a row', () => {
    expect(render({ seq: 0, type: 'incident.opened', payload: {} })).toBe('');
    expect(render({ seq: 0, type: 'incident.opened', payload: { number: 3 } })).toBe('');
  });

  it('a declaration with only a title (no name on the profile) still reads', () => {
    const html = render({ seq: 0, type: 'incident.opened', payload: { title: 'Collab run' } });
    expect(html).toContain('Incident declared');
    expect(html).toContain('Collab run');
  });

  // PR review: only the seq-0 row, which the server writes when it creates
  // the incident, is the declaration. A later `incident.opened` (the raw API,
  // an old script) never reads as "declared this incident", whatever name or
  // severity it carries.
  it('an incident.opened after seq 0 is not a declaration line, even with a name in it', () => {
    expect(
      render({ seq: 7, type: 'incident.opened', payload: { title: 'Checkout errors', severity: 'sev1', displayName: 'Dana' } }),
    ).toBe('');
    expect(render({ seq: 1, type: 'incident.opened', payload: { title: 'Collab run' } })).toBe('');
  });

  it('a row with no seq (not yet confirmed) is not a declaration either', () => {
    expect(render({ type: 'incident.opened', payload: { title: 'Checkout errors', displayName: 'Dana' } })).toBe('');
  });

  it('a severity change says who set it, to what, and what it was', () => {
    const html = render({ seq: 5, type: 'severity.changed', payload: { severity: 'sev1', previous: 'sev3', displayName: 'Dana' } });
    expect(html).toContain('Dana set the severity to <b>SEV1</b> (was SEV3)');
    expect(html).toContain('wr-sysline--danger');
  });

  it('accepting a proposal (no previous) reads without a "was"', () => {
    const html = render({ seq: 5, type: 'severity.changed', payload: { severity: 'sev3', previous: null, displayName: 'Dana' } });
    expect(html).toContain('Dana set the severity to <b>SEV3</b>');
    expect(html).not.toContain('was');
  });

  it('a severity change with no value is not a row', () => {
    expect(render({ seq: 5, type: 'severity.changed', payload: {} })).toBe('');
  });
});

describe('renderMessage: follow-up lines (jira-follow-ups)', () => {
  const withRoom = (e: IncidentEvent, extra: Partial<RenderContext> = {}): string => {
    const el = renderMessage(e, 0, { ...CTX, orgSlug: 'acme', incidentId: 'inc-1', ...extra });
    return el ? renderToStaticMarkup(el) : '';
  };

  it('a created follow-up names who added it, its owner, and links to the postmortem', () => {
    const html = withRoom({
      seq: 9,
      type: 'followup.created',
      payload: { followUpId: 'f1', description: 'Add a pool alert', ownerName: 'Sam', displayName: 'Dana', source: { kind: 'manual' } },
    });
    expect(html).toContain('Dana added a follow-up: Add a pool alert (owner: Sam)');
    expect(html).toContain('Manage follow-ups');
    expect(html).toContain('href=');
    expect(html).not.toContain('f1');
  });

  it('without a room link context there is no link', () => {
    expect(render({ seq: 9, type: 'followup.created', payload: { followUpId: 'f1', description: 'x', displayName: 'Dana' } })).not.toContain('Manage follow-ups');
  });

  it('an update names the follow-up it is about and what changed', () => {
    const html = withRoom(
      { seq: 10, type: 'followup.updated', payload: { followUpId: 'f1', status: 'in-progress', displayName: 'Dana' } },
      { followUpTexts: new Map([['f1', 'Add a pool alert']]) },
    );
    expect(html).toContain('Dana updated a follow-up &quot;Add a pool alert&quot;: marked it in progress');
  });

  it('linked, external status, done and unavailable read as plain lines', () => {
    expect(withRoom({ seq: 1, type: 'followup.linked', payload: { followUpId: 'f1', issueKey: 'OPS-12', issueUrl: 'https://x/browse/OPS-12' } })).toContain('Created in Jira: OPS-12');
    expect(render({ seq: 2, type: 'followup.external_status', payload: { issueKey: 'OPS-12', statusName: 'In Progress', statusCategory: 'indeterminate' } })).toContain('OPS-12 is now In Progress in Jira');
    expect(render({ seq: 3, type: 'followup.external_status', payload: { issueKey: 'OPS-12', statusName: 'Done', statusCategory: 'done' } })).toContain('Closed in Jira (OPS-12)');
    const bad = render({ seq: 4, type: 'followup.external_unavailable', payload: { issueKey: 'OPS-12', reason: 'not-found' } });
    expect(bad).toContain('Ticket OPS-12 is unavailable in Jira: Jira no longer has it');
    expect(bad).toContain('wr-sysline--warning');
    expect(render({ seq: 5, type: 'followup.candidate.dismissed', payload: { candidateKey: 'suggestion:4', displayName: 'Dana' } })).toContain('Dana dismissed a suggested follow-up');
  });

  it('a payload that cannot support a line is not a row, and markup in text stays text', () => {
    expect(followUpLine('followup.linked', {})).toBeNull();
    expect(render({ seq: 6, type: 'followup.created', payload: {} })).toBe('');
    const html = render({ seq: 7, type: 'followup.created', payload: { followUpId: 'f', description: '<img src=x onerror=alert(1)>', displayName: 'Dana' } });
    expect(html).not.toContain('<img');
  });
});

describe('renderMessage — oncall.routing.decided (routing and auto-paging)', () => {
  const r = (payload: Record<string, unknown>): string => render({ type: 'oncall.routing.decided', payload });

  it('paged names the rule, policy and urgency', () => {
    const html = r({ outcome: 'paged', ruleName: 'Checkout critical', policyName: 'Platform', urgency: 'high' });
    expect(html).toContain('wr-sysline--warning');
    expect(html).toContain("Paged automatically by rule &#x27;Checkout critical&#x27; (Platform, high urgency)");
  });
  it('paged without a policy name shows no raw id', () => {
    const html = r({ outcome: 'paged', ruleName: 'A', policyRef: 'pol-123', urgency: 'low' });
    expect(html).not.toContain('pol-123');
    expect(html).toContain('low urgency');
  });
  it('held says until when', () => {
    expect(r({ outcome: 'held', ruleName: 'Night', releaseAt: '2026-10-19T08:00:00Z' })).toContain('Held until');
  });
  it('each remaining outcome has its own sentence', () => {
    expect(r({ outcome: 'low-urgency', ruleName: 'Noise' })).toContain('no one paged');
    expect(r({ outcome: 'not-approved' })).toContain('auto-paging is not approved');
    expect(r({ outcome: 'rate-limited' })).toContain('Rate limit reached');
    expect(r({ outcome: 'no-match' })).toContain('No routing rule matched');
    expect(r({ outcome: 'excluded', reason: 'practice room' })).toContain('Not routed: practice room');
    expect(r({ outcome: 'failed', reason: 'could not read the rules' })).toContain('Not routed: could not read the rules');
  });
  it('an unknown outcome renders nothing', () => {
    expect(r({ outcome: 'weird' })).toBe('');
  });
});
