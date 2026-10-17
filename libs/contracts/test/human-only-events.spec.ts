// human-only-events.spec.ts — feature 20260817-095429: the ONE list of timeline
// event types that only a human member session may append. Both consumers
// (the controller's 403 and the service's displayName stamping) read this
// helper, so the list cannot drift between them.
import {
  FOLLOW_UP_EVENT_TYPE_NAMES,
  HUMAN_ONLY_EVENT_TYPES,
  isHumanOnlyEventType,
  isServerOnlyEventType,
  SERVER_ONLY_EVENT_TYPES,
} from '../src';

describe('HUMAN_ONLY_EVENT_TYPES', () => {
  it('names resolution, pin/unpin, applied-externally, stage advance, and the room-context decisions', () => {
    expect([...HUMAN_ONLY_EVENT_TYPES].sort()).toEqual(
      [
        'category.changed',
        'remediation.applied-externally',
        'stage.changed',
        'status.changed',
        'widget.pinned',
        'widget.unpinned',
        // specs/20260921-101054-war-room-chat-context (T002)
        'context.attached',
        'context.detached',
        'steer.recorded',
        'beacon.listening.changed',
        'chat.reaction',
        'memory.proposal.decided',
        'related.judged',
        'repo.mapping.confirmed',
        // specs/20260921-190000-shared-canvas-wall
        'canvas.layout.saved',
        // 2026-09-28 (room copy and declare): the severity of record, and
        // the declaration itself (PR review: an agent must not declare or
        // re-declare, and the declarer's name is the server's to stamp)
        'severity.changed',
        'incident.opened',
        // specs/20261003-020000-k8s-cluster-agent: taking a cluster out of the investigation
        'cluster.uninvolved',
      ].sort(),
    );
  });
  it('leaves the agent-authored room-context types (step, proposal, suggestion, card) open to any principal', () => {
    for (const t of ['agent.step', 'memory.proposed', 'related.suggested', 'changes.observed']) {
      expect(isHumanOnlyEventType(t)).toBe(false);
    }
  });
  it("keeps a trigger's severity PROPOSAL open to the system while the decision is human-only", () => {
    expect(isHumanOnlyEventType('severity.changed')).toBe(true);
    expect(isHumanOnlyEventType('severity.proposed')).toBe(false);
  });
  it('classifies types', () => {
    for (const t of HUMAN_ONLY_EVENT_TYPES) expect(isHumanOnlyEventType(t)).toBe(true);
    for (const t of ['chat.message', 'edge.finding', 'agent.query', 'status', '']) expect(isHumanOnlyEventType(t)).toBe(false);
  });
});

// 2026-09-28 (room copy and declare), PR review: the alert that opened a room
// and the severity it proposed are Landfall's own record, never a client's.
describe('SERVER_ONLY_EVENT_TYPES', () => {
  it("names the trigger's alert, its severity proposal, the two room markers and what the memory learned, and nothing else", () => {
    expect([...SERVER_ONLY_EVENT_TYPES].sort()).toEqual([
      // specs/20261017-103618-handoff-brief: the record of a catch-up brief
      'catchup.sent',
      // specs/20261003-020000-k8s-cluster-agent: only Landfall says a cluster is part of a room
      'cluster.involved',
      'demo.marked',
      // specs/20261017-120818-jira-follow-ups: follow-ups are written only by FollowUpsService
      'followup.candidate.dismissed',
      'followup.created',
      'followup.external_status',
      'followup.external_unavailable',
      'followup.linked',
      'followup.updated',
      'incident.triggered',
      'memory.learned',
      // specs/20261017-oncall-routing-autopage: only the AutoPageService records a routing decision
      'oncall.routing.decided',
      // specs/20261017-business-process-impact: a member's "this process is affected" report; the reporter
      // is stamped by the server, so no client may post one
      'process.impact_reported',
      'process.slo_burn_observed',
      'selfmon.marked',
      'severity.proposed',
    ]);
  });
  // specs/20261002-124029-practice-rooms (FR-029): only the product marks a room as
  // a demo (or as self-monitoring); a member or an agent posting one is refused.
  it('keeps the demo and self-monitoring markers out of every client hand', () => {
    expect(isServerOnlyEventType('demo.marked')).toBe(true);
    expect(isServerOnlyEventType('selfmon.marked')).toBe(true);
    expect(isHumanOnlyEventType('demo.marked')).toBe(false);
  });
  it('never overlaps the human-only list: a type is either a person\'s or the server\'s', () => {
    for (const t of SERVER_ONLY_EVENT_TYPES) expect(isHumanOnlyEventType(t)).toBe(false);
    for (const t of HUMAN_ONLY_EVENT_TYPES) expect(isServerOnlyEventType(t)).toBe(false);
  });
  it('keeps the catch-up record out of every client hand', () => {
    expect(isServerOnlyEventType('catchup.sent')).toBe(true);
    expect(isHumanOnlyEventType('catchup.sent')).toBe(false);
  });
  it('keeps the business-process impact report out of every client hand', () => {
    expect(isServerOnlyEventType('process.impact_reported')).toBe(true);
    expect(isServerOnlyEventType('process.slo_burn_observed')).toBe(true);
    expect(isHumanOnlyEventType('process.impact_reported')).toBe(false);
  });
  it('keeps every follow-up event out of every client hand', () => {
    for (const t of FOLLOW_UP_EVENT_TYPE_NAMES) {
      expect(isServerOnlyEventType(t)).toBe(true);
      expect(isHumanOnlyEventType(t)).toBe(false);
    }
  });
  it('leaves the declaration and the decision to people', () => {
    expect(isServerOnlyEventType('incident.opened')).toBe(false);
    expect(isServerOnlyEventType('severity.changed')).toBe(false);
    expect(isServerOnlyEventType('chat.message')).toBe(false);
  });
});
