// suppressed-triggers.controller.spec.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230).
//
// S3 regression (senior design review, feature-blocking-adjacent must-fix): FR-007/SC-003 say
// suppression history is retrievable "by an administrator" — an earlier draft of this contract
// put `/suppressed` at `member`, disagreeing with spec.md's own wording. This is the regression
// test pinning the fix: `/active` stays `member`, `/suppressed` is `admin`.
import 'reflect-metadata';
import { PERMISSION_METADATA_KEY } from '@landfall/auth';
import { SuppressedTriggersController } from './suppressed-triggers.controller';
import type { MaintenanceWindowsService } from './maintenance-windows.service';

function fakeService(): MaintenanceWindowsService {
  return {
    listActive: jest.fn().mockResolvedValue([{ id: 'w1', name: 'active window' }]),
    listSuppressed: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
  } as unknown as MaintenanceWindowsService;
}

function permissionFor(method: (...args: never[]) => unknown): { relation: string; objectType: string; param?: string } {
  return Reflect.getMetadata(PERMISSION_METADATA_KEY, method) as { relation: string; objectType: string; param?: string };
}

describe('SuppressedTriggersController — permission metadata (S3)', () => {
  it('GET active requires only member', () => {
    expect(permissionFor(SuppressedTriggersController.prototype.active)).toMatchObject({
      relation: 'member',
      objectType: 'organization',
      param: 'slug',
    });
  });

  it('GET suppressed requires admin, matching spec.md FR-007/SC-003\'s literal wording', () => {
    expect(permissionFor(SuppressedTriggersController.prototype.suppressed)).toMatchObject({
      relation: 'admin',
      objectType: 'organization',
      param: 'slug',
    });
  });
});

describe('SuppressedTriggersController — delegation', () => {
  it('active wraps the service result in { windows }', async () => {
    const service = fakeService();
    const controller = new SuppressedTriggersController(service);
    const result = await controller.active('acme');
    expect(service.listActive).toHaveBeenCalledWith('acme');
    expect(result).toEqual({ windows: [{ id: 'w1', name: 'active window' }] });
  });

  it('suppressed delegates limit/cursor through to the service', async () => {
    const service = fakeService();
    const controller = new SuppressedTriggersController(service);
    await controller.suppressed('acme', '50', 'cursor-abc');
    expect(service.listSuppressed).toHaveBeenCalledWith('acme', { limit: 50, cursor: 'cursor-abc' });
  });

  it('an invalid limit is rejected with a 400, never silently coerced', async () => {
    const service = fakeService();
    const controller = new SuppressedTriggersController(service);
    await expect(controller.suppressed('acme', 'not-a-number', undefined)).rejects.toThrow();
  });
});
