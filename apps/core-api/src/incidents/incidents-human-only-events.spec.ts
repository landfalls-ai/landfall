// incidents-human-only-events.spec.ts — feature 20260817-095429 (war-room
// review fixes), FR-010: resolution / pin / applied-externally are HUMAN
// decisions (Constitution Principle V). An edge- or guest-scoped principal can
// legitimately reach `POST /o/:slug/incidents/:id/events` for its own incident,
// so "no MCP tool exposes it" is not a guarantee — the controller must refuse
// the human-only event types from that principal, and pass every other type
// through unchanged. Same principal-keyed construction as
// incidents-edge-timeline.spec.ts.
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AGENT_ONLY_EVENT_TYPES, HUMAN_ONLY_EVENT_TYPES, SERVER_ONLY_EVENT_TYPES } from '@landfall/contracts';
import { IncidentsController } from './incidents.controller';
import type { IncidentsService } from './incidents.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { SessionRequest, SessionUser } from '../onboarding/session-auth.guard';

const SLUG = 'acme';
const INCIDENT = 'i-1';

const webSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member' };
const edgeSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member', edge: { slug: SLUG, incidentId: INCIDENT } };
const reqAs = (user: SessionUser): SessionRequest => ({ headers: {}, user });

/**
 * A payload that satisfies each type's published schema where one exists
 * (specs/20260921-101054-war-room-chat-context, T012). The pre-existing
 * human-only types have no payload schema at this boundary, so any object
 * passes for them, same as before.
 */
function validPayload(type: string): Record<string, unknown> {
  switch (type) {
    case 'context.attached': return { kind: 'repo', ref: { owner: 'landfalls-ai', repo: 'landfall' } };
    case 'context.detached': return { attachedSeq: 3 };
    case 'steer.recorded': return { focus: 'the origin rollback' };
    case 'beacon.listening.changed': return { listening: false };
    case 'chat.reaction': return { targetSeq: 2, kind: 'on_it' };
    case 'memory.proposal.decided': return { proposedSeq: 5, factKey: 'f1', decision: 'accepted' };
    case 'related.judged': return { suggestedSeq: 6, incidentId: 'i-2', verdict: 'related' };
    case 'repo.mapping.confirmed': return { service: 'core-api', owner: 'landfalls-ai', repo: 'landfall' };
    // specs/20260921-190000-shared-canvas-wall
    case 'canvas.layout.saved': return { scope: 'shared', layout: { v: 1, order: [], size: {} } };
    // 2026-09-28: suggestions applied externally
    case 'remediation.applied-externally': return { sourceSeq: 4, action: 'rolled back from the deploy console' };
    // 2026-09-28 (room copy and declare)
    case 'severity.changed': return { severity: 'sev2', previous: 'sev3' };
    case 'incident.opened': return { title: 'Checkout errors', severity: 'sev2' };
    default: return { status: 'resolved' };
  }
}

function build() {
  const incidents = {
    appendEvent: jest.fn(async (_s: string, _i: string, dto: unknown) => ({ seq: 1, ...(dto as object) })),
  } as unknown as IncidentsService;
  const gate = { effectiveGate: jest.fn() } as unknown as AdmissionGateService;
  const moduleRef = { get: () => { throw new Error('no EdgeModule in this test container'); } } as never;
  return { controller: new IncidentsController(incidents, gate, moduleRef), incidents };
}

describe('POST events: human-only event types', () => {
  it.each(HUMAN_ONLY_EVENT_TYPES)('%s from an edge/guest principal is refused with 403', async (type) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: {} }, reqAs(edgeSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  // `context.attached`/`context.detached` are excluded here: PR review
  // (specs/20260921-101054-war-room-chat-context) refuses BOTH of them on
  // this generic route for every principal — see the dedicated describe
  // block below — so they never "pass through" even for a member.
  it.each(HUMAN_ONLY_EVENT_TYPES.filter((t) => t !== 'context.attached' && t !== 'context.detached' && t !== 'cluster.uninvolved'))(
    '%s from a member session passes through',
    async (type) => {
      const { controller, incidents } = build();
      await controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: validPayload(type) }, reqAs(webSession));
      expect(incidents.appendEvent).toHaveBeenCalledWith(SLUG, INCIDENT, expect.objectContaining({ type }), 'u-dana');
    },
  );

  // specs/20260921-101054-war-room-chat-context (T002/T012): the 403 fires
  // BEFORE payload validation, so an edge principal learns nothing about the
  // schema of an event it may not append — and a member sending a malformed
  // room-context event gets the 400, not a silent append.
  it('an edge principal sending a malformed human-only room event still gets the 403, not a 400', async () => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'chat.reaction', expectedSeq: 1, payload: { kind: 'nope' } }, reqAs(edgeSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
  it('a member sending a malformed human-only room event gets a 400', async () => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'chat.reaction', expectedSeq: 1, payload: { kind: 'nope' } }, reqAs(webSession)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  // 2026-09-28: the record that a suggestion was applied outside Landfall has a
  // published payload schema too, so a record naming no suggestion is a 400
  // here and never reaches the service.
  it.each([
    [{ note: 'no source' }],
    [{ sourceSeq: -1, action: 'x' }],
    [{ sourceSeq: 3, action: '   ' }],
  ])('a member recording remediation.applied-externally with %j gets a 400', async (payload) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'remediation.applied-externally', expectedSeq: 1, payload }, reqAs(webSession)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  // 2026-09-28 (room copy and declare): severity.changed is the header's
  // severity control; a value outside sev1..sev4 is a 400, not a chip nobody
  // can read.
  it('a member setting a severity outside sev1..sev4 gets a 400', async () => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'severity.changed', expectedSeq: 1, payload: { severity: 'critical' } }, reqAs(webSession)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  it('an edge principal can still post an ordinary event (chat.message)', async () => {
    const { controller, incidents } = build();
    await controller.appendEvent(SLUG, INCIDENT, { type: 'chat.message', expectedSeq: 1, payload: { text: 'hi' } }, reqAs(edgeSession));
    expect(incidents.appendEvent).toHaveBeenCalledTimes(1);
  });
});

// PR review (specs/20260921-101054-war-room-chat-context): the mirror of the
// human-only check above — `agent.step` (AGENT_ONLY_EVENT_TYPES) is refused
// from a plain member session, so a member cannot post a fabricated
// narration row indistinguishable from Beacon's. An edge/guest-scoped
// principal is NOT refused — that is the one shape a real agent process
// reaches this route as (incidents-room-events.spec.ts already exercises the
// schema validation on that path).
describe('POST events: agent-only event types', () => {
  it.each(AGENT_ONLY_EVENT_TYPES)('%s from a member session is refused with 403', async (type) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: { text: 'narration', runSeq: 0 } }, reqAs(webSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  it.each(AGENT_ONLY_EVENT_TYPES)('%s from an edge/guest principal passes through', async (type) => {
    const { controller, incidents } = build();
    await controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: { text: 'narration', runSeq: 0 } }, reqAs(edgeSession));
    expect(incidents.appendEvent).toHaveBeenCalledWith(SLUG, INCIDENT, expect.objectContaining({ type }), 'u-dana');
  });

  it('the 403 fires before payload validation, same as the human-only check', async () => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'agent.step', expectedSeq: 1, payload: { text: '' } }, reqAs(webSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
});

// PR review: `context.attached`/`context.detached` posted through this
// generic route only get their payload SHAPE validated, bypassing
// `RoomContextService.attach`/`detach`'s existence and authorization checks
// — refused on this route for every principal, pointing at the dedicated
// `POST/DELETE …/context/attachments` route instead.
describe('POST events: context.attached / context.detached are refused on the generic route', () => {
  it.each(['context.attached', 'context.detached'] as const)(
    '%s from a member session is a 400 naming the dedicated route',
    async (type) => {
      const { controller, incidents } = build();
      let caught: unknown;
      try {
        await controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: validPayload(type) }, reqAs(webSession));
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      const body = (caught as BadRequestException).getResponse() as { message: string };
      expect(body.message).toMatch(/context\/attachments/);
      expect(incidents.appendEvent).not.toHaveBeenCalled();
    },
  );

  it.each(['context.attached', 'context.detached'] as const)('%s from an edge principal is still the human-only 403, not the 400', async (type) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: validPayload(type) }, reqAs(edgeSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
});

// specs/20261003-020000-k8s-cluster-agent (S9): taking a cluster out of the
// investigation goes through its own route, which checks the room has it.
describe('POST events: cluster.uninvolved is refused on the generic route', () => {
  it('from a member session is a 400 naming the dedicated route', async () => {
    const { controller, incidents } = build();
    let caught: unknown;
    try {
      await controller.appendEvent(
        SLUG,
        INCIDENT,
        { type: 'cluster.uninvolved', expectedSeq: 1, payload: { connectionId: 'prod-eu' } },
        reqAs(webSession),
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect(((caught as BadRequestException).getResponse() as { message: string }).message).toMatch(/clusters\/:connectionId\/uninvolve/);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  it('from an edge principal is the human-only 403', async () => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'cluster.uninvolved', expectedSeq: 1, payload: { connectionId: 'prod-eu' } }, reqAs(edgeSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
});

// 2026-09-28 (room copy and declare), PR review: an agent could append an
// `incident.opened` through this route and set the severity of record under a
// declarer name it typed itself. It is human-only now (the it.each above
// covers the 403); this pins the exact shape the review described.
describe('POST events: an agent cannot declare, or re-declare, an incident', () => {
  it('an edge principal posting incident.opened with a severity and a name is refused before anything is appended', async () => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(
        SLUG,
        INCIDENT,
        { type: 'incident.opened', expectedSeq: 1, payload: { severity: 'sev1', displayName: 'Dana', title: 'Declared by an agent' } },
        reqAs(edgeSession),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
});

// 2026-09-28 (room copy and declare), PR review: the alert that opened a room
// and the severity it proposed are Landfall's own record. The trigger paths
// append them in-process; this route refuses them for every principal, so
// nobody can post an alert or a proposal the header would then attribute to
// "the Datadog alert that opened this room".
describe('POST events: server-only event types are refused for every principal', () => {
  it.each(SERVER_ONLY_EVENT_TYPES)('%s from a member session is a 403', async (type) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: { severity: 'sev1', source: 'datadog' } }, reqAs(webSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });

  it.each(SERVER_ONLY_EVENT_TYPES)('%s from an edge/guest principal is a 403', async (type) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: { severity: 'sev1', basis: 'agent says so' } }, reqAs(edgeSession)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
});
