// keycloak-auth.service.spec.ts — feature 045, US1 / FR-015.
//
// What is worth asserting here is not "the happy path works" — it is the four
// things that must hold when it does not:
//
//   1. the organization is written into server-side state BEFORE Keycloak is
//      contacted, and the callback reads it from there (no token claim ever
//      selects a tenant);
//   2. an organization that is not on the Keycloak branch cannot start one, and
//      gets the SAME generic 404 as one that does not exist;
//   3. a Keycloak subject with no linked identity is REFUSED, not provisioned —
//      there is deliberately no JIT on the personnel branch;
//   4. a state redeemed at the wrong organization's callback dies before the
//      provider is consulted.

import { NotFoundException } from '@nestjs/common';
import { KeycloakAuthService, KEYCLOAK_PROVIDER_MARKER } from './keycloak-auth.service';
import { OrgSignInService } from './org-signin.service';

const KEYCLOAK = {
  url: 'https://api-dev.landfalls.ai/auth',
  realm: 'landfall',
  clientId: 'landfall-core',
  clientSecret: 'secret',
  cliClientId: 'landfall-cli',
};
const ISSUER = 'https://api-dev.landfalls.ai/auth/realms/landfall';
const PUBLIC_BASE_URL = 'https://api-dev.landfalls.ai';

interface HarnessOptions {
  isInternal?: boolean;
  keycloak?: typeof KEYCLOAK | undefined;
  identity?: { userId: string } | null;
  membershipStatus?: string | null;
  claimsSub?: string;
}

function harness(options: HarnessOptions = {}) {
  const org = {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'landfall',
    name: 'Landfall',
    isInternal: options.isInternal ?? true,
    ssoRequired: false,
    ownerUserId: null,
    sessionGeneration: 3,
  };

  // OrgSignInService (which this service delegates the branch decision to) resolves the
  // slug through the SECURITY DEFINER function and reads rows inside `withTenant`, so the
  // mock has to offer $queryRaw and $transaction as well as the models. A plain
  // findUnique-by-slug cannot work on a pre-authentication path once RLS binds.
  const models: Record<string, unknown> = {};
  const prisma: Record<string, unknown> = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) =>
      Promise.resolve(
        strings.join('?').includes('landfall_resolve_tenant_by_slug')
          ? [{ id: values[0] === org.slug ? org.id : null }]
          : [],
      ),
    $executeRaw: () => Promise.resolve(0),
    $transaction: (fn: (tx: unknown) => unknown) =>
      Promise.resolve(fn({ ...models, $executeRaw: () => Promise.resolve(0) })),
  };
  Object.assign(models, {
    organization: {
      findUnique: (args: { where: { slug?: string; id?: string } }) =>
        Promise.resolve(
          args.where.slug === org.slug || args.where.id === org.id ? org : null,
        ),
    },
    tenantIdentityProvider: { findUnique: () => Promise.resolve(null) },
    userIdentity: {
      // `?? ` would swallow an explicit `null`, which is the case under test.
      findUnique: () =>
        Promise.resolve('identity' in options ? options.identity : { userId: 'user-1' }),
      update: () => Promise.resolve(undefined),
    },
    user: {
      findUnique: () => Promise.resolve({ id: 'user-1', email: 'jhonny@landfalls.ai' }),
    },
    membership: {
      findUnique: () =>
        Promise.resolve(
          options.membershipStatus === null
            ? null
            : { status: options.membershipStatus ?? 'active' },
        ),
    },
  });
  Object.assign(prisma, models);

  const config = {
    keycloakOptional: 'keycloak' in options ? options.keycloak : KEYCLOAK,
    tenantIdp: { enabled: false, allowInsecureHttp: false },
    publicBaseUrl: PUBLIC_BASE_URL,
    webBaseUrl: 'https://dev.landfalls.ai',
  };

  const audit = { record: () => Promise.resolve(undefined) };

  const created: Array<Record<string, unknown>> = [];
  let stored: Record<string, unknown> | undefined;
  const state = {
    create: (record: Record<string, unknown>) => {
      created.push(record);
      stored = record;
      return Promise.resolve('state-handle');
    },
    redeem: (handle: string) =>
      Promise.resolve(handle === 'state-handle' ? (stored ?? null) : null),
  };

  const oidcCalls: Array<Record<string, unknown>> = [];
  const oidc = {
    buildAuthorizationUrl: (params: Record<string, unknown>) => {
      oidcCalls.push(params);
      return `${ISSUER}/protocol/openid-connect/auth?state=${String(params['state'])}`;
    },
    exchangeAndVerify: () =>
      Promise.resolve({
        sub: options.claimsSub ?? 'kc-subject-1',
        email: 'jhonny@landfalls.ai',
        emailVerified: true,
      }),
  };

  const sessions = { signSession: () => Promise.resolve('minted.session.jwt') };
  // feature 114: KeycloakAuthService now also mints a refresh token.
  const cliRefresh = {
    mint: () => Promise.resolve({ refreshToken: 'refresh-token', expiresAt: new Date() }),
  };

  // 2026-08-17: the sign-in analytics emitters. Captured for assertion so the
  // suite can prove attempted/succeeded/failed fire with method 'keycloak'.
  const captured: Array<{ userId: string | null; event: string; props: Record<string, unknown> }> =
    [];
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };

  const branches = new OrgSignInService(prisma as never, config as never, audit as never);
  const service = new KeycloakAuthService(
    prisma as never,
    config as never,
    audit as never,
    state as never,
    oidc as never,
    sessions as never,
    branches,
    cliRefresh as never,
    analytics as never,
  );

  return { service, created, oidcCalls, state, captured };
}

describe('KeycloakAuthService.metadata', () => {
  it('constructs Keycloak’s fixed OIDC endpoints from the configured issuer', () => {
    const { service } = harness();
    expect(service.metadata()).toMatchObject({
      issuer: ISSUER,
      authorizationEndpoint: `${ISSUER}/protocol/openid-connect/auth`,
      tokenEndpoint: `${ISSUER}/protocol/openid-connect/token`,
      jwksUri: `${ISSUER}/protocol/openid-connect/certs`,
    });
  });

  it('is undefined when this environment has no Keycloak at all', () => {
    const { service } = harness({ keycloak: undefined });
    expect(service.metadata()).toBeUndefined();
  });
});

describe('KeycloakAuthService.start', () => {
  it('writes the organization into server-side state BEFORE contacting Keycloak', async () => {
    const { service, created, oidcCalls } = harness();
    await service.start({ slug: 'landfall' });

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      organizationId: '22222222-2222-4222-8222-222222222222',
      organizationSlug: 'landfall',
      providerId: KEYCLOAK_PROVIDER_MARKER,
      mode: 'signin',
    });
    // The authorization URL is built AFTER the state exists, and carries its
    // handle — the isolation anchor, not a client-chosen value.
    expect(oidcCalls[0]).toMatchObject({ state: 'state-handle' });
  });

  it('refuses a NON-INTERNAL organization with the same generic 404 as an unknown one', async () => {
    const notInternal = harness({ isInternal: false });
    await expect(notInternal.service.start({ slug: 'landfall' })).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const unknown = harness();
    await expect(unknown.service.start({ slug: 'no-such-org' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses when the environment has no Keycloak — never a fallback', async () => {
    const { service } = harness({ keycloak: undefined });
    await expect(service.start({ slug: 'landfall' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('KeycloakAuthService.callback', () => {
  async function started(options: HarnessOptions = {}) {
    const h = harness(options);
    await h.service.start({ slug: 'landfall' });
    return h;
  }

  it('mints a session PINNED to the organization from the state', async () => {
    const { service } = await started();
    const result = await service.callback({
      slug: 'landfall',
      code: 'auth-code',
      state: 'state-handle',
    });
    expect(result).toMatchObject({
      accessToken: 'minted.session.jwt',
      organizationSlug: 'landfall',
    });
  });

  it('refuses a state redeemed at ANOTHER organization’s callback', async () => {
    const { service } = await started();
    await expect(
      service.callback({ slug: 'acme', code: 'auth-code', state: 'state-handle' }),
    ).rejects.toMatchObject({ response: { error: 'authentication_failed' } });
  });

  it('refuses a replayed or missing state', async () => {
    const { service } = await started();
    await expect(
      service.callback({ slug: 'landfall', code: 'auth-code', state: 'not-a-handle' }),
    ).rejects.toMatchObject({ response: { error: 'authentication_failed' } });
    await expect(
      service.callback({ slug: 'landfall', code: 'auth-code' }),
    ).rejects.toMatchObject({ response: { error: 'authentication_failed' } });
  });

  it('REFUSES an unknown Keycloak subject — there is no JIT on this branch', async () => {
    const { service } = await started({ identity: null });
    await expect(
      service.callback({ slug: 'landfall', code: 'auth-code', state: 'state-handle' }),
    ).rejects.toMatchObject({ response: { error: 'authentication_failed' } });
  });

  it('refuses when the person has no ACTIVE membership in that organization', async () => {
    const { service } = await started({ membershipStatus: 'invited' });
    await expect(
      service.callback({ slug: 'landfall', code: 'auth-code', state: 'state-handle' }),
    ).rejects.toMatchObject({ response: { error: 'authentication_failed' } });
  });

  // 2026-08-17 analytics fix: the Keycloak branch previously emitted no
  // signin.* events at all, so a personnel sign-in was invisible to the very
  // question feature 102 exists to answer.
  describe('sign-in analytics (2026-08-17)', () => {
    it('records attempted then succeeded, attributed, on a successful callback', async () => {
      const { service, captured } = await started();
      await service.callback({ slug: 'landfall', code: 'auth-code', state: 'state-handle' });
      expect(captured).toEqual([
        { userId: null, event: 'signin.attempted', props: { method: 'keycloak' } },
        { userId: 'user-1', event: 'signin.succeeded', props: { method: 'keycloak' } },
      ]);
    });

    it('records an anonymous failure, with the reason coarsened, on a refusal', async () => {
      const { service, captured } = await started({ membershipStatus: 'invited' });
      await service
        .callback({ slug: 'landfall', code: 'auth-code', state: 'state-handle' })
        .catch(() => undefined);
      expect(captured).toEqual([
        { userId: null, event: 'signin.attempted', props: { method: 'keycloak' } },
        { userId: null, event: 'signin.failed', props: { method: 'keycloak', reason: 'not_a_member' } },
      ]);
    });

    it('records a failure even when there is no state to attribute a tenant to', async () => {
      const { service, captured } = harness({});
      await service.callback({ slug: 'landfall', code: 'auth-code' }).catch(() => undefined);
      expect(captured.map((c) => c.event)).toEqual(['signin.attempted', 'signin.failed']);
    });
  });
});
