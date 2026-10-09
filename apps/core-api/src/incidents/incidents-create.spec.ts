// incidents-create.spec.ts — 2026-09-28 (room copy and declare). The web's
// Declare dialog sends `{ title, severity?, description? }` to
// `POST /o/:slug/incidents`; the controller validates it with the published
// contract and hands it to `IncidentsService.create` as a hand-declared
// ('manual') incident created by the session's own user. An empty body keeps
// creating an untitled incident, exactly as before.
import { BadRequestException } from '@nestjs/common';
import { CreateIncidentSchema } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { IncidentsController } from './incidents.controller';
import type { IncidentsService } from './incidents.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { SessionRequest } from '../onboarding/session-auth.guard';

const req = { headers: {}, user: { sub: 'u-dana', email: 'dana@acme.test', kind: 'member' } } as unknown as SessionRequest;

function build() {
  const incidents = {
    create: jest.fn(async () => ({ id: 'i-1' })),
  } as unknown as IncidentsService;
  const gate = {} as AdmissionGateService;
  const moduleRef = { get: () => undefined } as never;
  return { controller: new IncidentsController(incidents, gate, moduleRef), incidents };
}

describe('POST /o/:slug/incidents (declare)', () => {
  it('declares as the session user, manual source, with what the person entered', async () => {
    const { controller, incidents } = build();
    const body = { title: 'Checkout errors', severity: 'sev2' as const, description: '5xx on /pay' };
    await controller.create('acme', req, body);
    expect(incidents.create).toHaveBeenCalledWith('acme', 'u-dana', undefined, 'manual', body);
  });

  it('an empty body still creates an (untitled) incident', async () => {
    const { controller, incidents } = build();
    await controller.create('acme', req);
    expect(incidents.create).toHaveBeenCalledWith('acme', 'u-dana', undefined, 'manual', {});
  });

  it('the body pipe accepts no body and refuses a blank title or an unknown severity', () => {
    const pipe = new ZodValidationPipe(CreateIncidentSchema);
    expect(pipe.transform(undefined)).toEqual({});
    expect(pipe.transform({ title: ' Checkout errors ' })).toEqual({ title: 'Checkout errors' });
    expect(() => pipe.transform({ title: '   ' })).toThrow(BadRequestException);
    expect(() => pipe.transform({ title: 'x', severity: 'P1' })).toThrow(BadRequestException);
  });
});
