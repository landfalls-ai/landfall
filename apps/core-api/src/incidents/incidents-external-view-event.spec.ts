// incidents-external-view-event.spec.ts — `external.view.linked`: a link from the room to a
// view of the incident elsewhere, posted through the ordinary append route by any principal
// that can append (a member, an API key, an agent), its payload validated at the boundary.
import { BadRequestException } from '@nestjs/common';
import { HUMAN_ONLY_EVENT_TYPES, SERVER_ONLY_EVENT_TYPES, AGENT_ONLY_EVENT_TYPES } from '@landfall/contracts';
import { IncidentsController } from './incidents.controller';
import type { IncidentsService } from './incidents.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { SessionRequest, SessionUser } from '../onboarding/session-auth.guard';

const SLUG = 'acme';
const INCIDENT = 'i-1';
const member: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member' };
const apiKey: SessionUser = { sub: 'u-bot', email: 'bot@acme.test', kind: 'member', issuer: 'api-key', apiKeyId: 'k-1' };
const agent: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member', edge: { slug: SLUG, incidentId: INCIDENT } };
const reqAs = (user: SessionUser): SessionRequest => ({ headers: {}, user });

function build() {
  const incidents = {
    appendEvent: jest.fn(async (_s: string, _i: string, dto: unknown) => ({ seq: 1, ...(dto as object) })),
  } as unknown as IncidentsService;
  const gate = { effectiveGate: jest.fn() } as unknown as AdmissionGateService;
  const moduleRef = { get: () => { throw new Error('unused'); } } as never;
  return { controller: new IncidentsController(incidents, gate, moduleRef), incidents };
}

const VIEW = { url: 'https://obs.example.com/views/v_1', label: 'Error patterns, last hour', source: 'Observability' };

describe('POST events: external.view.linked', () => {
  it('is an open type: not human-only, agent-only or server-only', () => {
    expect(HUMAN_ONLY_EVENT_TYPES as readonly string[]).not.toContain('external.view.linked');
    expect(AGENT_ONLY_EVENT_TYPES as readonly string[]).not.toContain('external.view.linked');
    expect(SERVER_ONLY_EVENT_TYPES as readonly string[]).not.toContain('external.view.linked');
  });

  it.each([
    ['a member', member],
    ['an API key', apiKey],
    ['an agent', agent],
  ])('from %s passes through', async (_who, user) => {
    const { controller, incidents } = build();
    await controller.appendEvent(SLUG, INCIDENT, { type: 'external.view.linked', expectedSeq: 3, payload: VIEW }, reqAs(user));
    expect(incidents.appendEvent).toHaveBeenCalledWith(
      SLUG,
      INCIDENT,
      expect.objectContaining({ type: 'external.view.linked', payload: VIEW }),
      user.sub,
    );
  });

  it.each([
    ['a non-web URL', { url: 'javascript:alert(1)', label: 'x' }],
    ['a relative URL', { url: '/views/v_1', label: 'x' }],
    ['no label', { url: 'https://obs.example.com/v' }],
    ['an empty label', { url: 'https://obs.example.com/v', label: '   ' }],
    ['a label over 120 characters', { url: 'https://obs.example.com/v', label: 'x'.repeat(121) }],
  ])('refuses %s with a 400 and appends nothing', async (_what, payload) => {
    const { controller, incidents } = build();
    await expect(
      controller.appendEvent(SLUG, INCIDENT, { type: 'external.view.linked', expectedSeq: 3, payload }, reqAs(member)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
  });
});
