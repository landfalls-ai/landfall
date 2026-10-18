// ChatStream.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-009, FR-010, FR-034; T019/T020). String-render (react-dom/server), no
// jsdom. The zustand store renders with its defaults (subTab 'all').
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatStream, filterChatEvents, foldChat, isStreamEmpty } from './ChatStream';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({
  seq,
  type,
  payload,
});
const chat = (seq: number, text: string): IncidentEvent => ({
  seq,
  type: 'chat.message',
  actorId: 'user-1',
  payload: { text, displayName: 'Dana' },
});
const failure = (seq: number, inReplyToSeq: number, text = 'I could not reach the model.') =>
  ev(seq, 'agent.message', { text, inReplyToSeq, disclosedAsTemplated: true, provenance: [] });

function render(events: IncidentEvent[], props: Partial<Parameters<typeof ChatStream>[0]> = {}): string {
  return renderToStaticMarkup(<ChatStream events={events} investigation="running" {...props} />);
}

describe('ChatStream — run progress (FR-009)', () => {
  const runEvents = [
    chat(0, 'hello'),
    ev(1, 'agent.run.started', { entity: 'core-api' }),
    ev(2, 'agent.step', { text: 'Reading the runbook', runSeq: 1 }),
    ev(3, 'agent.query', { source: 'datadog', operation: 'q', resource: 'r' }),
    ev(4, 'agent.step', { text: 'Querying error rate', runSeq: 1 }),
  ];

  it('folds start + steps into one RunProgressRow at the start position and drops the typing pulse', () => {
    const html = render(runEvents);
    expect((html.match(/data-testid="run-progress-row"/g) ?? []).length).toBe(1);
    expect(html).toContain('Beacon is investigating');
    expect(html).toContain('Reading the runbook');
    expect(html).toContain('Querying error rate');
    expect(html).not.toContain('wr-typing');
    expect(html).not.toContain('Agent started');
    // the row sits after the human message, where agent.run.started was
    expect(html.indexOf('hello')).toBeLessThan(html.indexOf('run-progress-row'));
    // steps are not rendered as rows of their own
    expect((html.match(/Reading the runbook/g) ?? []).length).toBe(1);
  });

  it('keeps agent.query rows on the existing coalesced path, outside the run row', () => {
    const html = render(runEvents);
    expect(html).toContain('wr-queryline');
  });

  it('folds the terminal row into the run row once the run ends', () => {
    const html = render([...runEvents, ev(5, 'agent.run.concluded', {})], { investigation: 'concluded' });
    expect(html).toContain('<details');
    expect(html).toContain('2 steps · 1 query');
    expect(html).not.toContain('✓ Investigation complete');
  });

  it('a terminal row with no visible start keeps its system-line rendering', () => {
    const html = render([chat(0, 'hi'), ev(1, 'agent.run.concluded', {})], { investigation: 'concluded' });
    expect(html).toContain('Investigation complete');
    expect(html).not.toContain('run-progress-row');
  });
});

describe('ChatStream — collapsed auto-reply failures (FR-010) and read-only (FR-034)', () => {
  const events = [chat(0, 'why is it slow?'), failure(1, 0), failure(2, 0), failure(3, 0)];

  it('collapses three identical failures into one row with a count and a retry control', () => {
    const html = render(events, { onRetry: () => undefined });
    expect((html.match(/data-testid="autoreply-run"/g) ?? []).length).toBe(1);
    expect((html.match(/wr-autoreply"/g) ?? []).length).toBe(1);
    expect(html).toContain('×3');
    expect(html).toContain('wr-retry-btn');
    expect(html).toContain('data-seq="3"');
  });

  it('does not collapse failures whose text differs, and a lone failure has no count', () => {
    const html = render([chat(0, 'q'), failure(1, 0, 'a'), failure(2, 0, 'b')], { onRetry: () => undefined });
    expect(html).not.toContain('autoreply-run');
    expect((html.match(/wr-autoreply"/g) ?? []).length).toBe(2);
  });

  it('renders no retry without an onRetry handler', () => {
    expect(render(events)).not.toContain('wr-retry-btn');
  });

  it('readOnly hides retry and the flag affordance but keeps every row', () => {
    const html = render(events, { onRetry: () => undefined, onFlag: () => undefined, readOnly: true });
    expect(html).toContain('×3');
    expect(html).toContain('why is it slow?');
    expect(html).not.toContain('wr-retry-btn');
    expect(html).not.toContain('wr-flag-btn');
    const editable = render(events, { onRetry: () => undefined, onFlag: () => undefined });
    expect(editable).toContain('wr-flag-btn');
    expect(editable).toContain('wr-retry-btn');
  });
});

describe('ChatStream — beacon.listening.changed (T020)', () => {
  it('renders the toggle as a system line', () => {
    const html = render([
      ev(0, 'beacon.listening.changed', { listening: false, displayName: 'Dana' }),
      ev(1, 'beacon.listening.changed', { listening: true, displayName: 'Dana' }),
    ]);
    expect(html).toContain('Dana turned Beacon listening off');
    expect(html).toContain('Dana turned Beacon listening on');
    expect((html.match(/wr-sysline/g) ?? []).length).toBe(2);
  });
});

// 20260921-101054 (FR-028..FR-031, T053/T056): the four card kinds, wired
// end to end through ChatStream (not just renderMessage in isolation).
describe('ChatStream — the four card kinds (feature 20260921-101054)', () => {
  it('an un-admitted claim.staged renders StagedPlaceholder, not its full content', () => {
    const html = render([
      ev(0, 'claim.staged', { displayName: 'Diagnosis Agent', claimClass: 'causal', statement: 'secret finding' }),
    ]);
    expect(html).toContain('staged-placeholder');
    expect(html).not.toContain('secret finding');
  });

  it('admittedClaimSeqs renders the full row instead, tagged "admitted by" from claim.admitted', () => {
    const html = render([
      ev(0, 'claim.staged', { displayName: 'Diagnosis Agent', claimClass: 'causal', statement: 'the fix' }),
      ev(1, 'claim.admitted', { claimSeq: 0, displayName: 'Ravi IC' }),
    ], { admittedClaimSeqs: new Set([0]) });
    expect(html).not.toContain('staged-placeholder');
    expect(html).toContain('the fix');
    expect(html).toContain('admitted by Ravi');
  });

  it('onReviewStaged wires the placeholder\'s review control; without it, "review" is plain text', () => {
    const withHandler = render(
      [ev(0, 'claim.staged', { displayName: 'Beacon', claimClass: 'observation', statement: 'x' })],
      { onReviewStaged: () => undefined },
    );
    expect(withHandler).toContain('<button');
    const without = render([
      ev(0, 'claim.staged', { displayName: 'Beacon', claimClass: 'observation', statement: 'x' }),
    ]);
    expect(without).not.toContain('<button type="button" class="wr-staged-review"');
  });

  // 20261002-second-brain-learning-cycle: a past room's proposal is a read-only
  // record. The second brain learns by itself and nothing decides a proposal.
  it('renders a memory.proposed card read-only, for a writable viewer too', () => {
    const html = render([ev(5, 'memory.proposed', { origin: 'resolution', facts: [{ key: 'f1', title: 'TTL', summary: 's' }] })]);
    expect(html).toContain('Proposed for the second brain');
    expect(html).toContain('Proposals were replaced by self-learning');
    expect(html).toContain('TTL');
    expect(html).not.toContain('Accept');
    expect(html).not.toContain('wr-card-fact-actions');
  });

  it('renders a memory.learned card: informational, with links and no buttons', () => {
    const html = render(
      [
        ev(11, 'memory.learned', {
          closeSeq: 10,
          reviewId: 'rev-1',
          generatedBy: 'model',
          lessons: [{ entryId: 'e1', title: 'TTL must stay low', lens: 'stability', outcome: 'new' }],
          architecture: { elements: 1, relationships: 0 },
          improvements: 1,
        }),
      ],
      { slug: 'acme', incident: 'inc-1' },
    );
    expect(html).toContain('The second brain learned from this incident');
    expect(html).toContain('TTL must stay low');
    expect(html).toContain('It assumed 1 resource in the architecture and recommended 1 improvement.');
    expect(html).toContain('postmortem=1&amp;slug=acme&amp;incident=inc-1');
    expect(html).not.toContain('wr-card-btn');
  });

  it('memory.learned is the whole room\'s, not one teammate\'s sub-investigation', () => {
    const learned = ev(11, 'memory.learned', { lessons: [{ entryId: 'e1', title: 'TTL must stay low', outcome: 'new' }] });
    expect(filterChatEvents([learned], 'all')).toHaveLength(1);
    expect(filterChatEvents([learned], 'user-sam')).toHaveLength(0);
  });

  it('oncall.escalation.skipped reaches the main feed only', () => {
    const skipped = ev(12, 'oncall.escalation.skipped', { level: 2, chainId: 'c', reason: 'nobody-on-call', scheduleIds: ['s1'] });
    expect(filterChatEvents([skipped], 'all')).toHaveLength(1);
    expect(filterChatEvents([skipped], 'user-sam')).toHaveLength(0);
  });

  it('oncall.routing.decided reaches the main feed only', () => {
    const decided = ev(12, 'oncall.routing.decided', { outcome: 'paged', ruleName: 'A' });
    expect(filterChatEvents([decided], 'all')).toHaveLength(1);
    expect(filterChatEvents([decided], 'user-sam')).toHaveLength(0);
  });

  it('catchup.sent reaches the main feed (resolve card and handoff lines)', () => {
    const resolveCard = ev(12, 'catchup.sent', { moment: 'resolve', triggerKey: 'resolve:10', destination: { kind: 'room' } });
    const handoffLine = ev(13, 'catchup.sent', { moment: 'handoff', triggerKey: 'handoff:k', destination: { kind: 'responder', displayName: 'Dana' }, outcome: 'simulated' });
    expect(filterChatEvents([resolveCard, handoffLine], 'all')).toHaveLength(2);
  });

  it('memory.proposal.decided never renders its own row — it folds into the proposal card', () => {
    const html = render(
      [
        ev(5, 'memory.proposed', { origin: 'resolution', facts: [{ key: 'f1', title: 'TTL', summary: 's' }] }),
        ev(6, 'memory.proposal.decided', { proposedSeq: 5, factKey: 'f1', decision: 'accepted', displayName: 'Dana' }),
      ],
    );
    expect(html).toContain('kept by Dana');
    expect(html).not.toContain('data-seq="6"');
  });

  it('renders a related.suggested card, wired to onJudgeRelated and the current slug', () => {
    const html = render(
      [
        ev(7, 'related.suggested', {
          candidates: [{ incidentId: 'inc-9', displayId: '900', title: 'earlier outage', score: 0.4, entryIds: [] }],
        }),
      ],
      { onJudgeRelated: () => undefined, slug: 'acme' },
    );
    expect(html).toContain('We have seen this before');
    expect(html).toContain('slug=acme');
    expect(html).toContain('incident=inc-9');
  });

  it('related.judged folds into its card, not its own row', () => {
    const html = render(
      [
        ev(7, 'related.suggested', {
          candidates: [{ incidentId: 'inc-9', displayId: '900', title: 'earlier outage', score: 0.4, entryIds: [] }],
        }),
        ev(8, 'related.judged', { suggestedSeq: 7, incidentId: 'inc-9', verdict: 'related', displayName: 'Dana' }),
      ],
      { onJudgeRelated: () => undefined },
    );
    expect(html).toContain('marked by Dana');
  });

  it('renders a changes.observed card, and a matching repo.mapping.confirmed marks it confirmed', () => {
    const html = render([
      ev(9, 'changes.observed', {
        repo: { owner: 'acme', repo: 'checkout' },
        window: { since: 'a', until: 'b' },
        commits: [],
        pulls: [],
        mappingStatus: 'pending-confirmation',
      }),
      ev(10, 'repo.mapping.confirmed', { owner: 'acme', repo: 'checkout', displayName: 'Dana' }),
    ]);
    expect(html).toContain('mapping confirmed');
    expect(html).not.toContain('confirm mapping');
  });

  it('readOnly drops every card control but keeps every card and its content (FR-034)', () => {
    const html = render(
      [
        ev(5, 'memory.proposed', { origin: 'resolution', facts: [{ key: 'f1', title: 'TTL', summary: 's' }] }),
        ev(7, 'related.suggested', {
          candidates: [{ incidentId: 'inc-9', displayId: '900', title: 'earlier outage', score: 0.4, entryIds: [] }],
        }),
        ev(9, 'changes.observed', {
          repo: { owner: 'acme', repo: 'checkout' },
          window: { since: 'a', until: 'b' },
          commits: [],
          pulls: [],
          mappingStatus: 'pending-confirmation',
        }),
      ],
      {
        readOnly: true,
        onJudgeRelated: () => undefined,
        onConfirmMapping: () => undefined,
      },
    );
    expect(html).toContain('Proposed for the second brain');
    expect(html).toContain('TTL');
    expect(html).toContain('We have seen this before');
    expect(html).toContain('earlier outage');
    expect(html).toContain('acme/checkout');
    expect(html).not.toContain('Accept');
    expect(html).not.toContain('>Related<');
    expect(html).not.toContain('confirm mapping');
  });
});

describe('ChatStream — one row per edge share (room-trust fixes, 2026-09-28)', () => {
  const OWNER = 'user-sam';
  const finding = (seq: number, text = 'p95 on the origin rose at 14:02'): IncidentEvent =>
    ev(seq, 'edge.finding', { text, humanActorId: OWNER, displayName: 'Sam', edgeAgentLabel: 'Claude Code', agentInstanceId: 'edge-1' });
  const stagedFrom = (seq: number, sourceSeq: number, statement = 'p95 on the origin rose at 14:02'): IncidentEvent =>
    ev(seq, 'claim.staged', {
      claimClass: 'observation',
      statement,
      provenance: [{ sourceType: 'finding', sourceSeq, quote: statement }],
      humanActorId: OWNER,
      agentInstanceId: 'edge-1',
      edgeAgentLabel: 'Claude Code',
      displayName: 'Sam',
      kind: 'agent',
    });
  const count = (html: string, needle: string): number => html.split(needle).length - 1;

  it('an edge.finding and the admitted claim.staged citing it render exactly one row, showing admitted', () => {
    const html = render(
      [
        finding(3),
        stagedFrom(4, 3),
        ev(5, 'claim.corroborated', { claimSeq: 4, position: 'corroborate', humanActorId: 'user-dana', displayName: 'Dana', kind: 'member' }),
        ev(6, 'claim.admitted', {
          claimSeq: 4,
          trigger: 'bar-met',
          outcomeSnapshot: { contributions: [{ signal: 'corroboration', weight: 1, actor: { displayName: 'Dana', kind: 'member' } }] },
        }),
      ],
      { admittedClaimSeqs: new Set([4]), stagedSourceSeqs: new Set() },
    );
    expect(count(html, 'p95 on the origin rose at 14:02')).toBe(1);
    expect(html).toContain('data-seq="3"');
    expect(html).not.toContain('data-seq="4"');
    expect(html).toContain('data-testid="admitted-chip"');
    expect(html).toContain('>admitted<');
    expect(html).toContain('by Dana');
    expect(html).not.toContain('staged-placeholder');
    expect(html).not.toContain('waiting for the room');
  });

  it('names the corroborators from the live positions when the decision carried no snapshot, never the owner', () => {
    const html = render(
      [
        finding(3),
        stagedFrom(4, 3),
        ev(5, 'claim.corroborated', { claimSeq: 4, position: 'corroborate', humanActorId: OWNER, displayName: 'Sam', kind: 'member' }),
        ev(6, 'claim.corroborated', { claimSeq: 4, position: 'corroborate', humanActorId: 'user-ravi', displayName: 'Ravi', kind: 'member' }),
        ev(7, 'claim.admitted', { claimSeq: 4, trigger: 'bar-met' }),
      ],
      { admittedClaimSeqs: new Set([4]) },
    );
    expect(html).toContain('by Ravi');
    expect(html).not.toContain('by Sam');
  });

  it('an admin override reads "admitted by override: <name>"', () => {
    const html = render(
      [finding(3), stagedFrom(4, 3), ev(5, 'claim.admitted', { claimSeq: 4, trigger: 'human-override', displayName: 'rae@acme.io', reason: 'saw it' })],
      { admittedClaimSeqs: new Set([4]) },
    );
    expect(html).toContain('admitted by override: rae');
  });

  it('while staged: one row, the source carries "waiting for the room" and the Context-tab review link', () => {
    const html = render([finding(3), stagedFrom(4, 3)], {
      stagedSourceSeqs: new Set([3]),
      onReviewStaged: () => undefined,
      viewerId: 'user-dana',
    });
    expect(count(html, 'p95 on the origin rose at 14:02')).toBe(1);
    expect(html).not.toContain('staged-placeholder');
    expect(html).toContain('waiting for the room');
    expect(html).toContain('data-testid="claim-review"');
  });

  it('on a row from the viewer\'s own agent the badge reads "your vote counted · waiting for someone else"', () => {
    const html = render([finding(3), stagedFrom(4, 3)], { stagedSourceSeqs: new Set([3]), viewerId: OWNER });
    expect(html).toContain('your vote counted · waiting for someone else');
    expect(html).not.toContain('>waiting for the room<');
  });

  it('a demoted claim: one row, no badge, the confidence chip reads ruled out', () => {
    const html = render(
      [
        finding(3),
        stagedFrom(4, 3),
        ev(5, 'claim.admitted', { claimSeq: 4, trigger: 'bar-met' }),
        ev(6, 'claim.demoted', { claimSeq: 4, trigger: 'human-override', shortfall: { text: 'wrong region', missing: {} } }),
      ],
      { admittedClaimSeqs: new Set(), stagedSourceSeqs: new Set([3]) },
    );
    expect(count(html, 'p95 on the origin rose at 14:02')).toBe(1);
    expect(html).toContain('wr-chip--conf-ruled-out');
    expect(html).not.toContain('waiting for the room');
    expect(html).not.toContain('admitted-chip');
  });

  it('review finding 6: a quarantined source finding + an admitted claim citing it => the claim row still renders', () => {
    const html = render(
      [finding(3), stagedFrom(4, 3), ev(5, 'claim.admitted', { claimSeq: 4, trigger: 'bar-met' })],
      { admittedClaimSeqs: new Set([4]), quarantinedSeqs: new Set([3]) },
    );
    expect(html).not.toContain('data-seq="3"');
    expect(html).toContain('data-seq="4"');
    expect(count(html, 'p95 on the origin rose at 14:02')).toBe(1);
    expect(html).not.toContain('staged-placeholder');
  });

  it('a claim.staged with no source row in the stream (Beacon, by hand) keeps its own row', () => {
    const html = render([ev(4, 'claim.staged', { displayName: 'Diagnosis Agent', claimClass: 'causal', statement: 'held' })]);
    expect(html).toContain('staged-placeholder');
  });
});

// 2026-09-28: every suggestion row, Beacon's and any agent's, can be recorded
// as applied outside Landfall from the chat itself; the record line names the
// suggestion by its words. A read-only viewer sees neither control.
describe('ChatStream — suggestions recorded as applied outside Landfall', () => {
  const agentSuggestion = ev(3, 'edge.action.proposed', {
    description: 'Drain the connection pool',
    humanActorId: 'u-2',
    displayName: 'Ravi IC',
  });
  const beacon = ev(4, 'remediation.proposed', {
    remediationId: 'rem-fast',
    version: 'v1',
    track: 'fast-stabilization',
    kind: 'action',
    description: 'Roll the origin back',
    dryRunPreview: 'origin',
    agentInstanceId: 'diagnosis-agent',
  });

  it("offers the control on an agent's row and Beacon's alike", () => {
    const html = render([agentSuggestion, beacon], { incidentOpen: true, onMarkApplied: () => true });
    expect((html.match(/Record as applied/g) ?? []).length).toBe(2);
  });

  it('a read-only viewer gets no control, even with a handler', () => {
    const html = render([agentSuggestion, beacon], { incidentOpen: true, onMarkApplied: () => true, readOnly: true });
    expect(html).toContain('Drain the connection pool');
    expect(html).not.toContain('Record as applied');
  });

  it('once recorded, the row says who recorded it and the record line names the suggestion', () => {
    const html = render(
      [
        agentSuggestion,
        ev(5, 'remediation.applied-externally', { sourceSeq: 3, displayName: 'Dana Ops', action: 'drained the pool by hand' }),
      ],
      { incidentOpen: true, onMarkApplied: () => true },
    );
    expect(html).toContain('Applied outside Landfall, recorded by <b>Dana Ops</b>: drained the pool by hand');
    expect(html).toContain('Dana Ops recorded “Drain the connection pool” as applied outside Landfall: drained the pool by hand');
    expect(html).not.toContain('Record as applied');
  });

  // Beacon keeps one remediationId per lane; a re-proposal only bumps the
  // version. A record against the older version would be read as applying
  // the current one, so only the current version offers the control.
  it('only the current version of a Beacon lane offers the control; the older one says it is no longer current', () => {
    const v2 = ev(20, 'remediation.proposed', {
      remediationId: 'rem-fast',
      version: 'v2',
      track: 'fast-stabilization',
      kind: 'action',
      description: 'Scale the affected service out',
      dryRunPreview: 'service',
      agentInstanceId: 'diagnosis-agent',
    });
    const html = render([beacon, v2], { incidentOpen: true, onMarkApplied: () => true });
    expect((html.match(/Record as applied/g) ?? []).length).toBe(1);
    expect((html.match(/suggestion-replaced/g) ?? []).length).toBe(1);
    // The control sits on the current version's row, after the older row's "replaced" note.
    expect(html.indexOf('suggestion-replaced')).toBeLessThan(html.indexOf('Scale the affected service out'));
    expect(html.indexOf('Record as applied')).toBeGreaterThan(html.indexOf('Scale the affected service out'));
  });

  it('an older version recorded as applied while it was current keeps its record; the new version is open', () => {
    const v2 = ev(20, 'remediation.proposed', {
      remediationId: 'rem-fast',
      version: 'v2',
      track: 'fast-stabilization',
      kind: 'action',
      description: 'Scale the affected service out',
      dryRunPreview: 'service',
      agentInstanceId: 'diagnosis-agent',
    });
    const html = render(
      [beacon, ev(10, 'remediation.applied-externally', { sourceSeq: 4, remediationId: 'rem-fast', displayName: 'Dana Ops', action: 'rolled back' }), v2],
      { incidentOpen: true, onMarkApplied: () => true },
    );
    expect(html).toContain('Applied outside Landfall, recorded by <b>Dana Ops</b>: rolled back');
    expect(html).not.toContain('suggestion-replaced');
    expect((html.match(/Record as applied/g) ?? []).length).toBe(1);
  });
});

// 2026-09-28 (room copy and declare): a freshly declared room shows who
// declared it and still offers the first step underneath.
describe('ChatStream — a freshly declared room', () => {
  const declared = ev(0, 'incident.opened', { title: 'Checkout errors', severity: 'sev2', displayName: 'Dana' });

  it('shows the declaration line and, below it, the empty-room line', () => {
    const html = render([declared], { investigation: 'idle' });
    expect(html).toContain('Dana declared this incident');
    expect(html).toContain('No messages yet.');
    expect(html.indexOf('declared this incident')).toBeLessThan(html.indexOf('wr-empty-stream'));
  });

  it('drops the hint once the room has a real row', () => {
    const html = render([declared, chat(1, 'seeing 5xx on /pay')], { investigation: 'idle' });
    expect(html).not.toContain('wr-empty-stream');
  });

  it('a room with only a bare legacy declaration reads as empty', () => {
    const html = render([ev(0, 'incident.opened', { number: 2 })], { investigation: 'idle' });
    expect(html).toContain('wr-empty-stream');
    expect(html).not.toContain('declared this incident');
  });

  // T038 (specs/20261018-ui-overhaul): Start investigation is the header's, once. The chat
  // used to carry "Press Start investigation to have Beacon look into it here" as a third copy.
  it('does not repeat the Start investigation action or its instruction', () => {
    const html = render([], { investigation: 'idle' });
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('look into it here');
    expect(html).not.toContain('—');
  });
});

// T042: the composer's "try" suggestion belongs to an empty stream, and the stream's own empty line
// is the same decision.
describe('isStreamEmpty', () => {
  const declared = ev(0, 'incident.opened', { title: 'Checkout errors', severity: 'sev2', displayName: 'Dana' });

  it('is empty with no events or only the declaration line', () => {
    expect(isStreamEmpty([], 'all')).toBe(true);
    expect(isStreamEmpty([declared], 'all')).toBe(true);
  });

  it('is not empty once anyone has said something', () => {
    expect(isStreamEmpty([declared, chat(1, 'seeing 5xx on /pay')], 'all')).toBe(false);
  });

  it('agrees with what the stream renders', () => {
    for (const events of [[declared], [declared, chat(1, 'hi')]]) {
      const html = renderToStaticMarkup(<ChatStream events={events} investigation="idle" />);
      expect(html.includes('wr-empty-stream')).toBe(isStreamEmpty(events, 'all'));
    }
  });
});

// Phase 2 review finding 12: the panel folded the chat once for "is it empty" and the stream folded it
// again. The fold is one pure function now, computed once and handed to the stream.
describe('foldChat', () => {
  const declared = ev(0, 'incident.opened', { title: 'Checkout errors', severity: 'sev2', displayName: 'Dana' });

  /** A large room: a run with a step per event, chat between, and widget builds. */
  const bigRoom = (n: number): IncidentEvent[] => {
    const out: IncidentEvent[] = [declared, ev(1, 'agent.run.started', { entity: 'core-api' })];
    for (let i = 2; i < n; i++) {
      out.push(i % 7 === 0 ? chat(i, `message ${i}`) : i % 11 === 0 ? ev(i, 'agent.widget.requested', { widgetId: `w${i}` }) : ev(i, 'agent.step', { text: `step ${i}`, runSeq: 1 }));
    }
    return out;
  };

  it('answers what isStreamEmpty answers, and what the stream prints, for every shape of room', () => {
    const rooms: IncidentEvent[][] = [[], [declared], [declared, chat(1, 'hi')], [declared, ev(1, 'agent.run.started', {}), ev(2, 'agent.step', { text: 's', runSeq: 1 })], bigRoom(300)];
    for (const events of rooms) {
      const fold = foldChat(events, 'all');
      expect(fold.empty).toBe(isStreamEmpty(events, 'all'));
      expect(renderToStaticMarkup(<ChatStream events={events} investigation="idle" />).includes('wr-empty-stream')).toBe(fold.empty);
    }
  });

  it('keeps the rows the stream lists and folds the run\'s steps into its progress row', () => {
    const events = [declared, chat(1, 'hello'), ev(2, 'agent.run.started', {}), ev(3, 'agent.step', { text: 'Reading', runSeq: 2 })];
    const fold = foldChat(events, 'all');
    expect(fold.visibleEvents.map((e) => e.seq)).toEqual([0, 1, 2, 3]);
    expect(fold.chatEvents.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(fold.runs).toHaveLength(1);
    expect(fold.empty).toBe(false);
  });

  it('counts a widget being built as content', () => {
    const fold = foldChat([declared, ev(1, 'agent.widget.requested', { widgetId: 'w1' })], 'all');
    expect(fold.widgetBuild.building).toBe(1);
    expect(fold.empty).toBe(false);
  });

  it('is correct for a large room, in one pass', () => {
    const events = bigRoom(20000);
    const started = Date.now();
    const fold = foldChat(events, 'all');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(fold.empty).toBe(false);
    expect(fold.runs).toHaveLength(1);
    expect(fold.runs[0].steps.length).toBeGreaterThan(10000);
    // The steps fold into the one progress row; only the declaration, the chat lines and the run itself are listed.
    expect(fold.chatEvents.length).toBeLessThan(events.length / 4);
  });
});

describe('<ChatStream> given a fold', () => {
  const declared = ev(0, 'incident.opened', { title: 'Checkout errors', severity: 'sev2', displayName: 'Dana' });

  it('uses the fold it is handed instead of folding the events again', () => {
    // A fold that says the room is empty, handed events that are not: the output follows the fold.
    const events = [declared, chat(1, 'seeing 5xx on /pay')];
    const own = foldChat(events, 'all');
    expect(renderToStaticMarkup(<ChatStream events={events} investigation="idle" fold={own} />)).not.toContain('wr-empty-stream');
    const lie = { ...own, chatEvents: [declared], visibleEvents: [declared], empty: true };
    const html = renderToStaticMarkup(<ChatStream events={events} investigation="idle" fold={lie} />);
    expect(html).toContain('wr-empty-stream');
    expect(html).not.toContain('seeing 5xx on /pay');
  });

  it('folds for itself when it is handed none, and prints the same thing', () => {
    const events = [declared, chat(1, 'hello')];
    expect(renderToStaticMarkup(<ChatStream events={events} investigation="idle" />)).toBe(
      renderToStaticMarkup(<ChatStream events={events} investigation="idle" fold={foldChat(events, 'all')} />),
    );
  });
});
