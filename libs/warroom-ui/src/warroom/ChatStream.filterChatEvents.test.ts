// ChatStream.filterChatEvents.spec.ts — feature 20260818-202035 (US3, T017/T021).
// Pure-function coverage (no React, no jsdom — matches this codebase's own
// established convention for non-interactive logic, e.g. answers.ts's own
// test suite) of the widened sub-tab filter: a directed question asked from
// within a sub-investigation, and Beacon's real reply to it, must both now
// render there — confirmed by the senior review that NEITHER did before this
// feature (only isEdge/isRemediation rows were admitted to a non-'all' tab).
import {
  admittedByFrom,
  collapseAutoReplyFailures,
  filterChatEvents,
  followUpTextsById,
  foldedRunSeqs,
  isAutoReplyRun,
  projectMappingConfirmations,
  projectMemoryDecisions,
  projectRelatedJudgments,
  widgetTitlesBySeq,
} from './ChatStream';
import { projectRuns } from '../lib/projections/runs';
import { groupChatRows } from './coalesceQueries';
import type { IncidentEvent } from '../api/incidents';

// Feature 20260818-202035 (T017, real bug caught during implementation): a
// plain human chat.message carries its sender in the top-level `actorId`
// field, NOT `payload.humanActorId` (that field is edge-authored-events
// only) — see ChatStream.tsx's `chatMessageHumanActorId` docblock.
const humanChat = (seq: number, actorId: string, text = 'hi'): IncidentEvent => ({
  seq,
  type: 'chat.message',
  actorId,
  payload: { text },
});

const agentReply = (seq: number, inReplyToSeq: number, text = 'reply'): IncidentEvent => ({
  seq,
  type: 'agent.message',
  payload: { text, inReplyToSeq, synthesized: true, disclosedAsTemplated: false },
});

const edgeFinding = (seq: number, humanActorId: string): IncidentEvent => ({
  seq,
  type: 'edge.finding',
  payload: { text: 'found something', humanActorId },
});

describe('filterChatEvents — sub-tab visibility (feature 20260818-202035, US3)', () => {
  it('the "all" tab shows everything, unchanged from before', () => {
    const events = [humanChat(0, 'user-1'), agentReply(1, 0), edgeFinding(2, 'user-2')];
    expect(filterChatEvents(events, 'all').map((e) => e.seq)).toEqual([0, 1, 2]);
  });

  it('a non-"all" sub-tab now admits the matching humanActorId\'s own chat.message rows (previously excluded entirely)', () => {
    const events = [humanChat(0, 'user-1'), humanChat(1, 'user-2')];
    expect(filterChatEvents(events, 'user-1').map((e) => e.seq)).toEqual([0]);
  });

  it('a non-"all" sub-tab now admits Beacon\'s real reply, resolved via inReplyToSeq to the source question\'s humanActorId (previously excluded entirely)', () => {
    const events = [
      humanChat(0, 'user-1'),
      agentReply(1, 0),
      humanChat(2, 'user-2'),
      agentReply(3, 2),
    ];
    expect(filterChatEvents(events, 'user-1').map((e) => e.seq)).toEqual([0, 1]);
    expect(filterChatEvents(events, 'user-2').map((e) => e.seq)).toEqual([2, 3]);
  });

  it("does NOT leak a reply to a DIFFERENT investigator's question into this tab (FR-008: no cross-trail leakage)", () => {
    const events = [humanChat(0, 'user-1'), agentReply(1, 0)];
    expect(filterChatEvents(events, 'user-2')).toEqual([]);
  });

  it('an agent.message with no resolvable source question (inReplyToSeq points nowhere) is excluded from every specific tab, not defaulted into one', () => {
    const events = [agentReply(0, 999)]; // 999 does not exist
    expect(filterChatEvents(events, 'user-1')).toEqual([]);
    expect(filterChatEvents(events, 'all')).toHaveLength(1); // still visible in the unfiltered feed
  });

  it('regression guard: a chat.message with humanActorId only on payload (the wrong field this test caught) does NOT match — actorId is authoritative', () => {
    const wrongShape: IncidentEvent = {
      seq: 0,
      type: 'chat.message',
      payload: { text: 'hi', humanActorId: 'user-1' },
    }; // no top-level actorId
    expect(filterChatEvents([wrongShape], 'user-1')).toEqual([]);
  });

  it('existing edge/remediation sub-tab filtering is unchanged', () => {
    const events = [edgeFinding(0, 'user-1'), edgeFinding(1, 'user-2')];
    expect(filterChatEvents(events, 'user-1').map((e) => e.seq)).toEqual([0]);
  });
});

// 20260903-223324 (US2): widget creation is one indicator line, never a row.
describe('filterChatEvents — widget build rows are gone (feature 20260903-223324, US2)', () => {
  const widgetRows: IncidentEvent[] = [
    { seq: 0, type: 'agent.widget.requested', payload: { widgetId: 'w-a', title: 'a' } },
    { seq: 1, type: 'agent.widget.executed', payload: { widgetId: 'w-a', type: 'chart' } },
    { seq: 2, type: 'agent.widget.failed', payload: { widgetId: 'w-b', error: 'x' } },
    {
      seq: 3,
      type: 'edge.widget',
      payload: { widgetId: 'e-1', title: 'p99', humanActorId: 'user-1' },
    },
  ];

  it('admits no agent.widget.* or edge.widget row on the all tab', () => {
    expect(
      filterChatEvents([...widgetRows, humanChat(4, 'user-1')], 'all').map((e) => e.seq),
    ).toEqual([4]);
  });

  it('admits no edge.widget row on the member sub-tab either (it is counted, not listed)', () => {
    expect(filterChatEvents(widgetRows, 'user-1')).toEqual([]);
  });

  it('other agent rows are untouched', () => {
    const finding: IncidentEvent = { seq: 5, type: 'agent.finding', payload: { text: 'found' } };
    expect(filterChatEvents([...widgetRows, finding], 'all').map((e) => e.seq)).toEqual([5]);
  });
});

// 20260904-090804: provider repeats and recoveries are rows on the all tab.
describe('filterChatEvents — trigger follow-ups (feature 20260904-090804)', () => {
  const rows: IncidentEvent[] = [
    {
      seq: 0,
      type: 'trigger.repeated',
      payload: { source: 'datadog', kind: 'repeat', message: 'again' },
    },
    { seq: 1, type: 'trigger.recovered', payload: { source: 'datadog', message: 'recovered' } },
  ];
  it('admits both on the all tab', () => {
    expect(filterChatEvents(rows, 'all').map((e) => e.seq)).toEqual([0, 1]);
  });
  it('keeps them off a member sub-tab (they are organization-level, not a member trail)', () => {
    expect(filterChatEvents(rows, 'user-1')).toEqual([]);
  });
});

describe('filterChatEvents — voice rows (2026-09-13)', () => {
  const rows: IncidentEvent[] = [
    { seq: 0, type: 'voice.recording_started', payload: { consent: true, startedBy: 'h1' } },
    {
      seq: 1,
      type: 'voice.segment',
      payload: { speaker: 'bob', text: 'hello', startMs: 0, endMs: 10, lang: 'en' },
    },
    { seq: 2, type: 'voice.recording_stopped', payload: { stoppedBy: 'h1' } },
    { seq: 3, type: 'voice.recording_expired', payload: { reason: 'retention' } },
  ];
  it('admits start, finals and stop on the all tab; retention housekeeping stays out', () => {
    expect(filterChatEvents(rows, 'all').map((e) => e.seq)).toEqual([0, 1, 2]);
  });
  it('keeps them off a sub-investigation tab', () => {
    expect(filterChatEvents(rows, 'h1')).toEqual([]);
  });
});

// 20260921-101054 (FR-009/FR-010, T019/T020): run rows, steps and the
// listening toggle are feed items; steps fold into the run row.
describe('filterChatEvents — run progress and listening (feature 20260921-101054)', () => {
  const rows: IncidentEvent[] = [
    { seq: 0, type: 'agent.run.started', payload: { entity: 'core-api' } },
    { seq: 1, type: 'agent.step', payload: { text: 'Reading the runbook', runSeq: 0 } },
    { seq: 2, type: 'agent.query', payload: { source: 'datadog', operation: 'q', resource: 'r' } },
    { seq: 3, type: 'agent.run.concluded', payload: {} },
    { seq: 4, type: 'agent.run.gaveup', payload: { error: 'x' } },
    { seq: 5, type: 'beacon.listening.changed', payload: { listening: false, displayName: 'Dana' } },
  ];
  it('admits agent.step, the agent.run.* trio and beacon.listening.changed on the all tab', () => {
    expect(filterChatEvents(rows, 'all').map((e) => e.seq)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('keeps them off a member sub-tab', () => {
    expect(filterChatEvents(rows, 'user-1')).toEqual([]);
  });
  it('foldedRunSeqs hides every step and the terminal of a visible run, never the start', () => {
    const visible = filterChatEvents(rows.slice(0, 4), 'all');
    const folded = foldedRunSeqs(visible, projectRuns(visible));
    expect([...folded].sort()).toEqual([1, 3]);
  });
  it('foldedRunSeqs hides an orphan step (no run) but keeps an orphan terminal', () => {
    const visible = [rows[1], rows[3]];
    const folded = foldedRunSeqs(visible, projectRuns(visible));
    expect([...folded]).toEqual([1]);
  });
});

// 20260921-101054 (FR-031, T056): a `claim.staged` row now ALWAYS reaches the
// feed regardless of admission — `renderMessage` decides full-row-vs-placeholder
// off `ctx.admittedClaimSeqs`, not `filterChatEvents`. Member sessions already
// receive `claim.staged` raw either way; this is what makes the placeholder
// possible instead of the finding vanishing outright.
describe('filterChatEvents — claim.staged always reaches the feed (feature 20260921-101054, FR-031)', () => {
  const staged = (seq: number, humanActorId?: string): IncidentEvent => ({
    seq,
    type: 'claim.staged',
    payload: { statement: 'x', claimClass: 'observation', ...(humanActorId ? { humanActorId } : {}) },
  });

  it('an UN-admitted claim.staged is no longer dropped on the "all" tab', () => {
    expect(filterChatEvents([staged(0)], 'all', new Set()).map((e) => e.seq)).toEqual([0]);
  });

  it('an admitted claim.staged still passes too (unchanged)', () => {
    expect(filterChatEvents([staged(0)], 'all', new Set([0])).map((e) => e.seq)).toEqual([0]);
  });

  it('with no admittedClaimSeqs argument at all, it still passes (the visibility decision moved out of here)', () => {
    expect(filterChatEvents([staged(0)], 'all').map((e) => e.seq)).toEqual([0]);
  });

  it('sub-tab scoping by humanActorId is unchanged for claim.staged', () => {
    const events = [staged(0, 'user-1'), staged(1, 'user-2')];
    expect(filterChatEvents(events, 'user-1').map((e) => e.seq)).toEqual([0]);
  });

  it('2026-09-28: a claim.staged whose source edge row is in the stream folds onto it and is dropped (one row per share)', () => {
    const src = edgeFinding(3, 'user-1');
    const cited: IncidentEvent = {
      seq: 4,
      type: 'claim.staged',
      payload: { statement: 'found something', humanActorId: 'user-1', provenance: [{ sourceType: 'finding', sourceSeq: 3, quote: 'x' }] },
    };
    const uncited: IncidentEvent = {
      seq: 5,
      type: 'claim.staged',
      payload: { statement: 'elsewhere', humanActorId: 'user-1', provenance: [{ sourceType: 'finding', sourceSeq: 99, quote: 'x' }] },
    };
    expect(filterChatEvents([src, cited, uncited], 'all', new Set([4])).map((e) => e.seq)).toEqual([3, 5]);
    expect(filterChatEvents([src, cited, uncited], 'user-1').map((e) => e.seq)).toEqual([3, 5]);
  });

  it('review finding 6: a claim never folds onto a source row that is filtered out; it keeps its own row', () => {
    const src = edgeFinding(3, 'user-1');
    const cited: IncidentEvent = {
      seq: 4,
      type: 'claim.staged',
      payload: { statement: 'found something', humanActorId: 'user-1', provenance: [{ sourceType: 'finding', sourceSeq: 3, quote: 'x' }] },
    };
    // the source is quarantined: the claim row stays
    expect(filterChatEvents([src, cited], 'all', new Set([4]), new Set([3])).map((e) => e.seq)).toEqual([4]);
    // both quarantined: nothing
    expect(filterChatEvents([src, cited], 'all', new Set([4]), new Set([3, 4])).map((e) => e.seq)).toEqual([]);
    // a source out of this sub-tab (claim attributed differently): the claim row stays
    const otherSrc = edgeFinding(3, 'user-2');
    expect(filterChatEvents([otherSrc, cited], 'user-1').map((e) => e.seq)).toEqual([4]);
  });
});

describe('collapseAutoReplyFailures (FR-010)', () => {
  const failure = (seq: number, text: string): IncidentEvent => ({
    seq,
    type: 'agent.message',
    payload: { text, inReplyToSeq: 0, disclosedAsTemplated: true },
  });
  it('collapses consecutive identical failures into one run and leaves the rest alone', () => {
    const rows = groupChatRows([
      humanChat(0, 'u'),
      failure(1, 'a'),
      failure(2, 'a'),
      failure(3, 'a'),
      agentReply(4, 0),
      failure(5, 'b'),
    ]);
    const out = collapseAutoReplyFailures(rows);
    expect(out).toHaveLength(4);
    expect(isAutoReplyRun(out[1])).toBe(true);
    expect(isAutoReplyRun(out[1]) && out[1].events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(isAutoReplyRun(out[3])).toBe(false);
  });
  it('does not merge failures with different text', () => {
    const out = collapseAutoReplyFailures(groupChatRows([failure(1, 'a'), failure(2, 'b')]));
    expect(out).toHaveLength(2);
    expect(out.some(isAutoReplyRun)).toBe(false);
  });
});

// 20260921-101054 (FR-028..FR-031, T053/T056): the four folds that feed the
// card kinds' `RenderContext` fields — computed over the FULL event list, so
// a decision/judgment/confirmation/admission well after (or outside the
// sub-tab of) the row it updates is still found.
describe('projectMemoryDecisions (FR-028)', () => {
  it('folds the latest decision per proposedSeq → factKey', () => {
    const events: IncidentEvent[] = [
      { seq: 0, type: 'memory.proposed', payload: { facts: [{ key: 'f1' }] } },
      { seq: 1, type: 'memory.proposal.decided', payload: { proposedSeq: 0, factKey: 'f1', decision: 'accepted', displayName: 'Dana' } },
    ];
    const out = projectMemoryDecisions(events);
    expect(out.get(0)?.get('f1')).toEqual({ decision: 'accepted', displayName: 'Dana', expiresAt: undefined, edited: undefined });
  });

  it('a concurrent double-decide (two decided events for the same fact) yields ONE entry — the later wins', () => {
    const events: IncidentEvent[] = [
      { seq: 0, type: 'memory.proposed', payload: { facts: [{ key: 'f1' }] } },
      { seq: 1, type: 'memory.proposal.decided', payload: { proposedSeq: 0, factKey: 'f1', decision: 'accepted', displayName: 'Dana' } },
      { seq: 2, type: 'memory.proposal.decided', payload: { proposedSeq: 0, factKey: 'f1', decision: 'rejected', displayName: 'Ravi' } },
    ];
    const out = projectMemoryDecisions(events);
    expect(out.get(0)?.size).toBe(1);
    expect(out.get(0)?.get('f1')?.decision).toBe('rejected');
    expect(out.get(0)?.get('f1')?.displayName).toBe('Ravi');
  });

  it('ignores a malformed decided event (missing proposedSeq/factKey/decision)', () => {
    const events: IncidentEvent[] = [
      { seq: 1, type: 'memory.proposal.decided', payload: { factKey: 'f1', decision: 'accepted' } },
      { seq: 2, type: 'memory.proposal.decided', payload: { proposedSeq: 0, decision: 'accepted' } },
      { seq: 3, type: 'memory.proposal.decided', payload: { proposedSeq: 0, factKey: 'f1', decision: 'bogus' } },
    ];
    expect(projectMemoryDecisions(events).size).toBe(0);
  });
});

describe('projectRelatedJudgments (FR-029)', () => {
  it('folds the latest judgment per suggestedSeq → incidentId', () => {
    const events: IncidentEvent[] = [
      { seq: 0, type: 'related.suggested', payload: { candidates: [] } },
      { seq: 1, type: 'related.judged', payload: { suggestedSeq: 0, incidentId: 'inc-1', verdict: 'related', displayName: 'Dana' } },
    ];
    expect(projectRelatedJudgments(events).get(0)?.get('inc-1')).toEqual({ verdict: 'related', displayName: 'Dana' });
  });

  it('two different candidates under one suggestion both fold in', () => {
    const events: IncidentEvent[] = [
      { seq: 1, type: 'related.judged', payload: { suggestedSeq: 0, incidentId: 'inc-1', verdict: 'related' } },
      { seq: 2, type: 'related.judged', payload: { suggestedSeq: 0, incidentId: 'inc-2', verdict: 'not_related' } },
    ];
    const out = projectRelatedJudgments(events).get(0);
    expect(out?.get('inc-1')?.verdict).toBe('related');
    expect(out?.get('inc-2')?.verdict).toBe('not_related');
  });
});

describe('projectMappingConfirmations (FR-030)', () => {
  it('collects every repo.mapping.confirmed', () => {
    const events: IncidentEvent[] = [
      { seq: 0, type: 'repo.mapping.confirmed', payload: { owner: 'acme', repo: 'checkout', service: 'checkout-service', displayName: 'Dana' } },
      { seq: 1, type: 'repo.mapping.confirmed', payload: { owner: 'acme', repo: 'billing' } },
    ];
    const out = projectMappingConfirmations(events);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ service: 'checkout-service', owner: 'acme', repo: 'checkout', displayName: 'Dana' });
    expect(out[1]).toEqual({ service: undefined, owner: 'acme', repo: 'billing', displayName: undefined });
  });

  it('ignores a malformed confirmation missing owner/repo', () => {
    expect(projectMappingConfirmations([{ seq: 0, type: 'repo.mapping.confirmed', payload: { owner: 'acme' } }])).toEqual([]);
  });
});

describe('admittedByFrom (FR-031)', () => {
  it('maps claimSeq → the admitter\'s display name', () => {
    const events: IncidentEvent[] = [
      { seq: 5, type: 'claim.staged', payload: {} },
      { seq: 6, type: 'claim.admitted', payload: { claimSeq: 5, displayName: 'Ravi IC' } },
    ];
    expect(admittedByFrom(events).get(5)).toBe('Ravi IC');
  });

  it('a quorum-crossed admission with no actor (no displayName) leaves no "admitted by" tag', () => {
    const events: IncidentEvent[] = [{ seq: 6, type: 'claim.admitted', payload: { claimSeq: 5 } }];
    expect(admittedByFrom(events).has(5)).toBe(false);
  });
});

// 2026-09-28 (room copy and declare): the declaration and a severity change
// are room lines; a bare legacy declaration is not.
describe('filterChatEvents — declaration and severity lines', () => {
  const declared: IncidentEvent = {
    seq: 0,
    type: 'incident.opened',
    actorType: 'human',
    actorId: 'u-dana',
    payload: { title: 'Checkout errors', displayName: 'Dana' },
  };
  const bare: IncidentEvent = { seq: 0, type: 'incident.opened', payload: { number: 3 } };
  const severity: IncidentEvent = { seq: 1, type: 'severity.changed', payload: { severity: 'sev2', displayName: 'Dana' } };

  it('shows a declaration that says something, and a severity change, on the main feed', () => {
    const shown = filterChatEvents([declared, severity], 'all').map((e) => e.seq);
    expect(shown).toEqual([0, 1]);
  });

  it('leaves a bare legacy declaration out', () => {
    expect(filterChatEvents([bare], 'all')).toEqual([]);
  });

  it('leaves out an incident.opened after seq 0: only the one the server wrote at create time is the declaration', () => {
    const later: IncidentEvent = { ...declared, seq: 4, payload: { title: 'Renamed', severity: 'sev1', displayName: 'Dana' } };
    expect(filterChatEvents([declared, later], 'all').map((e) => e.seq)).toEqual([0]);
  });

  it('keeps both out of a sub-investigation tab: they belong to the whole room', () => {
    expect(filterChatEvents([declared, severity], 'u-dana')).toEqual([]);
  });
});

describe('widgetTitlesBySeq', () => {
  it('maps each edge.widget seq to its title, skipping untitled ones and other types', () => {
    const m = widgetTitlesBySeq([
      { seq: 3, type: 'edge.widget', payload: { title: ' p99 latency ' } },
      { seq: 4, type: 'edge.widget', payload: { title: '' } },
      { seq: 5, type: 'agent.widget.executed', payload: { title: 'not an edge widget' } },
    ]);
    expect([...m.entries()]).toEqual([[3, 'p99 latency']]);
  });
});

describe('follow-up events (jira-follow-ups)', () => {
  const TYPES = [
    'followup.created',
    'followup.updated',
    'followup.candidate.dismissed',
    'followup.linked',
    'followup.external_status',
    'followup.external_unavailable',
  ];

  it('all six reach the main feed', () => {
    const events: IncidentEvent[] = TYPES.map((type, i) => ({ seq: i, type, payload: {} }));
    expect(filterChatEvents(events, 'all').map((e) => e.type)).toEqual(TYPES);
  });

  it('they belong to the whole room, not to a sub-investigation tab', () => {
    const events: IncidentEvent[] = TYPES.map((type, i) => ({ seq: i, type, payload: {} }));
    expect(filterChatEvents(events, 'u-dana')).toEqual([]);
  });

  it('followUpTextsById keeps the latest description per follow-up', () => {
    const m = followUpTextsById([
      { seq: 1, type: 'followup.created', payload: { followUpId: 'f1', description: 'first' } },
      { seq: 2, type: 'followup.updated', payload: { followUpId: 'f1', description: 'second' } },
      { seq: 3, type: 'followup.updated', payload: { followUpId: 'f1', status: 'done' } },
    ]);
    expect([...m.entries()]).toEqual([['f1', 'second']]);
  });
});
