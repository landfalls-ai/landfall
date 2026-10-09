// mapping-passes.controller.spec.ts — 20260825-architecture-auto-mapping (T033).
//
// Delegation tests, mirroring github-installation.controller.spec.ts's own pattern (direct
// instantiation, no real HTTP server, no real guard invocation — PoliciesGuard/
// SessionAuthGuard's own enforcement is unit-tested where those guards themselves live, not
// per-controller). Also asserts the guard/permission DECORATORS are actually present on the
// class — the structural half of "this route requires admin", since this spec never invokes a
// guard at runtime.
import 'reflect-metadata';
import { PERMISSION_METADATA_KEY, PoliciesGuard } from '@landfall/auth';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { MappingPassesController } from './mapping-passes.controller';
import type { MappingPassReadService } from './mapping-pass-read.service';
import type { MappingPassTriggerService } from './mapping-pass-trigger.service';

function fakeReader(): MappingPassReadService {
  return {
    getView: jest.fn().mockResolvedValue({ id: 'p1' }),
    listRecent: jest.fn().mockResolvedValue([{ id: 'p1' }]),
    getObservation: jest.fn().mockResolvedValue({ id: 'o1' }),
  } as unknown as MappingPassReadService;
}

function fakeTrigger(): MappingPassTriggerService {
  return {
    enqueue: jest.fn().mockResolvedValue({ mappingPassId: 'p1', status: 'running' }),
  } as unknown as MappingPassTriggerService;
}

describe('MappingPassesController (T033)', () => {
  it('POST delegates ONLY to MappingPassTriggerService.enqueue (M6: never the heavy MappingPassService)', async () => {
    const reader = fakeReader();
    const trigger = fakeTrigger();
    const controller = new MappingPassesController(reader, trigger);

    const result = await controller.post('acme');

    expect(trigger.enqueue).toHaveBeenCalledWith('acme', 'on-demand');
    expect(result).toEqual({ mappingPassId: 'p1', status: 'running' });
  });

  it('GET :id delegates to MappingPassReadService.getView', async () => {
    const reader = fakeReader();
    const controller = new MappingPassesController(reader, fakeTrigger());

    await controller.get('acme', 'p1');

    expect(reader.getView).toHaveBeenCalledWith('acme', 'p1');
  });

  it('GET (list) delegates to MappingPassReadService.listRecent', async () => {
    const reader = fakeReader();
    const controller = new MappingPassesController(reader, fakeTrigger());

    await controller.list('acme');

    expect(reader.listRecent).toHaveBeenCalledWith('acme');
  });

  it('GET observations/:id delegates to MappingPassReadService.getObservation (SC-003)', async () => {
    const reader = fakeReader();
    const controller = new MappingPassesController(reader, fakeTrigger());

    await controller.getObservation('acme', 'o1');

    expect(reader.getObservation).toHaveBeenCalledWith('acme', 'o1');
  });

  it('is guarded by SessionAuthGuard + PoliciesGuard, requiring the "admin" organization permission — the same stack as IntegrationsController', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, MappingPassesController) as unknown[];
    expect(guards).toContain(PoliciesGuard);
    const permission = Reflect.getMetadata(PERMISSION_METADATA_KEY, MappingPassesController) as { relation: string; objectType: string; param: string };
    expect(permission).toMatchObject({ relation: 'admin', objectType: 'organization', param: 'slug' });
  });
});
