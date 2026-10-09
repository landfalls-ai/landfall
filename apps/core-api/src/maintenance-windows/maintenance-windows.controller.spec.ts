// maintenance-windows.controller.spec.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230). Delegation + guard-metadata assertions, mirroring
// `mapping-passes.controller.spec.ts`'s own pattern: PoliciesGuard's runtime enforcement is
// unit-tested where the guard itself lives (`libs/auth/src/policies.guard.ts`), not per-route
// here; this spec asserts the DECORATOR metadata is correct — the structural half of "this route
// requires admin/member" — plus that each method delegates to the service correctly.
//
// S3 regression (senior design review): unlike `GovernanceSettingsController`'s uniform
// class-level gate, this controller mixes admin (write) and member (read-list) routes — so the
// assertions below are PER METHOD, not once for the whole class.
import 'reflect-metadata';
import { PERMISSION_METADATA_KEY } from '@landfall/auth';
import { MaintenanceWindowsController } from './maintenance-windows.controller';
import type { MaintenanceWindowsService } from './maintenance-windows.service';

function fakeService(): MaintenanceWindowsService {
  return {
    list: jest.fn().mockResolvedValue([{ id: 'w1' }]),
    create: jest.fn().mockResolvedValue({ id: 'w1' }),
    update: jest.fn().mockResolvedValue({ id: 'w1' }),
    remove: jest.fn().mockResolvedValue(undefined),
  } as unknown as MaintenanceWindowsService;
}

function permissionFor(method: (...args: never[]) => unknown): { relation: string; objectType: string; param?: string } {
  return Reflect.getMetadata(PERMISSION_METADATA_KEY, method) as { relation: string; objectType: string; param?: string };
}

describe('MaintenanceWindowsController — permission metadata (S3: per-method, not class-level)', () => {
  it('GET (list) requires member', () => {
    expect(permissionFor(MaintenanceWindowsController.prototype.list)).toMatchObject({
      relation: 'member',
      objectType: 'organization',
      param: 'slug',
    });
  });

  it('POST (create) requires admin', () => {
    expect(permissionFor(MaintenanceWindowsController.prototype.create)).toMatchObject({
      relation: 'admin',
      objectType: 'organization',
    });
  });

  it('PATCH (update) requires admin', () => {
    expect(permissionFor(MaintenanceWindowsController.prototype.update)).toMatchObject({
      relation: 'admin',
      objectType: 'organization',
    });
  });

  it('DELETE (remove) requires admin', () => {
    expect(permissionFor(MaintenanceWindowsController.prototype.remove)).toMatchObject({
      relation: 'admin',
      objectType: 'organization',
    });
  });
});

describe('MaintenanceWindowsController — delegation', () => {
  it('list delegates to the service', async () => {
    const service = fakeService();
    const controller = new MaintenanceWindowsController(service);
    const result = await controller.list('acme');
    expect(service.list).toHaveBeenCalledWith('acme');
    expect(result).toEqual([{ id: 'w1' }]);
  });

  it('create delegates to the service with the acting user id', async () => {
    const service = fakeService();
    const controller = new MaintenanceWindowsController(service);
    const body = { name: 'x' } as never;
    await controller.create('acme', body, { user: { sub: 'user-1' } } as never);
    expect(service.create).toHaveBeenCalledWith('acme', 'user-1', body);
  });

  it('remove delegates to the service with the acting user id', async () => {
    const service = fakeService();
    const controller = new MaintenanceWindowsController(service);
    await controller.remove('acme', 'w1', { user: { sub: 'user-1' } } as never);
    expect(service.remove).toHaveBeenCalledWith('acme', 'w1', 'user-1');
  });
});
