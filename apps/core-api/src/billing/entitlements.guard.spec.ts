// entitlements.guard.spec.ts: the refusal an organization administrator reads
// when SSO or SCIM configuration is not on for their organization (operator
// decision 2026-10-06, plan language D4). What it pins:
//   - the human message names no plan, price or upgrade, says the existing
//     sign-in or provisioning keeps working, and names who turns it on;
//   - the machine shape is unchanged: HTTP 402 with
//     `error: 'plan_upgrade_required'` and the feature key, because clients
//     branch on that code;
//   - an entitled organization still passes.
// The HTTP path against a real Postgres is
// `test/integration/entitlements-gating.integration-spec.ts`.
import { HttpException, HttpStatus, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { PrismaService } from '@landfall/persistence';

import { ENTITLEMENT_MESSAGES, EntitlementsGuard, type EntitlementKey } from './entitlements.guard';
import { LANDFALL_CONTACT_EMAIL } from '@landfall/contracts';

const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';

let planFlags: Record<string, boolean> = {};

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === SLUG ? TENANT : null)),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({
      subscription: {
        findUnique: async () => ({ plan: { seatLimit: null, featureFlags: planFlags } }),
      },
    }),
  ),
}));

function guardFor(required: EntitlementKey): EntitlementsGuard {
  const reflector = { getAllAndOverride: () => required } as unknown as Reflector;
  return new EntitlementsGuard(reflector, {} as PrismaService);
}

function contextFor(slug: string): ExecutionContext {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ params: { slug } }) }),
  } as unknown as ExecutionContext;
}

async function refusal(promise: Promise<unknown>): Promise<HttpException> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) return error;
    throw error;
  }
  throw new Error('expected the guard to refuse');
}

beforeEach(() => {
  planFlags = {};
});

describe('EntitlementsGuard refusal copy (plan language D4)', () => {
  it.each(['sso', 'scim'] as const)('the %s message promises no plan, price or upgrade', (key) => {
    const message = ENTITLEMENT_MESSAGES[key];
    expect(message).toMatch(/is not turned on for your organization yet\./);
    expect(message.endsWith(`Write to ${LANDFALL_CONTACT_EMAIL} to turn it on.`)).toBe(true);
    expect(message).toMatch(/keeps working\./);
    expect(message).not.toMatch(/paid|upgrade|plan|price|trial/i);
    expect(message).not.toMatch(/[\u2013\u2014]/);
  });

  it.each(['sso', 'scim'] as const)(
    'refuses %s configuration with 402 and the unchanged machine code',
    async (key) => {
      const error = await refusal(guardFor(key).canActivate(contextFor(SLUG)));
      expect(error.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
      expect(error.getResponse()).toEqual({
        error: 'plan_upgrade_required',
        feature: key,
        message: ENTITLEMENT_MESSAGES[key],
      });
    },
  );

  it('lets an entitled organization through', async () => {
    planFlags = { sso: true, scim: true };
    await expect(guardFor('sso').canActivate(contextFor(SLUG))).resolves.toBe(true);
    await expect(guardFor('scim').canActivate(contextFor(SLUG))).resolves.toBe(true);
  });
});
