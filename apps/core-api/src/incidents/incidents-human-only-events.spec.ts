// incidents-human-only-events.spec.ts — feature 20260817-095429 (war-room
// review fixes), FR-010: resolution / pin / applied-externally are HUMAN
// decisions (Constitution Principle V). An edge- or guest-scoped principal can
// legitimately reach `POST /o/:slug/incidents/:id/events` for its own incident,
// so "no MCP tool exposes it" is not a guarantee — the controller must refuse
// the human-only event types from that principal, and pass every other type
// through unchanged. Same principal-keyed construction as
// incidents-edge-timeline.spec.ts.
import { ForbiddenException } from '@nestjs/common';
import { HUMAN_ONLY_EVENT_TYPES } from '@landfall/contracts';
import { IncidentsController } from './incidents.controller';
import type { IncidentsService } from './incidents.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { SessionRequest, SessionUser } from '../onboarding/session-auth.guard';

const SLUG = 'acme';
const INCIDENT = 'i-1';

const webSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member' };
const edgeSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member', edge: { slug: SLUG, incidentId: INCIDENT } };
const reqAs = (user: SessionUser): SessionRequest => ({ headers: {}, user });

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

  it.each(HUMAN_ONLY_EVENT_TYPES)('%s from a member session passes through', async (type) => {
    const { controller, incidents } = build();
    await controller.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 1, payload: { status: 'resolved' } }, reqAs(webSession));
    expect(incidents.appendEvent).toHaveBeenCalledWith(SLUG, INCIDENT, expect.objectContaining({ type }), 'u-dana');
  });

  it('an edge principal can still post an ordinary event (chat.message)', async () => {
    const { controller, incidents } = build();
    await controller.appendEvent(SLUG, INCIDENT, { type: 'chat.message', expectedSeq: 1, payload: { text: 'hi' } }, reqAs(edgeSession));
    expect(incidents.appendEvent).toHaveBeenCalledTimes(1);
  });
});
