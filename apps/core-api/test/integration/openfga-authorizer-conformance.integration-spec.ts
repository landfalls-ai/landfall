// openfga-authorizer-conformance.integration-spec.ts — runs @landfall/auth's
// shared Authorizer conformance battery against OpenFgaService on a real
// OpenFGA (pluggable-core T112; plugin-contract §5: production implementations
// run the suite in the integration project against real backing services).
//
// Standalone-container spec, no core-api boot — the precedent is
// redis-kv-conformance.integration-spec.ts. The service is constructed the way
// AuthModule constructs it and its `onModuleInit` is invoked by hand, which is
// exactly the store-ensure + model-write the bootstrap performs on boot.
import { randomUUID } from 'node:crypto';
import type { AppConfigService } from '@landfall/config';
import { OpenFgaService } from '@landfall/auth';
import { startOpenFga, type StartedOpenFga } from '@landfall/testing';
import { runAuthorizerConformance, type AuthorizerConformanceHarness } from '@landfall/auth/conformance';

jest.setTimeout(120_000);

describe('OpenFgaService (conformance on Testcontainers OpenFGA)', () => {
  let fga: StartedOpenFga;
  let harness: AuthorizerConformanceHarness;

  beforeAll(async () => {
    fga = await startOpenFga();
    const service = new OpenFgaService({ openfgaApiUrl: fga.apiUrl } as AppConfigService);
    await service.onModuleInit();
    harness = {
      authorizer: service,
      freshTenant: () => ({
        tenantId: randomUUID(),
        userId: randomUUID(),
        otherUserId: randomUUID(),
        incidentId: randomUUID(),
      }),
    };
  });

  afterAll(async () => {
    await fga.stop();
  });

  runAuthorizerConformance(() => harness);

  it('declares itself as openfga', () => {
    expect(harness.authorizer.name).toBe('openfga');
    expect(harness.authorizer.capabilities()).toEqual({ listObjects: true, consistency: 'eventual' });
  });
});
