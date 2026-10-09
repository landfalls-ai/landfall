// widget-data.controller.spec.ts — feature 046, SC-022/SC-024 + the FR-036
// "claims, not parameters" property.
import {
  AwsIntegrationAdapter,
  InMemoryConfigStore,
  type StoredIntegrationWithSecrets,
} from '@landfall/integrations';
import { TenantCredentialResolver } from '../signals/tenant-credential-resolver';
import { TenantPluginRegistry } from '../signals/tenant-plugin-registry';
import { WidgetDataController } from './widget-data.controller';
import { WidgetTokenService } from './widget-token.service';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const SECRET = 'test-widget-signing-secret';

function awsConnection(connectionId: string): StoredIntegrationWithSecrets {
  return {
    integrationId: 'aws',
    connectionId,
    configured: true,
    nonSecrets: { authMode: 'keys', region: 'us-east-1', endpoint: `http://${connectionId}.test`, accessKeyId: 'AKIA' },
    secretKeys: ['secretAccessKey'],
    secrets: { secretAccessKey: 'shh' },
    configuredAt: '2026-08-02T00:00:00.000Z',
  };
}

function build() {
  const store = new InMemoryConfigStore();
  const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
  const registry = new TenantPluginRegistry(resolver, store);
  const tokens = new WidgetTokenService(SECRET);
  const invoked: Array<{ tenantId: string; connectionId?: string; incidentId?: string }> = [];
  // Record what the registry was asked for, without making a network call.
  jest.spyOn(registry, 'invoke').mockImplementation(async (source, operation, params, ctx) => {
    invoked.push({ tenantId: ctx.tenantId, connectionId: ctx.connectionId, ...(ctx.incidentId ? { incidentId: ctx.incidentId } : {}) });
    return { source, operation, params, fetchedAt: 'now', raw: { ok: true } };
  });
  const audit = { record: jest.fn().mockResolvedValue(undefined) } as never;
  return { store, resolver, tokens, invoked, controller: new WidgetDataController(tokens, registry, resolver, audit) };
}

const body = { source: 'cloudwatch', operation: 'getMetricStatistics', params: { Namespace: 'AWS/CloudFront' } };
const RESOURCES = ['cloudwatch:getMetricStatistics'];

describe('POST /widget-data', () => {
  it('serves a valid token, scoping the read from the CLAIMS', async () => {
    const { store, tokens, invoked, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      connectionId: 'production',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
    });

    const res = await controller.fetch(`Bearer ${token}`, body);

    expect(res).toMatchObject({ raw: { ok: true } });
    expect(invoked[0]).toEqual({ tenantId: ORG_A, connectionId: 'production' });
  });

  // specs/20261003-030000-mysql-signals: a token minted in a room carries its incident, so a
  // widget in the sandbox worker reads an involvement-gated source for that room only.
  it('carries the room incident from the token claims to the read', async () => {
    const { store, tokens, invoked, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      connectionId: 'production',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
      incidentId: 'inc-1',
    });
    await controller.fetch(`Bearer ${token}`, { ...body, incidentId: 'someone-elses' } as never);
    expect(invoked[0]).toEqual({ tenantId: ORG_A, connectionId: 'production', incidentId: 'inc-1' });
  });

  // 627-aws-security-signals, senior design review M1: the regression a naive
  // `INTEGRATION_TO_SOURCE` reversal would have introduced the moment
  // guardduty/securityhub/wafv2 also registered under integrationId 'aws' — an
  // AWS-minted, cloudwatch-scoped token would start getting 403'd if
  // `INTEGRATION_TO_SOURCE.aws` silently flipped away from 'cloudwatch'. This test
  // pins that: an 'aws' token whose resources declare `cloudwatch:*` must keep
  // authorizing a `source: 'cloudwatch'` fetch, unconditionally on registration
  // order elsewhere in the codebase.
  it("M1 regression — an AWS-minted token still authorizes a 'cloudwatch' fetch (never silently repointed to a different AWS-backed source)", async () => {
    const { store, tokens, invoked, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      connectionId: 'production',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
    });

    const res = await controller.fetch(`Bearer ${token}`, body);

    expect(res).toMatchObject({ raw: { ok: true } });
    expect(res).not.toMatchObject({ status: 403 });
    expect(invoked[0]).toEqual({ tenantId: ORG_A, connectionId: 'production' });
  });

  it('SC-022 — a token for organization A cannot obtain data for organization B, because the body cannot name an organization at all', async () => {
    const { store, tokens, invoked, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    await store.save(ORG_B, awsConnection('production'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      connectionId: 'production',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
    });

    // Every scoping field the caller could think to send. All ignored: they are
    // never read. This is FR-036 as a code property rather than a validation rule
    // — there is no assignment from body to scope to get wrong.
    await controller.fetch(`Bearer ${token}`, {
      ...body,
      tenantId: ORG_B,
      connectionId: 'other',
      params: { ...body.params, tenantId: ORG_B },
    } as never);

    expect(invoked[0]).toEqual({ tenantId: ORG_A, connectionId: 'production' });
  });

  it('refuses every authentication failure with ONE reason-free body, so the endpoint is not an oracle', async () => {
    const { controller } = build();
    const other = new WidgetTokenService('a-different-secret');
    const forged = other.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
    });

    for (const authorization of [undefined, 'Bearer nonsense', 'not-bearer', `Bearer ${forged}`]) {
      expect(await controller.fetch(authorization, body)).toEqual({ error: 'invalid-token' });
    }
  });

  it('refuses a resource outside the descriptor\'s declared scope', async () => {
    const { store, tokens, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      connectionId: 'production',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
    });

    const res = await controller.fetch(`Bearer ${token}`, { ...body, operation: 'lookupEvents' });
    expect(res).toEqual({ status: 403, error: 'out-of-scope' });
  });

  it('refuses a source the token\'s integration does not serve — a Datadog token must not authorize a CloudWatch read', async () => {
    const { store, tokens, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'datadog',
      moduleId: 'm',
      viewerActorId: 'v',
      // Even with the resource declared, the integration/source mismatch refuses.
      resources: RESOURCES,
    });

    expect(await controller.fetch(`Bearer ${token}`, body)).toEqual({ status: 403, error: 'out-of-scope' });
  });

  it('SC-024 — a widget whose connection was removed reports plainly and reads NOTHING; it is not repointed', async () => {
    const { store, resolver, tokens, invoked, controller } = build();
    await store.save(ORG_A, awsConnection('production'));
    await store.save(ORG_A, awsConnection('staging'));
    const token = tokens.mint({
      tenantId: ORG_A,
      integrationId: 'aws',
      connectionId: 'production',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: RESOURCES,
    });

    await store.remove(ORG_A, 'aws', 'production');
    resolver.clearCache();

    const res = await controller.fetch(`Bearer ${token}`, body);
    expect(res).toEqual({ status: 409, error: 'unknown-connection' });
    // The critical assertion: it did NOT fall back to 'staging'.
    expect(invoked).toHaveLength(0);
  });
});
