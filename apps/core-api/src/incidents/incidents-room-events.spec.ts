// incidents-room-events.spec.ts — specs/20260921-101054-war-room-chat-context,
// T011 (backwards paging on `GET …/events`) and T012 (payload validation on
// `POST …/events` for the feature's new event types).
//
// Same hand-built construction as incidents-edge-timeline.spec.ts: a fake
// service, a gate that never enables, no EdgeModule. The paging cases run
// against BOTH principals because the contract says paging applies after the
// principal-keyed filter — an edge read must still fold flags/votes over the
// whole stream and only then take the newest page.
import { BadRequestException } from '@nestjs/common';
import { policyForKind, flaggedEvent, votedEvent, type ActorRef } from '@landfall/vetting';
import { TimelineQuerySchema, type TimelineEvent } from '@landfall/contracts';
import { IncidentsController } from './incidents.controller';
import type { IncidentsService } from './incidents.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { SessionRequest, SessionUser } from '../onboarding/session-auth.guard';

const SLUG = 'acme';
const INCIDENT = 'i-1';
const webSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member' };
const edgeSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member', edge: { slug: SLUG, incidentId: INCIDENT } };
const reqAs = (user: SessionUser): SessionRequest => ({ headers: {}, user });

const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const T = (m: number): string => new Date(Date.UTC(2026, 8, 21, 10, m, 0)).toISOString();

function chat(seq: number, text: string): TimelineEvent {
  return { seq, type: 'chat.message', actorType: 'human', actorId: 'u-ravi', payload: { text, humanActorId: 'u-ravi', displayName: 'Ravi IC', kind: 'member' } } as unknown as TimelineEvent;
}

/** seq 0..9 chat rows. */
function tenRows(): TimelineEvent[] {
  return Array.from({ length: 10 }, (_, i) => chat(i, `m${i}`));
}

function build(events: TimelineEvent[]) {
  const incidents = {
    getTimeline: jest.fn(async () => events),
    appendEvent: jest.fn(async (_s: string, _i: string, dto: unknown) => ({ seq: 1, ...(dto as object) })),
  } as unknown as IncidentsService;
  const gate = { effectiveGate: jest.fn(async () => ({ policy: policyForKind('incident'), gateEnabled: false })) } as unknown as AdmissionGateService;
  const moduleRef = { get: () => { throw new Error('no EdgeModule in this test container'); } } as never;
  return { controller: new IncidentsController(incidents, gate, moduleRef), incidents };
}

const seqs = (rows: TimelineEvent[]): number[] => rows.map((e) => e.seq!);

describe('GET …/events paging (T011)', () => {
  it('is byte-identical when neither limit nor beforeSeq is given', async () => {
    const events = tenRows();
    const { controller } = build(events);
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), {});
    expect(rows).toBe(events);
  });

  it('limit alone returns the newest rows, ascending', async () => {
    const { controller } = build(tenRows());
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { limit: 3 });
    expect(seqs(rows)).toEqual([7, 8, 9]);
  });

  it('limit + beforeSeq returns the newest rows strictly below the cursor', async () => {
    const { controller } = build(tenRows());
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { limit: 3, beforeSeq: 7 });
    expect(seqs(rows)).toEqual([4, 5, 6]);
  });

  it('beforeSeq alone caps the window without truncating it', async () => {
    const { controller } = build(tenRows());
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { beforeSeq: 4 });
    expect(seqs(rows)).toEqual([0, 1, 2, 3]);
  });

  it('a limit larger than the window returns the whole window', async () => {
    const { controller } = build(tenRows());
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { limit: 500, beforeSeq: 2 });
    expect(seqs(rows)).toEqual([0, 1]);
  });

  it('beforeSeq at or below the oldest row returns an empty page', async () => {
    const { controller } = build(tenRows());
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { limit: 5, beforeSeq: 0 });
    expect(rows).toEqual([]);
  });

  it('applies after the sinceSeq slice', async () => {
    const { controller } = build(tenRows());
    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { sinceSeq: '5', limit: 2 });
    expect(seqs(rows)).toEqual([8, 9]);
  });

  it('applies AFTER the edge principal filter, so a quarantined row never takes a slot in the page', async () => {
    // seq 0..9 chat; seq 2 is flagged + voted wrong by two members at seq 10..12.
    const events = tenRows();
    const wrongSeq = 2;
    events.push(
      { seq: 10, ...flaggedEvent({ targetSeq: wrongSeq, targetKind: 'chat.message', reason: 'wrong incident', actor: ravi }, T(1)) } as unknown as TimelineEvent,
      { seq: 11, ...votedEvent({ targetSeq: wrongSeq, stance: 'concur', actor: ravi }, T(2)) } as unknown as TimelineEvent,
      { seq: 12, ...votedEvent({ targetSeq: wrongSeq, stance: 'concur', actor: dana }, T(3)) } as unknown as TimelineEvent,
    );
    const { controller } = build(events);

    // A page whose window (< 5) contains the quarantined row: the edge principal
    // gets 3 rows that are all visible; the web session gets the raw 3.
    const edgeRows = await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession), { limit: 3, beforeSeq: 5 });
    const webRows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession), { limit: 3, beforeSeq: 5 });

    expect(seqs(webRows)).toEqual([2, 3, 4]);
    expect(seqs(edgeRows)).toEqual([1, 3, 4]);
    expect(edgeRows.some((e) => e.seq === wrongSeq)).toBe(false);
  });
});

describe('TimelineQuerySchema', () => {
  it('coerces limit and beforeSeq from query strings', () => {
    expect(TimelineQuerySchema.parse({ limit: '200', beforeSeq: '17', sinceSeq: '3' })).toEqual({ limit: 200, beforeSeq: 17, sinceSeq: '3' });
  });
  it.each([
    ['limit 0', { limit: '0' }],
    ['limit 501', { limit: '501' }],
    ['non-integer limit', { limit: '2.5' }],
    ['non-numeric limit', { limit: 'abc' }],
    ['negative beforeSeq', { beforeSeq: '-1' }],
    ['non-numeric beforeSeq', { beforeSeq: 'x' }],
  ])('refuses %s', (_name, query) => {
    expect(TimelineQuerySchema.safeParse(query).success).toBe(false);
  });
  it('keeps the pre-existing lenient params as opaque strings', () => {
    expect(TimelineQuerySchema.safeParse({ throughSeq: 'not-a-number' }).success).toBe(true);
  });
});

describe('POST …/events payload validation (T012)', () => {
  it('appends a well-formed new-type payload', async () => {
    const { controller, incidents } = build([]);
    await controller.appendEvent(SLUG, INCIDENT, { type: 'chat.reaction', expectedSeq: 1, payload: { targetSeq: 3, kind: 'confirmed' } }, reqAs(webSession));
    expect(incidents.appendEvent).toHaveBeenCalledWith(SLUG, INCIDENT, expect.objectContaining({ type: 'chat.reaction' }), 'u-dana');
  });

  it('refuses a malformed new-type payload with the zod issues, before the service is reached', async () => {
    const { controller, incidents } = build([]);
    let caught: unknown;
    try {
      await controller.appendEvent(SLUG, INCIDENT, { type: 'chat.reaction', expectedSeq: 1, payload: { targetSeq: 'three', kind: 'thumbs' } }, reqAs(webSession));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    const body = (caught as BadRequestException).getResponse() as { message: string; issues: Array<{ path: string; message: string }> };
    expect(body.message).toMatch(/chat\.reaction/);
    expect(body.issues.map((i) => i.path).sort()).toEqual(['kind', 'targetSeq']);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  it('validates agent-authored new types from any principal (agent.step from an edge session)', async () => {
    const { controller, incidents } = build([]);
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'agent.step', expectedSeq: 1, payload: { text: '' } }, reqAs(edgeSession)),
    ).rejects.toBeInstanceOf(BadRequestException);
    await controller.appendEvent(SLUG, INCIDENT, { type: 'agent.step', expectedSeq: 1, payload: { text: 'Querying error rate', runSeq: 0 } }, reqAs(edgeSession));
    expect(incidents.appendEvent).toHaveBeenCalledTimes(1);
  });

  it('leaves types without a published schema unchanged (chat.message with any shape, an unknown type)', async () => {
    const { controller, incidents } = build([]);
    await controller.appendEvent(SLUG, INCIDENT, { type: 'chat.message', expectedSeq: 1, payload: { text: 'hi', inReplyToSeq: 'not-validated-here' } }, reqAs(webSession));
    await controller.appendEvent(SLUG, INCIDENT, { type: 'something.custom', expectedSeq: 2, payload: { anything: true } }, reqAs(webSession));
    expect(incidents.appendEvent).toHaveBeenCalledTimes(2);
  });

  it('does not treat Object.prototype keys as schemas', async () => {
    const { controller, incidents } = build([]);
    await controller.appendEvent(SLUG, INCIDENT, { type: 'constructor', expectedSeq: 1, payload: {} }, reqAs(webSession));
    expect(incidents.appendEvent).toHaveBeenCalledTimes(1);
  });
});
