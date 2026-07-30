// CTF flag planter (feature 022). Seeds a few REAL infra issues into LocalStack
// that a human or edge agent can discover with a plain `aws` CLI pointed at the
// LocalStack endpoint. The flags form one coherent root-cause chain on top of the
// canonical cloudfront-5xx scenario, so several investigators can each "capture"
// a different link of the story:
//
//   5xx spike (scenario metrics)                          — the symptom
//   → 14:32 deploy web-edge v2.3.1 (scenario change line) — FLAG 1: the change
//   → ECS landfall-demo/checkout desired-count 0          — FLAG 2: scaled to zero
//   → /landfall/services/checkout OOM crash-loop logs     — FLAG 3: the crash loop
//   → s3://landfall-ctf-config web-edge/production.env    — FLAG 4: DB_POOL_MAX=0
//     (bucket policy is world-readable — a bonus security finding)
//
// Dev/CI-only, idempotent, never a product path. Demo creds only (test/test).
import {
  ECSClient,
  CreateClusterCommand,
  CreateServiceCommand,
  RegisterTaskDefinitionCommand,
  UpdateServiceCommand,
} from '@aws-sdk/client-ecs';
import {
  S3Client,
  CreateBucketCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import {
  CloudWatchLogsClient,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
  PutLogEventsCommand,
} from '@aws-sdk/client-cloudwatch-logs';

/** Endpoint + region + creds (LocalStack; identical shape to SimulatorConfig). */
export interface CtfAwsConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** One planted issue: what it is, and how a participant can capture it. */
export interface CtfFlag {
  id: string;
  /** Game-master description of the planted issue. */
  planted: string;
  /** The aws CLI command that reveals it (share as a hint if the game stalls). */
  capture: string;
}

const CLUSTER = 'landfall-demo';
const CHECKOUT_SERVICE = 'checkout';
export const CTF_BUCKET = 'landfall-ctf-config';
export const CTF_ENV_KEY = 'web-edge/production.env';
export const CHECKOUT_LOG_GROUP = '/landfall/services/checkout';

/** Ignore benign "already exists"-style errors so re-runs are idempotent. */
function benign(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? '';
  return (
    name === 'ResourceAlreadyExistsException' ||
    name === 'BucketAlreadyOwnedByYou' ||
    name === 'BucketAlreadyExists' ||
    name === 'InvalidParameterException' // ECS create-service when it already exists
  );
}

/**
 * A service the running LocalStack edition does not emulate (community drops ECS
 * and other Pro-gated APIs). The flag that depends on it is skipped, not fatal —
 * the same root-cause chain is still discoverable via the S3/logs/metrics flags.
 */
function isUnsupportedService(error: unknown): boolean {
  const msg = String((error as { message?: string })?.message ?? '');
  // Wording has drifted across LocalStack versions (e.g. 3.8.1's "API for service 'ecs' not
  // yet implemented or pro feature" vs. older releases) — match on the stable substrings rather
  // than the exact sentence.
  return /not included in your current license plan|has not yet been emulated|not yet implemented|pro feature|InternalFailure/i.test(
    msg,
  );
}

async function tolerate<T>(op: Promise<T>): Promise<void> {
  try {
    await op;
  } catch (error) {
    if (!benign(error)) throw error;
  }
}

/**
 * Plant the CTF flags into LocalStack. Idempotent; returns the flag card the
 * game master sees (planted issue + the capturing CLI command per flag).
 */
export async function plantCtfFlags(cfg: CtfAwsConfig, nowMs: number): Promise<CtfFlag[]> {
  const aws = {
    endpoint: cfg.endpoint,
    region: cfg.region,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  };
  const ecs = new ECSClient(aws);
  const s3 = new S3Client({ ...aws, forcePathStyle: true });
  const logs = new CloudWatchLogsClient(aws);

  // FLAG 2 — the checkout backend was scaled to zero "during the deploy". ECS is
  // Pro-gated on community LocalStack; if it isn't emulated we skip this flag (the
  // scale-to-zero story still surfaces in the crash-loop logs + the env file).
  let ecsPlanted = true;
  try {
    await tolerate(ecs.send(new CreateClusterCommand({ clusterName: CLUSTER })));
    await tolerate(
      ecs.send(
        new RegisterTaskDefinitionCommand({
          family: CHECKOUT_SERVICE,
          containerDefinitions: [{ name: CHECKOUT_SERVICE, image: 'node:20-alpine', memory: 256 }],
        }),
      ),
    );
    await tolerate(
      ecs.send(
        new CreateServiceCommand({
          cluster: CLUSTER,
          serviceName: CHECKOUT_SERVICE,
          taskDefinition: CHECKOUT_SERVICE,
          desiredCount: 0,
        }),
      ),
    );
    // If the service already existed from a previous run, force the flag state.
    await tolerate(
      ecs.send(
        new UpdateServiceCommand({ cluster: CLUSTER, service: CHECKOUT_SERVICE, desiredCount: 0 }),
      ),
    );
  } catch (error) {
    if (!isUnsupportedService(error)) throw error;
    ecsPlanted = false;
  }

  // FLAG 4 — the root-cause artifact: a bad production env shipped by the deploy,
  // sitting in a world-readable config bucket (bonus security finding).
  await tolerate(s3.send(new CreateBucketCommand({ Bucket: CTF_BUCKET })));
  await s3.send(
    new PutObjectCommand({
      Bucket: CTF_BUCKET,
      Key: CTF_ENV_KEY,
      ContentType: 'text/plain',
      Body: [
        '# web-edge production environment — shipped with v2.3.1 (14:32 deploy)',
        'ORIGIN_POOL=web-edge-origin',
        'CHECKOUT_BACKEND=ecs://landfall-demo/checkout',
        'DB_POOL_MAX=0        # <- regression: v2.3.0 had DB_POOL_MAX=20',
        'FEATURE_NEW_CHECKOUT_PATH=true',
      ].join('\n'),
    }),
  );
  await tolerate(
    s3.send(
      new PutBucketPolicyCommand({
        Bucket: CTF_BUCKET,
        Policy: JSON.stringify({
          Version: '2012-10-17',
          Statement: [
            {
              Sid: 'PublicReadEverything',
              Effect: 'Allow',
              Principal: '*',
              Action: ['s3:GetObject', 's3:ListBucket'],
              Resource: [`arn:aws:s3:::${CTF_BUCKET}`, `arn:aws:s3:::${CTF_BUCKET}/*`],
            },
          ],
        }),
      }),
    ),
  );

  // FLAG 3 — the checkout crash loop that connects the deploy to the env file.
  await tolerate(logs.send(new CreateLogGroupCommand({ logGroupName: CHECKOUT_LOG_GROUP })));
  await tolerate(
    logs.send(new CreateLogStreamCommand({ logGroupName: CHECKOUT_LOG_GROUP, logStreamName: 'app' })),
  );
  const crashLines = [
    'checkout v2.3.1 booting (config: s3://landfall-ctf-config/web-edge/production.env)',
    'FATAL: db pool exhausted — DB_POOL_MAX=0, cannot acquire connection',
    'checkout exited with code 1 (OOMKilled=false, restarts=17)',
    'FATAL: db pool exhausted — DB_POOL_MAX=0, cannot acquire connection',
    'checkout exited with code 1 (OOMKilled=false, restarts=18)',
    'orchestrator: backoff exceeded — scaling checkout desiredCount 2 -> 0',
  ];
  await logs.send(
    new PutLogEventsCommand({
      logGroupName: CHECKOUT_LOG_GROUP,
      logStreamName: 'app',
      logEvents: crashLines.map((message, i) => ({
        timestamp: nowMs - (crashLines.length - i) * 30_000,
        message,
      })),
    }),
  );

  const flags: CtfFlag[] = [
    {
      id: 'deploy-correlation',
      planted: '14:32 deploy of web-edge v2.3.1 right at the 5xx spike (scenario change line + DeploymentCount metric)',
      capture:
        'aws logs filter-log-events --log-group-name /landfall/deployments/web-edge',
    },
    {
      id: 'crash-loop',
      planted: `${CHECKOUT_LOG_GROUP} shows a FATAL db-pool crash loop pointing at the shipped env file (incl. "scaling checkout desiredCount 2 -> 0")`,
      capture: `aws logs filter-log-events --log-group-name ${CHECKOUT_LOG_GROUP} --filter-pattern FATAL`,
    },
    {
      id: 'root-cause-env',
      planted: `s3://${CTF_BUCKET}/${CTF_ENV_KEY} ships DB_POOL_MAX=0 (v2.3.0 had 20) — and the bucket policy is world-readable`,
      capture: `aws s3 cp s3://${CTF_BUCKET}/${CTF_ENV_KEY} - && aws s3api get-bucket-policy --bucket ${CTF_BUCKET}`,
    },
  ];
  if (ecsPlanted) {
    flags.splice(1, 0, {
      id: 'scaled-to-zero',
      planted: `ECS ${CLUSTER}/${CHECKOUT_SERVICE} has desiredCount=0 (orchestrator gave up on the crash loop)`,
      capture: `aws ecs describe-services --cluster ${CLUSTER} --services ${CHECKOUT_SERVICE}`,
    });
  }
  return flags;
}
