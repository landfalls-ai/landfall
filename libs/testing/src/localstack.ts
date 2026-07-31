// LocalStack Testcontainers fixture (feature 002, T010).
//
// Brings up an ephemeral LocalStack container so the CloudWatch/AWS adapters
// (US2) and the telemetry simulator (US3) can read/write against emulated AWS
// with no production credentials (SC-006). Returns the endpoint + dummy
// credentials the AWS SDK clients should be configured with. Dev/CI-only.

import { LocalstackContainer, StartedLocalStackContainer } from '@testcontainers/localstack';

/** AWS services the CloudFront 5xx scenario exercises against LocalStack, plus
 * `secretsmanager` for the durable per-tenant integration secrets store (041). */
const LOCALSTACK_SERVICES =
  'cloudfront,cloudwatch,logs,elasticloadbalancingv2,ecs,waf,cloudtrail,s3,secretsmanager';

/**
 * Pinned LocalStack **community** image. The rolling `latest`/`stable` tags now
 * resolve to a licence-gated build (`LOCALSTACK_AUTH_TOKEN` required, otherwise
 * the container exits at boot), and the CloudWatch metrics backend must speak
 * the same wire protocol as the pinned AWS SDK v3 clients (`@aws-sdk/client-*`).
 * `4.9` is the community tag verified to satisfy both — never bump it blindly.
 */
const LOCALSTACK_IMAGE = 'localstack/localstack:4.9';

/** Dummy AWS credentials LocalStack accepts (never real). */
const DUMMY_ACCESS_KEY_ID = 'test';
const DUMMY_SECRET_ACCESS_KEY = 'test';
const DEFAULT_REGION = 'us-east-1';

/** A running LocalStack fixture: the SDK endpoint, region, creds, and teardown. */
export interface StartedLocalStack {
  readonly container: StartedLocalStackContainer;
  /** SDK `endpoint` (e.g. `http://localhost:45xxx`). */
  readonly endpoint: string;
  readonly region: string;
  readonly credentials: {
    accessKeyId: string;
    secretAccessKey: string;
  };
  stop(): Promise<void>;
}

/**
 * Start an ephemeral LocalStack container with the AWS services this feature
 * emulates enabled. The AWS SDK clients point at the returned `endpoint` with
 * the dummy `credentials`; nothing here touches real AWS.
 */
export async function startLocalStack(): Promise<StartedLocalStack> {
  const container = await new LocalstackContainer(LOCALSTACK_IMAGE)
    .withEnvironment({ SERVICES: LOCALSTACK_SERVICES })
    .start();

  return {
    container,
    endpoint: container.getConnectionUri(),
    region: DEFAULT_REGION,
    credentials: {
      accessKeyId: DUMMY_ACCESS_KEY_ID,
      secretAccessKey: DUMMY_SECRET_ACCESS_KEY,
    },
    stop: async () => {
      await container.stop();
    },
  };
}
