// admission.controller.spec.ts — the admin-admit ROUTE of feature
// 20260904-095747 (D2, FR-007/FR-011; task T022; `contracts/admin-admit.md`).
//
// What is specific to the CONTROLLER, as opposed to the service the route
// delegates to, is structural: which relation the guard is asked for, that the
// reason is required before the handler runs, and that the caller's identity is
// the verified session subject. Those are claims about decorator metadata, so
// they are asserted structurally (the `oncall.controller.spec.ts` pattern) —
// a future edit that drops the method-level `admin` back to the class's
// `member` would fail here, in the fast job that gates every PR, rather than
// being noticed in review. The real 403 for a member session, over HTTP with
// OpenFGA answering, is `test/integration/admin-admit.integration-spec.ts`.
import { BadRequestException } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common/enums/request-method.enum';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { PERMISSION_METADATA_KEY } from '@landfall/auth';
import { AdminAdmitBodySchema } from '@landfall/contracts';

import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdmissionController } from './admission.controller';
import type { AdmissionService } from './admission.service';
import type { VerificationService } from './verification.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const SESSION = { sub: '0199a0f0-0000-7000-8000-0000000000d1', email: 'rae@acme.example', displayName: 'Rae', kind: 'member' as const };

const handler = AdmissionController.prototype.adminAdmit;

/** The route-arg metadata Nest records for one handler, as paramtypes. */
function routeArgTypes(name: string): RouteParamtypes[] {
  const meta = Reflect.getMetadata(ROUTE_ARGS_METADATA, AdmissionController, name) ?? {};
  return Object.keys(meta).map((k) => Number(k.split(':')[0]) as RouteParamtypes);
}

describe('AdmissionController — POST …/claims/:seq/admit (T022)', () => {
  it('is POST :seq/admit answering 202, like the sibling override route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':seq/admit');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(202);
  });

  it('requires the organization ADMIN relation on the method, overriding the class-level member requirement', () => {
    // PoliciesGuard reads `@RequirePermission` with getAllAndOverride([handler,
    // class]) — the handler's value wins, so this metadata IS the guard's input.
    expect(Reflect.getMetadata(PERMISSION_METADATA_KEY, handler)).toMatchObject({ relation: 'admin', objectType: 'organization', param: 'slug' });
    expect(Reflect.getMetadata(PERMISSION_METADATA_KEY, AdmissionController)).toMatchObject({ relation: 'member' });
    // Positive control: the legacy override route carries NO method-level
    // requirement and inherits `member` — it is the setting check in the
    // service, not the guard, that stops it (research R2).
    expect(Reflect.getMetadata(PERMISSION_METADATA_KEY, AdmissionController.prototype.override)).toBeUndefined();
  });

  it('is guarded by the same class-level chain as every sibling route', () => {
    const guards = Reflect.getMetadata('__guards__', AdmissionController) ?? [];
    expect(guards.map((g: { name: string }) => g.name)).toEqual(expect.arrayContaining(['SessionAuthGuard', 'PoliciesGuard']));
  });

  it('takes the body through the zod pipe: an empty or missing reason is a 400, a stray field is a 400', () => {
    const pipe = new ZodValidationPipe(AdminAdmitBodySchema);
    expect(() => pipe.transform({})).toThrow(BadRequestException);
    expect(() => pipe.transform({ reason: '' })).toThrow(BadRequestException);
    expect(() => pipe.transform({ reason: '   ' })).toThrow(BadRequestException);
    expect(() => pipe.transform({ reason: 'x'.repeat(501) })).toThrow(BadRequestException);
    // `.strict()`: a caller cannot smuggle a `decision: 'demote'` or an
    // `agentInstanceId` through the admin route.
    expect(() => pipe.transform({ reason: 'ok', decision: 'demote' })).toThrow(BadRequestException);
    expect(pipe.transform({ reason: '  confirmed live  ' })).toEqual({ reason: 'confirmed live' });
    // And the handler really declares a BODY parameter (this is not an empty map).
    expect(routeArgTypes('adminAdmit')).toContain(RouteParamtypes.BODY);
  });

  it('delegates to override(decision: admit, reason) with the caller taken from the verified session', async () => {
    const calls: unknown[][] = [];
    const admission = {
      override: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ ok: true, state: 'admitted' });
      },
    } as unknown as AdmissionService;
    const controller = new AdmissionController(admission, {} as VerificationService);

    const res = await controller.adminAdmit(SLUG, INCIDENT, 41, { reason: 'confirmed live' }, { user: SESSION } as never);

    expect(res).toEqual({ ok: true, state: 'admitted' });
    expect(calls).toEqual([[SLUG, INCIDENT, SESSION.sub, 41, { decision: 'admit', reason: 'confirmed live' }]]);
  });
});
