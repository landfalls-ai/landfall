// native-oncall.controller.spec.ts — the authorization shape (review #10): the
// class is admin-only, reads and override create/delete narrow to `member`,
// every other write stays admin. The guards themselves (OpenFGA member/admin,
// guests refused, another org 404) are exercised end to end in
// native-oncall.integration-spec.ts.
import { PERMISSION_METADATA_KEY, type PermissionRequirement } from '@landfall/auth';
import { NativeOnCallController } from './native-oncall.controller';

const relationOf = (method?: keyof NativeOnCallController): string | undefined => {
  const target = method ? NativeOnCallController.prototype[method] : NativeOnCallController;
  return (Reflect.getMetadata(PERMISSION_METADATA_KEY, target) as PermissionRequirement | undefined)?.relation;
};

describe('NativeOnCallController authorization metadata', () => {
  it('is admin-only at the class level, scoped to the organization in the path', () => {
    expect(Reflect.getMetadata(PERMISSION_METADATA_KEY, NativeOnCallController)).toMatchObject({
      relation: 'admin',
      objectType: 'organization',
      param: 'slug',
    });
  });

  it.each(['listSchedules', 'getSchedule', 'shifts', 'timeline', 'listPolicies', 'getSource', 'createOverride', 'deleteOverride'] as const)(
    '%s narrows to member',
    (method) => {
      expect(relationOf(method)).toBe('member');
    },
  );

  it.each(['createSchedule', 'patchSchedule', 'archiveSchedule', 'putLayers', 'createPolicy', 'patchPolicy', 'archivePolicy', 'putSource'] as const)(
    '%s stays admin (no method override)',
    (method) => {
      expect(relationOf(method)).toBeUndefined();
    },
  );

  // specs/20261017-oncall-routing-autopage: members read the rules and the
  // approval; every write, and the dry run, stay admin.
  it.each(['listRoutingRules', 'getAutoPageApproval'] as const)('%s narrows to member', (method) => {
    expect(relationOf(method)).toBe('member');
  });

  it.each(['createRoutingRule', 'reorderRoutingRules', 'patchRoutingRule', 'deleteRoutingRule', 'testRouting', 'grantAutoPageApproval', 'revokeAutoPageApproval'] as const)(
    '%s stays admin (no method override)',
    (method) => {
      expect(relationOf(method)).toBeUndefined();
    },
  );
});
