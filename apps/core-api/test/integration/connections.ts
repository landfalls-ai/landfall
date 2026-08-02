// Seeds an organization's own telemetry connections for integration specs.
//
// Feature 046 made "which telemetry sources exist" a per-ORGANIZATION question:
// `TenantPluginRegistry` resolves credentials from the org's stored connections
// instead of one process-wide `AppConfigService.aws`, and an unconfigured
// source is not offered as a capability at all. Setting `AWS_ENDPOINT_URL` and
// friends in a spec therefore no longer makes CloudWatch readable — it makes
// nothing readable, and the read comes back
// `not-configured: no "aws" connection is configured for this organization`.
//
// 046 updated `signals.integration-spec.ts` this way and missed the other specs
// that depend on a readable source. This helper exists so the next spec that
// needs one does not have to rediscover the shape.
//
// Written straight through the ConfigStore rather than the wizard endpoint on
// purpose: `POST /integrations/aws/configure` is gated by FR-027's
// verify-before-save, which calls STS for real. A fixture must not depend on a
// reachable STS, and must not stub the check out either. The store is the same
// one production uses, and secret values still go to the SecretsBackend rather
// than a column.

import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '@landfall/persistence';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../../src/integrations/config-store.token';

/** The AWS credentials a spec's LocalStack fixture hands out. */
export interface AwsConnectionInput {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  label?: string;
}

/**
 * An endpoint that fails fast instead of reaching real AWS, for specs that need
 * `cloudwatch` to EXIST as a source but never actually read from it. Pointing at
 * a closed port keeps the read deterministic and offline; leaving the endpoint
 * blank would send the request to the real AWS API.
 */
export const UNREACHABLE_AWS_ENDPOINT = 'http://127.0.0.1:1';

/** Resolves a slug to its tenant id, failing loudly if the org was not created. */
async function tenantIdFor(prisma: PrismaService, slug: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
  if (!org) throw new Error(`test setup: organization not found for slug ${slug}`);
  return org.id;
}

/**
 * Give `slug`'s organization an `aws` connection, making `cloudwatch` a source
 * it is allowed to read (`SOURCE_TO_INTEGRATION`) and one that
 * `SloDefinitionsService.create` will accept.
 */
export async function seedAwsConnection(
  app: INestApplication,
  prisma: PrismaService,
  slug: string,
  aws: AwsConnectionInput,
): Promise<void> {
  const tenantId = await tenantIdFor(prisma, slug);
  const store = app.get<ConfigStore>(CONFIG_STORE);
  await store.save(tenantId, {
    integrationId: 'aws',
    connectionId: 'default',
    label: aws.label ?? 'LocalStack',
    configured: true,
    nonSecrets: {
      authMode: 'keys',
      region: aws.region,
      endpoint: aws.endpoint,
      accessKeyId: aws.accessKeyId,
    },
    secretKeys: ['secretAccessKey'],
    secrets: { secretAccessKey: aws.secretAccessKey },
    configuredAt: new Date().toISOString(),
  });
}

/**
 * Give `slug`'s organization a `datadog` connection pointed at `apiBase` — a
 * local stub, never real Datadog.
 */
export async function seedDatadogConnection(
  app: INestApplication,
  prisma: PrismaService,
  slug: string,
  apiBase: string,
): Promise<void> {
  const tenantId = await tenantIdFor(prisma, slug);
  const store = app.get<ConfigStore>(CONFIG_STORE);
  await store.save(tenantId, {
    integrationId: 'datadog',
    connectionId: 'default',
    label: 'Datadog stub',
    configured: true,
    nonSecrets: { apiBase },
    secretKeys: ['apiKey', 'appKey'],
    secrets: { apiKey: 'k', appKey: 'a' },
    configuredAt: new Date().toISOString(),
  });
}
