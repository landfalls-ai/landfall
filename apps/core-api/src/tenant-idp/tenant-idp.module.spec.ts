// tenant-idp.module.spec.ts — feature 103, T010.
//
// The regression this test permanently locks: `CliHandoffController` (owner of
// `POST /auth/cli-handoff`, the route `landfall login` depends on) used to be
// mounted INSIDE `TenantAuthController`, behind the `TENANT_IDP_ENABLED`
// ternary — so it 404'd on every deployment that hadn't explicitly turned
// tenant-IdP federation on, which is every deployment by default (confirmed
// live against api.landfalls.ai and api-dev.landfalls.ai, 2026-08-11). This
// test asserts `CliHandoffController` is present in `.controllers` BOTH with
// the flag unset AND with it set to `'true'` — the class of bug (an
// unconditional route accidentally swept into a conditional block) cannot
// recur silently, mirroring `selfmon.module.spec.ts`'s structural-not-DI
// approach and 086's `oauth-clients.store.spec.ts` regression lock.
import { TenantIdpModule } from './tenant-idp.module';
import { CliHandoffController } from './cli-handoff.controller';
import { OrgSignInController } from './org-signin.controller';
import { KeycloakAuthController } from './keycloak-auth.controller';
import { TenantAuthController } from './tenant-auth.controller';
import { EdgeRefreshController } from './edge-refresh.controller';

describe('TenantIdpModule.register() — CliHandoffController is unconditional (feature 103)', () => {
  const original = process.env.TENANT_IDP_ENABLED;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.TENANT_IDP_ENABLED;
    } else {
      process.env.TENANT_IDP_ENABLED = original;
    }
  });

  it('mounts CliHandoffController (and the other always-on sign-in routes) when TENANT_IDP_ENABLED is unset — the default', () => {
    delete process.env.TENANT_IDP_ENABLED;
    const module = TenantIdpModule.register();
    expect(module.controllers).toContain(CliHandoffController);
    expect(module.controllers).toContain(OrgSignInController);
    expect(module.controllers).toContain(KeycloakAuthController);
    // The genuinely federation-only controller stays OFF by default.
    expect(module.controllers).not.toContain(TenantAuthController);
  });

  it('still mounts CliHandoffController when TENANT_IDP_ENABLED=true', () => {
    process.env.TENANT_IDP_ENABLED = 'true';
    const module = TenantIdpModule.register();
    expect(module.controllers).toContain(CliHandoffController);
    expect(module.controllers).toContain(TenantAuthController);
  });

  it.each(['false', 'FALSE', '0', 'yes', ''])(
    'mounts CliHandoffController even when TENANT_IDP_ENABLED=%p (any non-"true" value)',
    (value) => {
      process.env.TENANT_IDP_ENABLED = value;
      const module = TenantIdpModule.register();
      expect(module.controllers).toContain(CliHandoffController);
    },
  );
});

// specs/20260911-153730-org-signin-dashboard, T009/T008: EdgeRefreshController
// (POST /auth/edge-refresh, /auth/edge-logout) joins CliRefreshController and
// SessionRefreshController as a third thin sibling delegating 100% of its
// logic to CliRefreshService — same unconditional-mounting requirement, same
// regression class this file already locks for CliHandoffController.
describe('TenantIdpModule.register() — EdgeRefreshController is unconditional', () => {
  const original = process.env.TENANT_IDP_ENABLED;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.TENANT_IDP_ENABLED;
    } else {
      process.env.TENANT_IDP_ENABLED = original;
    }
  });

  it('mounts EdgeRefreshController when TENANT_IDP_ENABLED is unset — the default', () => {
    delete process.env.TENANT_IDP_ENABLED;
    const module = TenantIdpModule.register();
    expect(module.controllers).toContain(EdgeRefreshController);
  });

  it('still mounts EdgeRefreshController when TENANT_IDP_ENABLED=true', () => {
    process.env.TENANT_IDP_ENABLED = 'true';
    const module = TenantIdpModule.register();
    expect(module.controllers).toContain(EdgeRefreshController);
  });

  it.each(['false', 'FALSE', '0', 'yes', ''])(
    'mounts EdgeRefreshController even when TENANT_IDP_ENABLED=%p (any non-"true" value)',
    (value) => {
      process.env.TENANT_IDP_ENABLED = value;
      const module = TenantIdpModule.register();
      expect(module.controllers).toContain(EdgeRefreshController);
    },
  );
});
