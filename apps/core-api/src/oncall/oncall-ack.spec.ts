// oncall-ack.spec.ts — the room acknowledgement path in isolation (feature 055,
// T012). The Testcontainers suite (T014) proves it against a real Postgres; what
// belongs here is the part that is about ORDER and REFUSAL rather than storage:
// that a non-paged caller gets nothing appended, that the responder written to
// the timeline comes from the roster and never from the caller, that a second
// acknowledgement appends nothing, and that the loser of a concurrent race
// discovers the winner's event instead of writing a duplicate. The last one
// needs an append that fails on demand, which is awkward to arrange against a
// real database and trivial here.
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ONCALL_EVENT_TYPES } from '@landfall/oncall';
import type { CommsService } from '../comms/comms.service';
import type { EdgeShareService } from '../edge/edge-share.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { IntegrationsService } from '../integrations/integrations.service';
import { OnCallService } from './oncall.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
/** The responder as PagerDuty knows them — deliberately NOT the session subject. */
const RESPONDER = { responderId: 'PD7HQ2X', displayName: 'Dana Ops', email: 'dana@acme.example', role: 'primary' };
/** The same human as Landfall knows them: a session subject that shares nothing
 *  with the PagerDuty id, so correlation has to happen on the email. */
const DANA = { sub: '0199a0f0-0000-7000-8000-0000000000d1', email: 'dana@acme.example' };

interface FakeEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

function resolvedAt(lookupSeq: number): FakeEvent {
  return {
    seq: lookupSeq,
    type: ONCALL_EVENT_TYPES.resolved,
    payload: {
      lookupSeq,
      outcome: 'resolved',
      serviceRef: 'checkout',
      query: 'GET /oncalls?service_ids[]=checkout',
      responders: [RESPONDER],
      at: '2026-08-08T10:00:00.000Z',
    },
  };
}

function ackAt(seq: number, responderId: string, resolutionSeq: number): FakeEvent {
  return {
    seq,
    type: ONCALL_EVENT_TYPES.pageAcknowledged,
    payload: { responderId, resolutionSeq, channel: 'slack', at: '2026-08-08T10:01:00.000Z' },
  };
}

/**
 * An IncidentsService stand-in over an in-memory timeline. `appendEvent`
 * enforces the same optimistic-concurrency contract the real one does
 * (`expectedSeq` must be the next seq), and `failNextAppends` lets a test make
 * the first attempt lose the race.
 */
function fakeIncidents(initial: FakeEvent[]) {
  const timeline = [...initial];
  const appends: Array<{ type: string; payload: Record<string, unknown>; actor: string }> = [];
  let failNext = 0;
  let onConflict: (() => void) | undefined;

  const incidents = {
    async getTimeline() {
      return timeline.map((e) => ({ ...e, occurredAt: undefined }));
    },
    async appendEvent(_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) {
      if (failNext > 0) {
        failNext -= 1;
        onConflict?.(); // simulate the winner's write landing first
        throw new ConflictException('seq taken');
      }
      const next = timeline.length ? Math.max(...timeline.map((e) => e.seq)) + 1 : 0;
      if (dto.expectedSeq !== next) throw new ConflictException('seq taken');
      timeline.push({ seq: next, type: dto.type, payload: dto.payload });
      appends.push({ type: dto.type, payload: dto.payload, actor });
      return {} as never;
    },
  };

  return {
    service: incidents as unknown as IncidentsService,
    appends,
    timeline,
    /** Make the next N appends lose an OCC race, running `then` as they do. */
    loseRace(n: number, then?: () => void) {
      failNext = n;
      onConflict = then;
    },
  };
}

function serviceOver(fake: ReturnType<typeof fakeIncidents>): OnCallService {
  return new OnCallService(
    fake.service,
    undefined as unknown as IntegrationsService,
    undefined as unknown as CommsService,
    undefined as unknown as EdgeShareService,
  );
}

describe('OnCallService.ack (room path)', () => {
  it('appends exactly one acknowledgement for the current round', async () => {
    const fake = fakeIncidents([resolvedAt(4)]);

    const res = await serviceOver(fake).ack(SLUG, INCIDENT, DANA);

    expect(res).toEqual({
      responderId: RESPONDER.responderId,
      resolutionSeq: 4,
      channel: 'room',
      alreadyAcknowledged: false,
    });
    expect(fake.appends).toHaveLength(1);
    expect(fake.appends[0].type).toBe(ONCALL_EVENT_TYPES.pageAcknowledged);
    expect(fake.appends[0].payload).toMatchObject({
      // The ROSTER's responder id, not the caller's session subject — the event
      // must name the person PagerDuty paged, or escalation reads it as an ack
      // for someone it never paged.
      responderId: RESPONDER.responderId,
      resolutionSeq: 4,
      channel: 'room',
    });
    // Attributed to the human who clicked, not to the on-call service.
    expect(fake.appends[0].actor).toBe(DANA.sub);
  });

  it('is a no-op the second time, without erroring', async () => {
    const fake = fakeIncidents([resolvedAt(4)]);
    const svc = serviceOver(fake);

    await svc.ack(SLUG, INCIDENT, DANA);
    const second = await svc.ack(SLUG, INCIDENT, DANA);

    expect(second.alreadyAcknowledged).toBe(true);
    expect(fake.appends).toHaveLength(1);
  });

  it('treats an ack already recorded from Slack as answering this round', async () => {
    // FR-009/FR-010: the two surfaces converge on one durable fact — the channel
    // an ack arrived through is recorded, but is not part of its identity.
    const fake = fakeIncidents([resolvedAt(4), ackAt(5, RESPONDER.responderId, 4)]);

    const res = await serviceOver(fake).ack(SLUG, INCIDENT, DANA);

    expect(res.alreadyAcknowledged).toBe(true);
    expect(fake.appends).toHaveLength(0);
  });

  it('does not let a previous round’s acknowledgement answer the current page', async () => {
    // Round 4 was acked; round 9 re-paged. A stale ack must not suppress the
    // escalation the re-page exists to trigger (research.md R4, SC-004).
    const fake = fakeIncidents([resolvedAt(4), ackAt(5, RESPONDER.responderId, 4), resolvedAt(9)]);

    const res = await serviceOver(fake).ack(SLUG, INCIDENT, DANA);

    expect(res).toMatchObject({ resolutionSeq: 9, alreadyAcknowledged: false });
    expect(fake.appends).toHaveLength(1);
  });

  it('refuses a caller who is not on the current roster, appending nothing', async () => {
    const fake = fakeIncidents([resolvedAt(4)]);

    await expect(
      serviceOver(fake).ack(SLUG, INCIDENT, { sub: 'someone-else', email: 'bystander@acme.example' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fake.appends).toHaveLength(0);
  });

  it('refuses when nobody is on call at all', async () => {
    const fake = fakeIncidents([]);

    await expect(serviceOver(fake).ack(SLUG, INCIDENT, DANA)).rejects.toBeInstanceOf(ForbiddenException);
    expect(fake.appends).toHaveLength(0);
  });

  it('correlates on display name when the session carries no matching email', async () => {
    const fake = fakeIncidents([resolvedAt(4)]);

    const res = await serviceOver(fake).ack(SLUG, INCIDENT, {
      sub: 'u-1',
      email: 'personal@example.com',
      displayName: 'Dana Ops',
    });

    expect(res.alreadyAcknowledged).toBe(false);
    expect(fake.appends).toHaveLength(1);
  });

  it('reports already-acknowledged when it loses a race to the other surface', async () => {
    // Two replicas, one round: the Slack link lands first, the room button
    // collides on seq. The loser must re-read and find the winner's event, not
    // retry into a duplicate.
    const fake = fakeIncidents([resolvedAt(4)]);
    fake.loseRace(1, () => {
      fake.timeline.push(ackAt(5, RESPONDER.responderId, 4));
    });

    const res = await serviceOver(fake).ack(SLUG, INCIDENT, DANA);

    expect(res.alreadyAcknowledged).toBe(true);
    expect(fake.appends).toHaveLength(0);
    expect(fake.timeline.filter((e) => e.type === ONCALL_EVENT_TYPES.pageAcknowledged)).toHaveLength(1);
  });

  it('retries onto a fresh seq when it loses a race to an unrelated event', async () => {
    const fake = fakeIncidents([resolvedAt(4)]);
    fake.loseRace(1, () => {
      fake.timeline.push({ seq: 5, type: 'chat.message', payload: {} });
    });

    const res = await serviceOver(fake).ack(SLUG, INCIDENT, DANA);

    expect(res.alreadyAcknowledged).toBe(false);
    expect(fake.appends).toHaveLength(1);
  });
});

/** An `edge.participant.*` event carrying the identity presence correlates on. */
function presenceAt(seq: number, type: string, displayName: string): FakeEvent {
  return {
    seq,
    type,
    payload: { humanActorId: `human-${displayName}`, agentInstanceId: 'agent-1', displayName },
  };
}

describe('OnCallService.getJoinStates — acknowledgement (T015)', () => {
  it('reports `acknowledged` for a responder who acked the current round with no presence (FR-007)', async () => {
    const fake = fakeIncidents([resolvedAt(4), ackAt(5, RESPONDER.responderId, 4)]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ responderId: RESPONDER.responderId, join: 'acknowledged' });
  });

  it('excludes a STALE round’s ack — a re-paged responder is not-joined again (FR-005/SC-004)', async () => {
    // Acked round 4, then a re-page resolved a new roster at seq 6. The old ack is
    // still on the timeline (it is real history) but must not answer the new page.
    const fake = fakeIncidents([resolvedAt(4), ackAt(5, RESPONDER.responderId, 4), resolvedAt(6)]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items[0]).toMatchObject({ join: 'not-joined' });
  });

  it('counts an ack against the round the CURRENT roster names, not merely the newest ack', async () => {
    // Both rounds acked: only the current round's ack is what makes it count.
    const fake = fakeIncidents([
      resolvedAt(4),
      ackAt(5, RESPONDER.responderId, 4),
      resolvedAt(6),
      ackAt(7, RESPONDER.responderId, 6),
    ]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items[0]).toMatchObject({ join: 'acknowledged' });
  });

  it('ignores an ack naming a responder who is not on the current roster', async () => {
    const fake = fakeIncidents([resolvedAt(4), ackAt(5, 'PD-SOMEONE-ELSE', 4)]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ responderId: RESPONDER.responderId, join: 'not-joined' });
  });

  it('lets presence win over an acknowledgement (FR-008)', async () => {
    const fake = fakeIncidents([
      resolvedAt(4),
      ackAt(5, RESPONDER.responderId, 4),
      presenceAt(6, 'edge.participant.joined', RESPONDER.displayName),
    ]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items[0]).toMatchObject({ join: 'joined-present' });
  });

  it('does not downgrade a responder who acked and then LEFT to `acknowledged` (FR-008)', async () => {
    // "acknowledged" would read as "still on it"; they came and went, and the room
    // needs to see that.
    const fake = fakeIncidents([
      resolvedAt(4),
      ackAt(5, RESPONDER.responderId, 4),
      presenceAt(6, 'edge.participant.joined', RESPONDER.displayName),
      presenceAt(7, 'edge.participant.left', RESPONDER.displayName),
    ]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items[0]).toMatchObject({ join: 'joined-left' });
  });

  it('is unchanged from pre-055 when the timeline carries no acknowledgements', async () => {
    const fake = fakeIncidents([resolvedAt(4)]);

    const { items } = await serviceOver(fake).getJoinStates(SLUG, INCIDENT);

    expect(items[0]).toMatchObject({ join: 'not-joined' });
  });
});
