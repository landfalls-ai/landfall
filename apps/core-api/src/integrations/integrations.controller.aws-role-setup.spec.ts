// integrations.controller.aws-role-setup.spec.ts — 604-aws-iam-onboarding
// (Stories 1-4, T022). Direct instantiation with mocked collaborators (the
// established pattern in this directory — see github-installation.controller
// .spec.ts) rather than a full Nest testing module + HTTP server.
import { ConflictException, NotFoundException } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import type { IntegrationsService } from './integrations.service';
import type { AwsOnboardingInfoService } from './aws-onboarding-info.service';
import type { AwsRoleDraftService } from './aws-role-draft.service';
import type { SessionRequest } from '../onboarding/session-auth.guard';
import { DEFAULT_CONNECTION_ID } from './secrets-backend.port';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const SLUG = 'acme';
const EXTERNAL_ID = 'the-draft-external-id';

function fakeIntegrations(overrides: Partial<Record<keyof IntegrationsService, unknown>> = {}): IntegrationsService {
  return {
    resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    listConnections: jest.fn().mockResolvedValue({ connections: [] }),
    configure: jest.fn().mockResolvedValue({ integrationId: 'aws', connectionId: DEFAULT_CONNECTION_ID, configured: true, secretKeys: ['externalId'] }),
    ...overrides,
  } as unknown as IntegrationsService;
}

function fakeAwsOnboarding(info: unknown): AwsOnboardingInfoService {
  return { info: jest.fn().mockResolvedValue(info) } as unknown as AwsOnboardingInfoService;
}

function fakeDraft(overrides: Partial<Record<keyof AwsRoleDraftService, unknown>> = {}): AwsRoleDraftService {
  return {
    start: jest.fn().mockResolvedValue({ connectionId: '__pending_role_setup__', externalId: EXTERNAL_ID }),
    get: jest.fn().mockResolvedValue({ connectionId: '__pending_role_setup__', externalId: EXTERNAL_ID }),
    ...overrides,
  } as unknown as AwsRoleDraftService;
}

function fakeReq(): SessionRequest {
  return { user: { sub: 'user-1', issuer: 'landfall' } } as unknown as SessionRequest;
}

describe('IntegrationsController — AWS role-setup wizard routes', () => {
  describe('POST aws/role-setup / GET / DELETE', () => {
    it('POST starts a draft for the resolved tenant', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'x' }), draft);

      const result = await controller.startAwsRoleSetup(SLUG);

      expect(integrations.resolveTenantId).toHaveBeenCalledWith(SLUG);
      expect(draft.start).toHaveBeenCalledWith(TENANT_ID);
      expect(result).toEqual({ connectionId: '__pending_role_setup__', externalId: EXTERNAL_ID });
    });

    it('GET 404s when no draft has ever been started', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft({ get: jest.fn().mockResolvedValue(undefined) });
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'x' }), draft);

      await expect(controller.getAwsRoleSetup(SLUG)).rejects.toThrow(NotFoundException);
    });

    it('GET returns the current draft', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'x' }), draft);

      await expect(controller.getAwsRoleSetup(SLUG)).resolves.toEqual({ connectionId: '__pending_role_setup__', externalId: EXTERNAL_ID });
    });

    it('DELETE performs the identical overwrite (start()) — never a real removal', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'x' }), draft);

      await expect(controller.abandonAwsRoleSetup(SLUG)).resolves.toEqual({ removed: true });
      expect(draft.start).toHaveBeenCalledWith(TENANT_ID);
    });
  });

  describe('GET aws/role-setup/trust-policy', () => {
    it('404s when no draft exists', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft({ get: jest.fn().mockResolvedValue(undefined) });
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn:aws:iam::1:role/r' }), draft);

      await expect(controller.awsTrustPolicy(SLUG)).rejects.toThrow(NotFoundException);
    });

    it('returns {available:false, reason} honestly off-AWS', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'no AWS identity' }), draft);

      await expect(controller.awsTrustPolicy(SLUG)).resolves.toEqual({ available: false, reason: 'no AWS identity' });
    });

    it('assembles the trust policy from the platform identity + the draft external id', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(
        integrations,
        fakeAwsOnboarding({ available: true, principalArn: 'arn:aws:iam::692539599137:role/landfall-dev-app-instance' }),
        draft,
      );

      const result = await controller.awsTrustPolicy(SLUG);
      expect(result).toMatchObject({ available: true, principalArn: 'arn:aws:iam::692539599137:role/landfall-dev-app-instance' });
      expect((result as { document: { Statement: Array<{ Condition: { StringEquals: Record<string, string> } }> } }).document.Statement[0].Condition.StringEquals['sts:ExternalId']).toBe(EXTERNAL_ID);
    });
  });

  describe('GET aws/role-setup/permission-policy', () => {
    it('needs no draft/tenant lookup at all — a pure function of query params', () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'x' }), draft);

      const result = controller.awsPermissionPolicy(undefined, undefined);
      expect(result.document.Statement).toHaveLength(3);
      expect(integrations.resolveTenantId).not.toHaveBeenCalled();
      expect(draft.get).not.toHaveBeenCalled();
    });

    it('parses comma-separated logGroupArns and addons', () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: false, reason: 'x' }), draft);

      const result = controller.awsPermissionPolicy('arn:aws:logs:us-east-1:1:log-group:/a,arn:aws:logs:us-east-1:1:log-group:/b', 'architecture-map,optional-capabilities');
      expect(result.document.Statement).toHaveLength(5);
    });
  });

  describe('POST aws/role-setup/complete', () => {
    it('404s when no draft exists', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft({ get: jest.fn().mockResolvedValue(undefined) });
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn' }), draft);

      await expect(
        controller.completeAwsRoleSetup(SLUG, { roleArn: 'arn:aws:iam::1:role/r', externalId: EXTERNAL_ID, region: 'us-east-1' }, fakeReq()),
      ).rejects.toThrow(NotFoundException);
      expect(integrations.configure).not.toHaveBeenCalled();
    });

    it('409s on an externalId mismatch — a stale browser tab — and NEVER attempts configure()/AssumeRole', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn' }), draft);

      await expect(
        controller.completeAwsRoleSetup(SLUG, { roleArn: 'arn:aws:iam::1:role/r', externalId: 'stale-value', region: 'us-east-1' }, fakeReq()),
      ).rejects.toThrow(ConflictException);
      expect(integrations.configure).not.toHaveBeenCalled();
      expect(draft.start).not.toHaveBeenCalled();
    });

    it('on a match: composes {authMode:"role", roleArn, region, externalId: draft.externalId} with DEFAULT_CONNECTION_ID for a first AWS connection, calls configure(), then overwrites the draft', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn' }), draft);

      const result = await controller.completeAwsRoleSetup(
        SLUG,
        { roleArn: 'arn:aws:iam::111122223333:role/landfall-readonly', externalId: EXTERNAL_ID, region: 'us-east-1', addons: ['architecture-map'] },
        fakeReq(),
      );

      expect(integrations.configure).toHaveBeenCalledWith(
        SLUG,
        'aws',
        { authMode: 'role', roleArn: 'arn:aws:iam::111122223333:role/landfall-readonly', region: 'us-east-1', externalId: EXTERNAL_ID },
        expect.objectContaining({ connectionId: DEFAULT_CONNECTION_ID }),
      );
      expect(draft.start).toHaveBeenCalledWith(TENANT_ID);
      expect(result).toMatchObject({ configured: true });
    });

    it('never trusts the client-supplied externalId as the value to store, even though it matched', async () => {
      const integrations = fakeIntegrations();
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn' }), draft);

      await controller.completeAwsRoleSetup(SLUG, { roleArn: 'arn:aws:iam::1:role/r', externalId: EXTERNAL_ID, region: 'us-east-1' }, fakeReq());

      const [, , config] = (integrations.configure as jest.Mock).mock.calls[0] as [string, string, { externalId: string }];
      expect(config.externalId).toBe(EXTERNAL_ID); // == draft.externalId, sourced server-side
    });

    it('an organization with an existing AWS connection gets a label-derived connectionId, not DEFAULT_CONNECTION_ID', async () => {
      const integrations = fakeIntegrations({ listConnections: jest.fn().mockResolvedValue({ connections: [{ connectionId: 'default' }] }) });
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn' }), draft);

      await controller.completeAwsRoleSetup(
        SLUG,
        { roleArn: 'arn:aws:iam::1:role/r', externalId: EXTERNAL_ID, region: 'us-east-1', label: 'Production' },
        fakeReq(),
      );

      expect(integrations.configure).toHaveBeenCalledWith(SLUG, 'aws', expect.anything(), expect.objectContaining({ connectionId: 'production' }));
    });

    it('on a configure() failure (verification refused), the draft is left untouched — start() is NEVER called', async () => {
      const integrations = fakeIntegrations({ configure: jest.fn().mockRejectedValue(new Error('AWS refused the credentials')) });
      const draft = fakeDraft();
      const controller = new IntegrationsController(integrations, fakeAwsOnboarding({ available: true, principalArn: 'arn' }), draft);

      await expect(
        controller.completeAwsRoleSetup(SLUG, { roleArn: 'arn:aws:iam::1:role/r', externalId: EXTERNAL_ID, region: 'us-east-1' }, fakeReq()),
      ).rejects.toThrow('AWS refused the credentials');
      expect(draft.start).not.toHaveBeenCalled();
    });
  });
});
