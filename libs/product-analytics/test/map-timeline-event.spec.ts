// map-timeline-event.spec.ts — feature 102, research R1.
//
// The entire war-room analytics story is this fold, so this is where it is
// proven. No bus, no database, no clock, no mocks: the fold is pure, which is
// the property that makes it worth having.
import { mapTimelineEvent, type TimelineEventLike } from '../src/map-timeline-event';

const CTX = { isDemo: false, incidentOpenedAt: '2026-08-11T10:00:00.000Z' };

function ev(over: Partial<TimelineEventLike>): TimelineEventLike {
  return { type: 'chat.message', actorType: 'human', actorId: 'user-1', ...over };
}

describe('mapTimelineEvent', () => {
  describe('chat.message', () => {
    it('records a person posting, and attributes it to them', () => {
      const out = mapTimelineEvent(ev({}), CTX);
      expect(out).toEqual({
        event: 'warroom.message_posted',
        props: { author_kind: 'human', is_demo: false },
        userId: 'user-1',
      });
    });

    it('records an agent posting, attributed to nobody', () => {
      // An agent's actorId is an agent instance, not a person. Treating it as
      // one would invent analytics "people" who are software.
      const out = mapTimelineEvent(ev({ actorType: 'agent', actorId: 'diagnosis-agent' }), CTX);
      expect(out?.props).toEqual({ author_kind: 'agent', is_demo: false });
      expect(out?.userId).toBeNull();
    });

    it('treats any other actor kind as the system', () => {
      const out = mapTimelineEvent(ev({ actorType: 'service', actorId: 'core-api' }), CTX);
      expect(out?.props).toMatchObject({ author_kind: 'system' });
      expect(out?.userId).toBeNull();
    });

    it('never carries the message text', () => {
      const out = mapTimelineEvent(ev({ payload: { text: 'the database is on fire' } }), CTX);
      expect(JSON.stringify(out)).not.toContain('fire');
    });
  });

  it('records an agent finding without its content', () => {
    const out = mapTimelineEvent(
      ev({ type: 'agent.finding', actorType: 'agent', payload: { text: 'secret', resource: 'x' } }),
      CTX,
    );
    expect(out).toEqual({ event: 'agent.finding_posted', props: { is_demo: false }, userId: null });
    expect(JSON.stringify(out)).not.toContain('secret');
  });

  it('records a widget render', () => {
    const out = mapTimelineEvent(ev({ type: 'agent.widget.rendered', actorType: 'agent' }), CTX);
    expect(out?.event).toBe('widget.rendered');
  });

  describe('edge.participant.joined (2026-08-17, activation instrumentation)', () => {
    it("records a member's edge agent joining, attributed to the operating person", () => {
      const out = mapTimelineEvent(
        ev({ type: 'edge.participant.joined', actorType: 'human', actorId: 'user-7' }),
        CTX,
      );
      expect(out).toEqual({
        event: 'edge_agent.joined',
        props: { is_demo: false },
        userId: 'user-7',
      });
    });

    it('carries the demo flag through', () => {
      const out = mapTimelineEvent(
        ev({ type: 'edge.participant.joined', actorType: 'human' }),
        { ...CTX, isDemo: true },
      );
      expect(out?.props).toEqual({ is_demo: true });
    });

    it('never carries the display name or label from the join payload', () => {
      const out = mapTimelineEvent(
        ev({
          type: 'edge.participant.joined',
          actorType: 'human',
          payload: { displayName: 'Ada Lovelace', edgeAgentLabel: 'adas-laptop', kind: 'member' },
        }),
        CTX,
      );
      expect(JSON.stringify(out)).not.toContain('Ada');
      expect(JSON.stringify(out)).not.toContain('laptop');
    });
  });

  describe('status.changed', () => {
    it('records a resolution with a banded duration', () => {
      const out = mapTimelineEvent(
        ev({
          type: 'status.changed',
          payload: { status: 'resolved' },
          occurredAt: '2026-08-11T12:00:00.000Z',
        }),
        CTX,
      );
      expect(out).toEqual({
        event: 'incident.resolved',
        props: { duration_band: 'under_4h', is_demo: false },
        userId: 'user-1',
      });
    });

    it('ignores a status change that does not end the incident', () => {
      const out = mapTimelineEvent(
        ev({ type: 'status.changed', payload: { status: 'investigating' } }),
        CTX,
      );
      expect(out).toBeNull();
    });

    // A wrong band is worse than a missing event, because it looks like data.
    it('skips a resolution when the open time is unknown', () => {
      const out = mapTimelineEvent(
        ev({ type: 'status.changed', payload: { status: 'resolved' }, occurredAt: 'x' }),
        { isDemo: false },
      );
      expect(out).toBeNull();
    });

    it('skips a resolution when the event has no timestamp', () => {
      const out = mapTimelineEvent(
        ev({ type: 'status.changed', payload: { status: 'resolved' } }),
        CTX,
      );
      expect(out).toBeNull();
    });
  });

  it('marks synthetic incidents so real usage can be counted separately', () => {
    const out = mapTimelineEvent(ev({}), { ...CTX, isDemo: true });
    expect(out?.props).toMatchObject({ is_demo: true });
  });

  // Most of the timeline is not interesting to analytics. This is the normal
  // case, not an error case.
  it.each([
    'agent.run.started',
    'agent.query',
    'agent.hypothesis.raised',
    'agent.widget.codegen',
    'demo.marked',
    'artifact.shared',
    'voice.segment',
  ])('ignores %s', (type) => {
    expect(mapTimelineEvent(ev({ type }), CTX)).toBeNull();
  });

  // Feature 20260921-101054 (research R3 item 9): the twelve new timeline
  // types each map, and none of them leaks the words a human or agent wrote.
  describe('war-room chat context', () => {
    const human = (type: string, payload: Record<string, unknown>) => ev({ type, actorType: 'human', actorId: 'user-9', payload });
    const agent = (type: string, payload: Record<string, unknown>) => ev({ type, actorType: 'agent', actorId: 'diagnosis-agent', payload });

    it('an attachment carries only its closed kind, attributed to the person who pinned it', () => {
      const out = mapTimelineEvent(human('context.attached', { kind: 'repo', ref: { owner: 'secret-org', repo: 'secret-repo' }, label: 'secret-org/secret-repo', displayName: 'Ada' }), CTX);
      expect(out).toEqual({ event: 'warroom.context_attached', props: { kind: 'repo', is_demo: false }, userId: 'user-9' });
      expect(JSON.stringify(out)).not.toContain('secret');
      expect(JSON.stringify(out)).not.toContain('Ada');
    });

    it('a kind outside the vocabulary is normalized to unknown, never passed through', () => {
      const out = mapTimelineEvent(human('context.attached', { kind: 'DROP TABLE', label: 'x' }), CTX);
      expect(out?.props).toEqual({ kind: 'unknown', is_demo: false });
    });

    it('a detach, a listening toggle and a mapping confirmation carry only the flag and the person', () => {
      expect(mapTimelineEvent(human('context.detached', { attachedSeq: 3 }), CTX)).toEqual({ event: 'warroom.context_detached', props: { is_demo: false }, userId: 'user-9' });
      expect(mapTimelineEvent(human('beacon.listening.changed', { listening: false }), CTX)).toEqual({ event: 'warroom.beacon_listening_changed', props: { listening: false, is_demo: false }, userId: 'user-9' });
      const confirmed = mapTimelineEvent(human('repo.mapping.confirmed', { service: 'core-api', owner: 'o', repo: 'r' }), CTX);
      expect(confirmed).toEqual({ event: 'repo.mapping_confirmed', props: { is_demo: false }, userId: 'user-9' });
      expect(JSON.stringify(confirmed)).not.toContain('core-api');
    });

    it('a steer records whether it came from chat, never the focus text', () => {
      const fromChat = mapTimelineEvent(human('steer.recorded', { focus: 'look at the payment gateway', sourceSeq: 12 }), CTX);
      expect(fromChat).toEqual({ event: 'warroom.beacon_steered', props: { from_chat: true, is_demo: false }, userId: 'user-9' });
      expect(JSON.stringify(fromChat)).not.toContain('payment');
      expect(mapTimelineEvent(human('steer.recorded', { focus: 'x' }), CTX)?.props).toEqual({ from_chat: false, is_demo: false });
    });

    it('a reaction carries its closed kind and whether it was removed', () => {
      expect(mapTimelineEvent(human('chat.reaction', { targetSeq: 4, kind: 'on_it' }), CTX)).toEqual({ event: 'warroom.reaction_set', props: { kind: 'on_it', removed: false, is_demo: false }, userId: 'user-9' });
      expect(mapTimelineEvent(human('chat.reaction', { targetSeq: 4, kind: 'pin', remove: true }), CTX)?.props).toEqual({ kind: 'pin', removed: true, is_demo: false });
      expect(mapTimelineEvent(human('chat.reaction', { targetSeq: 4, kind: 'thumbs' }), CTX)?.props).toMatchObject({ kind: 'unknown' });
    });

    it('a run step is counted and attributed to nobody, without its text', () => {
      const out = mapTimelineEvent(agent('agent.step', { text: 'querying cloudwatch for secret-host', runSeq: 1 }), CTX);
      expect(out).toEqual({ event: 'agent.step_posted', props: { is_demo: false }, userId: null });
      expect(JSON.stringify(out)).not.toContain('secret-host');
    });

    it('a memory proposal carries the fact count and origin; a decision carries its outcome and whether it expires', () => {
      const proposed = mapTimelineEvent(
        agent('memory.proposed', { origin: 'agent', facts: [{ key: 'f1', title: 'secret fact', summary: 's', subjectType: 'service', subjectKey: 'k', sourceClaimRefs: [] }, { key: 'f2', title: 't2', summary: 's', subjectType: 'other', subjectKey: 'k', sourceClaimRefs: [] }] }),
        CTX,
      );
      expect(proposed).toEqual({ event: 'memory.proposed', props: { fact_count: 2, origin: 'agent', is_demo: false }, userId: null });
      expect(JSON.stringify(proposed)).not.toContain('secret fact');
      expect(mapTimelineEvent(ev({ type: 'memory.proposed', actorType: 'system', actorId: 'core-api', payload: { origin: 'resolution', facts: [] } }), CTX)?.props).toEqual({ fact_count: 0, origin: 'resolution', is_demo: false });

      const decided = mapTimelineEvent(human('memory.proposal.decided', { proposedSeq: 7, factKey: 'f1', decision: 'edited', edited: { title: 'secret edit' }, expiresAt: '2026-12-01T00:00:00Z' }), CTX);
      expect(decided).toEqual({ event: 'memory.proposal_decided', props: { decision: 'edited', with_expiry: true, is_demo: false }, userId: 'user-9' });
      expect(JSON.stringify(decided)).not.toContain('secret edit');
      expect(mapTimelineEvent(human('memory.proposal.decided', { proposedSeq: 7, factKey: 'f1', decision: 'rejected' }), CTX)?.props).toEqual({ decision: 'rejected', with_expiry: false, is_demo: false });
    });

    it('a related-incident suggestion carries only the candidate count; a judgment carries only the verdict', () => {
      const suggested = mapTimelineEvent(ev({ type: 'related.suggested', actorType: 'system', actorId: 'core-api', payload: { candidates: [{ incidentId: 'i1', displayId: 'INC-1', title: 'secret title', score: 0.9, entryIds: [] }] } }), CTX);
      expect(suggested).toEqual({ event: 'related.suggested', props: { candidate_count: 1, is_demo: false }, userId: null });
      expect(JSON.stringify(suggested)).not.toContain('secret title');
      expect(mapTimelineEvent(human('related.judged', { suggestedSeq: 3, incidentId: 'i1', verdict: 'not_related' }), CTX)).toEqual({ event: 'related.judged', props: { verdict: 'not_related', is_demo: false }, userId: 'user-9' });
    });

    it('what the memory learned carries counts and who drafted it, never a lesson title', () => {
      const out = mapTimelineEvent(
        ev({ type: 'memory.learned', actorType: 'system', actorId: 'system:learning', payload: { closeSeq: 9, reviewId: 'r1', generatedBy: 'model', lessons: [{ entryId: 'e1', title: 'secret lesson', lens: 'stability', outcome: 'new' }], architecture: { elements: 1, relationships: 0 }, improvements: 2 } }),
        CTX,
      );
      expect(out).toEqual({ event: 'memory.learned', props: { lesson_count: 1, improvement_count: 2, generated_by: 'model', is_demo: false }, userId: null });
      expect(JSON.stringify(out)).not.toContain('secret lesson');
      expect(mapTimelineEvent(ev({ type: 'memory.learned', actorType: 'system', actorId: 'system:learning', payload: { generatedBy: 'a person' } }), CTX)?.props).toEqual({ lesson_count: 0, improvement_count: 0, generated_by: 'unknown', is_demo: false });
    });

    it('a change card carries counts and the closed mapping status, never a commit message or a repo', () => {
      const out = mapTimelineEvent(
        ev({ type: 'changes.observed', actorType: 'system', actorId: 'core-api', payload: { repo: { owner: 'secret-org', repo: 'r' }, window: { since: 'a', until: 'b' }, commits: [{ sha: '1', message: 'secret message', url: 'u', at: 't' }], pulls: [], mappingStatus: 'pending-confirmation' } }),
        CTX,
      );
      expect(out).toEqual({ event: 'changes.observed', props: { commit_count: 1, pull_count: 0, mapping_status: 'pending-confirmation', is_demo: false }, userId: null });
      expect(JSON.stringify(out)).not.toContain('secret');
    });

    it.each(['context.attached', 'context.detached', 'steer.recorded', 'beacon.listening.changed', 'chat.reaction', 'agent.step', 'memory.proposed', 'memory.proposal.decided', 'related.suggested', 'related.judged', 'changes.observed', 'repo.mapping.confirmed', 'memory.learned'])(
      '%s is mapped (never dropped) and carries the demo flag',
      (type) => {
        const out = mapTimelineEvent(ev({ type, payload: {} }), { ...CTX, isDemo: true });
        expect(out).not.toBeNull();
        expect(out?.props).toMatchObject({ is_demo: true });
      },
    );
  });

  it('is pure: the same input always yields the same output', () => {
    const e = ev({
      type: 'status.changed',
      payload: { status: 'closed' },
      occurredAt: '2026-08-11T10:05:00.000Z',
    });
    expect(mapTimelineEvent(e, CTX)).toEqual(mapTimelineEvent(e, CTX));
  });
});
