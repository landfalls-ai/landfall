// remediation-widget.spec.ts — where a Beacon remediation suggestion comes from.
//
// 2026-09-29: a lane carries a fix only when Beacon suggested one through the
// engine's propose_remediation tool, resting on an evidence-backed hypothesis
// it raised before it. It used to be a keyword match over any finding's text:
// "5xx", "error" or "deploy" anywhere produced "Roll the origin back to the
// last known-good release to stop the bleed now." (and "latency"/"cpu" a
// fixed scale-out), which every chat turn then re-posted.
//
// #1103 is kept as a case below: a failed tool call, whatever its error text
// says, is never the basis for an actionable proposal. And "evidence" means a
// resource Beacon actually read before it raised the hypothesis (its own
// `agent.query` row, neither failed nor denied), not whatever the model wrote
// into the hypothesis's evidence list.
import { listableProposal } from './beacon-suggestions';
import {
  beaconReads,
  beaconSuggestions,
  deriveTrackInputs,
  evidenceBackedHypothesis,
  fastRemediationId,
  mitigationRemediationId,
  planRemediationRefresh,
  W_REMEDIATION_ID,
  type TimelineLike,
} from './remediation-widget';

const INCIDENT_ID = '019fe79f-5110-7791-8a87-30777719d31f';
const BEACON = { actorType: 'system', actorId: 'diagnosis-agent' } as const;

/** A read Beacon made (the `agent.query` row both runs append). */
const read = (seq: number, resource = 'cloudfront/5xxErrorRate', extra: Record<string, unknown> = {}): TimelineLike => ({
  seq,
  ...BEACON,
  type: 'agent.query',
  payload: { source: 'cloudwatch', operation: 'getMetricStatistics', resource, ...extra },
});
const finding = (seq: number, text: string, extra: Record<string, unknown> = {}): TimelineLike => ({
  seq,
  ...BEACON,
  type: 'agent.finding',
  payload: { text, resource: 'cloudfront/5xxErrorRate', ...extra },
});
const hypothesis = (seq: number, statement: string, extra: Record<string, unknown> = {}): TimelineLike => ({
  seq,
  ...BEACON,
  type: 'agent.hypothesis.raised',
  payload: { statement, confidence: 0.8, evidence: ['cloudfront/5xxErrorRate', 'deploy/changes'], ...extra },
});
const suggestion = (seq: number, description: string, extra: Record<string, unknown> = {}): TimelineLike => ({
  seq,
  ...BEACON,
  type: 'agent.remediation.proposed',
  payload: { description, dryRunPreview: 'Touches the web-edge service.', status: 'proposed', ...extra },
});
const temporary = { temporary: true, blastRadius: 'Checkout traffic for about a minute.', undo: 'Deploy v2.3.1 again.' };

const ROOT_CAUSE = 'Release v2.3.1 of web-edge exhausted the origin connection pool.';
const DURABLE = 'Raise the origin pool limit in the web-edge config and add a load test for it.';
const QUICK = 'Go back to web-edge v2.3.0.';

describe('Beacon suggestions come only from its own evidence-backed diagnosis output', () => {
  it('a finding full of the old keywords, with no suggestion from Beacon, produces no fix in either lane', () => {
    const events = [
      finding(3, 'Deploy at 14:02 correlates with a 5xx error spike, likely a regression.'),
      finding(4, 'origin/p99 latency saturating CPU on the edge fleet, throttling requests.'),
      hypothesis(5, ROOT_CAUSE),
    ];

    const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('none');
    expect(fast.actionType).toBe('none');
    expect(fast.description).not.toMatch(/roll|scale/i);
    expect(fast.provenance).toEqual([]);
    expect(fast.insufficientEvidence).toBe(true);
    // A root cause with no fix suggested is still the honest "undetermined"
    // lane (libs/dual-track: no half-fabricated durable fix).
    expect(mitigation.kind).toBe('none');
    expect(mitigation.stableFix).toBe('');
  });

  it('#1103: a failed query whose error text reads alarming is not a basis for anything', () => {
    const events = [
      finding(19, 'Failed to query CloudFront error logs due to a deserialization error and non-existent log group.', { toolError: true }),
    ];

    const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('none');
    expect(mitigation.kind).toBe('none');
  });

  it('a durable fix Beacon suggested after an evidence-backed hypothesis fills the durable lane, in its own words', () => {
    const events = [read(2), finding(3, 'Pool errors began at 14:02.'), hypothesis(5, ROOT_CAUSE, { confidence: 0.7 }), suggestion(6, DURABLE)];

    const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(mitigation).toMatchObject({
      remediationId: mitigationRemediationId(INCIDENT_ID),
      track: 'production-mitigation',
      kind: 'action',
      description: DURABLE,
      stableFix: DURABLE,
      dryRunPreview: 'Touches the web-edge service.',
      rootCause: ROOT_CAUSE,
      rootCauseConfidence: 0.7,
      rootCauseUndetermined: false,
      insufficientEvidence: false,
    });
    expect(mitigation.provenance).toEqual([{ sourceType: 'hypothesis', sourceSeq: 5, quote: ROOT_CAUSE }]);
    // No canned sentence wrapped around it any more.
    expect(mitigation.stableFix).not.toMatch(/pipeline guard|regression test so it cannot recur/);
    // Beacon suggested no temporary action, so there is no fast fix.
    expect(fast.kind).toBe('none');
  });

  it('a temporary action Beacon suggested with its blast radius and undo fills the fast lane, pointing at the durable one', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, QUICK, temporary), suggestion(7, DURABLE)];

    const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast).toMatchObject({
      remediationId: fastRemediationId(INCIDENT_ID),
      track: 'fast-stabilization',
      kind: 'action',
      description: QUICK,
      blastRadius: temporary.blastRadius,
      undo: temporary.undo,
      temporary: true,
      followUpMitigationId: mitigationRemediationId(INCIDENT_ID),
    });
    expect(fast.provenance).toEqual([{ sourceType: 'hypothesis', sourceSeq: 5, quote: ROOT_CAUSE }]);
    expect(mitigation.description).toBe(DURABLE);
  });

  it('a temporary action without its undo is neither a fast fix nor a durable one', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, QUICK, { temporary: true, blastRadius: 'Checkout traffic.' })];

    const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('none');
    expect(mitigation.kind).toBe('none');
  });

  it('a suggestion made before any hypothesis rests on nothing and is left out', () => {
    const events = [read(2), finding(3, '5xx after deploy.'), suggestion(4, DURABLE), hypothesis(5, ROOT_CAUSE)];

    expect(beaconSuggestions(events)).toEqual([]);
    expect(deriveTrackInputs(events, INCIDENT_ID).mitigation.kind).toBe('none');
  });

  it.each([
    ['cites no evidence', { evidence: [] }],
    ['cites only blank evidence', { evidence: ['  '] }],
    ['cited only refused reads (unsupported)', { evidence: [], evidenceDenied: ['cloudwatch/alarms'], unsupported: true }],
    ['cites a read that failed in its run (toolError)', { toolError: true }],
  ])('a suggestion resting on a hypothesis that %s is left out', (_label, extra) => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE, extra), suggestion(6, DURABLE)];

    expect(evidenceBackedHypothesis(events[1], beaconReads(events))).toBeNull();
    expect(deriveTrackInputs(events, INCIDENT_ID).mitigation.kind).toBe('none');
  });

  it('a hypothesis citing a resource Beacon never read grounds no suggestion', () => {
    const neverRead = [read(2, 'origin/p99'), hypothesis(5, ROOT_CAUSE, { evidence: ['deploy/changes'] }), suggestion(6, DURABLE)];
    const noReadsAtAll = [hypothesis(5, ROOT_CAUSE, { evidence: ['deploy/changes'] }), suggestion(6, DURABLE)];

    for (const events of [neverRead, noReadsAtAll]) {
      const hyp = events.find((e) => e.type === 'agent.hypothesis.raised')!;
      expect(evidenceBackedHypothesis(hyp, beaconReads(events))).toBeNull();
      expect(beaconSuggestions(events)).toEqual([]);
      const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);
      expect(fast.kind).toBe('none');
      expect(mitigation.kind).toBe('none');
    }
  });

  it.each([
    ['failed', { failed: true, error: 'log group does not exist' }],
    ['was refused', { denied: true }],
  ])('a read that %s is not evidence', (_label, extra) => {
    const events = [read(2, 'deploy/changes', extra), hypothesis(5, ROOT_CAUSE, { evidence: ['deploy/changes'] }), suggestion(6, DURABLE)];

    expect(beaconSuggestions(events)).toEqual([]);
  });

  it('one cited read whose latest attempt failed, even in an earlier run, sinks the hypothesis though another cited read succeeded', () => {
    // A chat turn cites what the full run could not read: that turn's own
    // toolError tracking never saw the failure, the timeline did.
    const events = [read(2), read(3, 'deploy/changes', { failed: true, error: 'log group does not exist' }), hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE)];

    expect(beaconSuggestions(events)).toEqual([]);
  });

  it('a read that failed and was then read successfully is evidence (the most recent read counts)', () => {
    const events = [read(2, 'cloudfront/5xxErrorRate', { failed: true, error: 'throttled' }), read(3), hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE)];

    expect(beaconReads(events).get('cloudfront/5xxErrorRate')).toBe('read');
    expect(beaconSuggestions(events).map((s) => s.description)).toEqual([DURABLE]);
  });

  it('a read that lands after the hypothesis does not back it', () => {
    const events = [hypothesis(5, ROOT_CAUSE), read(6), suggestion(7, DURABLE)];

    expect(beaconSuggestions(events)).toEqual([]);
  });

  it('an org-memory lookup or a discovery listing is not evidence about the incident', () => {
    const events = [
      read(2, ROOT_CAUSE, { source: 'org-memory', operation: 'query_org_memory' }),
      read(3, '(discovery)', { operation: 'listMetrics' }),
      hypothesis(5, ROOT_CAUSE, { evidence: [ROOT_CAUSE, '(discovery)'] }),
      suggestion(6, DURABLE),
    ];

    expect(beaconReads(events).size).toBe(0);
    expect(beaconSuggestions(events)).toEqual([]);
  });

  it('a read someone posted under Beacon\'s event type is not Beacon reading anything', () => {
    const events: TimelineLike[] = [{ ...read(2), actorType: 'human', actorId: 'user-lee' }, hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE)];

    expect(beaconSuggestions(events)).toEqual([]);
  });

  it('an older, better-supported hypothesis never stands in for the one Beacon was working from', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), hypothesis(8, 'The CDN is at fault.', { evidence: [] }), suggestion(9, 'Purge the CDN cache.')];

    expect(beaconSuggestions(events)).toEqual([]);
  });

  it('the latest evidence-backed suggestion wins, and an ungrounded later one does not replace it', () => {
    const events = [
      read(2),
      hypothesis(5, ROOT_CAUSE),
      suggestion(6, 'Restart the origin tasks.'),
      suggestion(7, DURABLE),
      hypothesis(8, 'A guess with nothing behind it.', { evidence: [] }),
      suggestion(9, 'Something unsupported.'),
    ];

    const { mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(mitigation.description).toBe(DURABLE);
    expect(mitigation.rootCause).toBe(ROOT_CAUSE);
  });

  it('a newer hypothesis alone does not re-pair an earlier fix with it: the fix keeps the root cause it addressed', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE), hypothesis(10, 'The pool limit was lowered by a config push.')];

    const { mitigation } = deriveTrackInputs(events, INCIDENT_ID);

    expect(mitigation.rootCause).toBe(ROOT_CAUSE);
    expect(mitigation.provenance[0]?.sourceSeq).toBe(5);
  });

  it('a hypothesis or suggestion a person posted under an agent.* type is not Beacon suggesting anything', () => {
    const human = { actorType: 'human', actorId: 'user-dana' } as const;
    const otherAgent = { actorType: 'agent', actorId: 'agent-ravi' } as const;
    const events: TimelineLike[] = [
      read(2),
      { ...hypothesis(5, ROOT_CAUSE), ...human },
      { ...suggestion(6, 'Drop the production database.'), ...human },
      { ...hypothesis(7, ROOT_CAUSE), ...otherAgent },
      { ...suggestion(8, 'Turn everything off.'), ...otherAgent },
    ];

    expect(beaconSuggestions(events)).toEqual([]);
    const { fast, mitigation } = deriveTrackInputs(events, INCIDENT_ID);
    expect(fast.kind).toBe('none');
    expect(mitigation.kind).toBe('none');
  });

  it('a person-posted hypothesis in between does not become the ground for Beacon\'s later suggestion', () => {
    const events: TimelineLike[] = [
      read(2),
      hypothesis(5, ROOT_CAUSE),
      { ...hypothesis(6, 'Maya thinks it is DNS.'), actorType: 'human', actorId: 'user-maya' },
      suggestion(7, DURABLE),
    ];

    expect(deriveTrackInputs(events, INCIDENT_ID).mitigation.rootCause).toBe(ROOT_CAUSE);
  });
});

describe('planRemediationRefresh', () => {
  /** The events a plan appends, as they would land (system actor, next seqs). */
  const landed = (events: TimelineLike[], plan: ReturnType<typeof planRemediationRefresh>): TimelineLike[] => {
    let seq = Math.max(...events.map((e) => e.seq ?? 0));
    const rows = [...plan.proposals, ...(plan.widgetRequested ? [plan.widgetRequested] : []), ...(plan.widgetExecuted ? [plan.widgetExecuted] : [])];
    return [...events, ...rows.map((r) => ({ seq: ++seq, ...BEACON, type: r.type, payload: r.payload }))];
  };

  it('at the start of a run, both lanes say there is nothing to suggest yet and the widget is created', () => {
    const plan = planRemediationRefresh([], INCIDENT_ID);

    expect(plan.proposals.map((p) => [p.payload.track, p.payload.kind])).toEqual([
      ['fast-stabilization', 'none'],
      ['production-mitigation', 'none'],
    ]);
    expect(plan.widgetRequested?.payload.widgetId).toBe(W_REMEDIATION_ID);
    expect(plan.widgetExecuted?.payload.widgetId).toBe(W_REMEDIATION_ID);
  });

  it('suggestionsOnly: nothing new suggested plans nothing at all, not even a widget refresh', () => {
    const events = [finding(3, '5xx error spike right after the deploy.'), hypothesis(5, ROOT_CAUSE)];

    expect(planRemediationRefresh(events, INCIDENT_ID, 'diagnosis-agent', { suggestionsOnly: true })).toEqual({
      proposals: [],
      widgetRequested: null,
      widgetExecuted: null,
    });
  });

  it('suggestionsOnly: a new evidence-backed suggestion plans only that lane, and the widget shows it', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE)];

    const plan = planRemediationRefresh(events, INCIDENT_ID, 'diagnosis-agent', { suggestionsOnly: true });

    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0].type).toBe('remediation.proposed');
    expect(plan.proposals[0].payload).toMatchObject({ track: 'production-mitigation', kind: 'action', description: DURABLE });
    const lines = ((plan.widgetExecuted?.payload.data as { lines: Array<{ message: string }> }).lines ?? []).map((l) => l.message).join('\n');
    expect(lines).toContain(`Stable fix: ${DURABLE}`);
    expect(lines).not.toMatch(/Roll the origin back/);
    expect(plan.widgetExecuted?.payload.sourceSeqs).toEqual([5]);
  });

  it('is idempotent: once a suggestion is on the timeline, the same timeline plans nothing new', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE)];
    const after = landed(events, planRemediationRefresh(events, INCIDENT_ID, 'diagnosis-agent', { suggestionsOnly: true }));

    expect(planRemediationRefresh(after, INCIDENT_ID, 'diagnosis-agent', { suggestionsOnly: true }).widgetExecuted).toBeNull();
    expect(planRemediationRefresh(after, INCIDENT_ID).proposals.filter((p) => p.payload.track === 'production-mitigation')).toEqual([]);
  });

  it('a later, different suggestion supersedes the lane with a new version', () => {
    const events = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, 'Restart the origin tasks.')];
    const after = landed(events, planRemediationRefresh(events, INCIDENT_ID));
    const next = [...after, suggestion(20, DURABLE)];

    const plan = planRemediationRefresh(next, INCIDENT_ID, 'diagnosis-agent', { suggestionsOnly: true });

    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0].payload).toMatchObject({ remediationId: mitigationRemediationId(INCIDENT_ID), description: DURABLE });
  });
});

describe('listableProposal (surfaces that list every participant\'s suggested fixes)', () => {
  const edge = (seq: number, description: string): TimelineLike => ({
    seq,
    actorType: 'human',
    actorId: 'user-ravi',
    type: 'edge.action.proposed',
    payload: { description, displayName: 'Ravi' },
  });

  it('lists another investigator\'s own suggestion and Beacon\'s evidence-backed one, and nothing else', () => {
    const events: TimelineLike[] = [
      read(2),
      hypothesis(5, ROOT_CAUSE),
      suggestion(6, DURABLE),
      hypothesis(7, 'A guess.', { evidence: ['deploy/changes'] }),
      suggestion(8, 'Something nobody read anything for.'),
      edge(9, 'Check the pool metrics on the replica.'),
      { ...suggestion(10, 'Delete the cache cluster.'), actorType: 'human', actorId: 'user-dana' },
    ];

    const listable = listableProposal(events, events);

    expect(events.filter(listable).map((e) => e.seq)).toEqual([6, 9]);
  });

  it('a Beacon suggestion resting on a hypothesis this reader cannot see (voted wrong) is not listed', () => {
    const events: TimelineLike[] = [read(2), hypothesis(5, ROOT_CAUSE), suggestion(6, DURABLE)];
    const shown = events.filter((e) => e.seq !== 5);

    expect(shown.filter(listableProposal(events, shown))).toEqual([]);
  });
});
