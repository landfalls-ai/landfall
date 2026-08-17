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

  it('is pure: the same input always yields the same output', () => {
    const e = ev({
      type: 'status.changed',
      payload: { status: 'closed' },
      occurredAt: '2026-08-11T10:05:00.000Z',
    });
    expect(mapTimelineEvent(e, CTX)).toEqual(mapTimelineEvent(e, CTX));
  });
});
