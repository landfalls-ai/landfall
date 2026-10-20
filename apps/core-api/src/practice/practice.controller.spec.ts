// practice.controller.spec.ts: Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The REST surface as `contracts/rest.md` describes it: when the feature is off for
// the organization, `status` answers `{ enabled: false }` and every other route is
// a 404; when it is on, each route hands the guard-resolved tenant and the session's
// own user to the service.
import { NotFoundException } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PoliciesGuard } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { PracticeController } from './practice.controller';
import type { PracticeRunsService } from './practice-runs.service';

const TENANT = '11111111-1111-4111-8111-111111111111';
const req = { headers: {}, user: { sub: 'user-1', email: 'dana@acme.test' } } as never;

function build(enabled: boolean) {
  const runs = {
    enabledFor: jest.fn(() => enabled),
    status: jest.fn(async () => (enabled ? { enabled: true, current: null } : { enabled: false })),
    catalog: jest.fn(() => ({ explanation: [], scenarios: [] })),
    start: jest.fn(async () => ({ id: 'run-1', state: 'preparing' })),
    get: jest.fn(async () => ({ id: 'run-1' })),
    byIncident: jest.fn(async () => ({ id: 'run-1' })),
    nextHint: jest.fn(async () => ({ id: 'run-1' })),
    end: jest.fn(async () => undefined),
  };
  return { controller: new PracticeController(runs as unknown as PracticeRunsService), runs };
}

describe('PracticeController routes', () => {
  const route = (method: keyof PracticeController) => {
    const handler = PracticeController.prototype[method] as unknown as object;
    return {
      path: Reflect.getMetadata(PATH_METADATA, handler) as string,
      method: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
      code: Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined,
    };
  };

  it('sit behind a session, organization membership and the read-only role check, like every member route', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PracticeController)).toEqual([SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard]);
    const metadata = Reflect.getMetadataKeys(PracticeController).map((key) => Reflect.getMetadata(key, PracticeController));
    expect(JSON.stringify(metadata)).toContain('"member"');
    expect(JSON.stringify(metadata)).toContain('"organization"');
  });

  it('are exactly the contract: paths, methods and status codes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PracticeController)).toBe('o/:slug/practice');
    expect(route('status')).toEqual({ path: 'status', method: RequestMethod.GET, code: undefined });
    expect(route('catalog')).toEqual({ path: 'catalog', method: RequestMethod.GET, code: undefined });
    expect(route('start')).toEqual({ path: 'runs', method: RequestMethod.POST, code: 201 });
    expect(route('get')).toEqual({ path: 'runs/:id', method: RequestMethod.GET, code: undefined });
    expect(route('byIncident')).toEqual({ path: 'runs/by-incident/:incidentId', method: RequestMethod.GET, code: undefined });
    expect(route('nextHint')).toEqual({ path: 'runs/:id/hints/next', method: RequestMethod.POST, code: 200 });
    expect(route('end')).toEqual({ path: 'runs/:id/end', method: RequestMethod.POST, code: 204 });
  });
});

describe('PracticeController with the feature off for the organization', () => {
  it('status still answers, with enabled false', async () => {
    const { controller } = build(false);
    await expect(controller.status('acme', TENANT)).resolves.toEqual({ enabled: false });
  });

  it('every other route is a 404 and reaches no service method', async () => {
    const { controller, runs } = build(false);
    expect(() => controller.catalog('acme')).toThrow(NotFoundException);
    expect(() => controller.start('acme', TENANT, { scenario: 'one-bad-value' }, req)).toThrow(NotFoundException);
    expect(() => controller.get('acme', 'run-1', TENANT)).toThrow(NotFoundException);
    expect(() => controller.byIncident('acme', 'inc-1', TENANT)).toThrow(NotFoundException);
    expect(() => controller.nextHint('acme', 'run-1', TENANT, req)).toThrow(NotFoundException);
    await expect(controller.end('acme', 'run-1', TENANT, req)).rejects.toBeInstanceOf(NotFoundException);
    for (const method of ['catalog', 'start', 'get', 'byIncident', 'nextHint', 'end'] as const) expect(runs[method]).not.toHaveBeenCalled();
  });
});

describe('PracticeController with the feature on', () => {
  it('hands each route the guard-resolved tenant and the session user', async () => {
    const { controller, runs } = build(true);
    await controller.status('acme', TENANT);
    expect(runs.status).toHaveBeenCalledWith('acme', TENANT);
    controller.catalog('acme');
    expect(runs.catalog).toHaveBeenCalled();
    await controller.start('acme', TENANT, { scenario: 'one-bad-value' }, req);
    expect(runs.start).toHaveBeenCalledWith('acme', TENANT, 'user-1', 'one-bad-value');
    await controller.get('acme', 'run-1', TENANT);
    expect(runs.get).toHaveBeenCalledWith('acme', TENANT, 'run-1');
    await controller.byIncident('acme', 'inc-1', TENANT);
    expect(runs.byIncident).toHaveBeenCalledWith('acme', TENANT, 'inc-1');
    await controller.nextHint('acme', 'run-1', TENANT, req);
    expect(runs.nextHint).toHaveBeenCalledWith('acme', TENANT, 'run-1', 'user-1');
    await expect(controller.end('acme', 'run-1', TENANT, req)).resolves.toBeUndefined();
    expect(runs.end).toHaveBeenCalledWith('acme', TENANT, 'run-1', 'user-1');
  });
});
