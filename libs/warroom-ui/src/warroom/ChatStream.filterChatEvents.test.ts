// ChatStream.filterChatEvents.spec.ts — feature 20260818-202035 (US3, T017/T021).
// Pure-function coverage (no React, no jsdom — matches this codebase's own
// established convention for non-interactive logic, e.g. answers.ts's own
// test suite) of the widened sub-tab filter: a directed question asked from
// within a sub-investigation, and Beacon's real reply to it, must both now
// render there — confirmed by the senior review that NEITHER did before this
// feature (only isEdge/isRemediation rows were admitted to a non-'all' tab).
import { collapseAutoReplyFailures, filterChatEvents, foldedRunSeqs, isAutoReplyRun } from './ChatStream';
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
