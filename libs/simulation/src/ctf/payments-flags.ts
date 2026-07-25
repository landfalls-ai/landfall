// payments-flags.ts — planted issues for the payments-degraded scenario (feature
// 022 demo). Community-LocalStack-safe (S3 + CloudWatch Logs only). The root-cause
// chain a participant can capture with the aws CLI:
//   payment timeouts (metrics)
//   → 15:07 deploy payments v4.1.0 enabled sync fraud check   — FLAG 1 (deploy log)
//   → /landfall/services/payments: TIMEOUT + DDB throttling    — FLAG 2 (logs)
//   → s3 payments/production.env: PAYMENTS_SYNC_FRAUD_CHECK=true, FRAUD_DDB_RCU=5  — FLAG 3 (root cause)
import { S3Client, CreateBucketCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  CloudWatchLogsClient,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
  PutLogEventsCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import type { CtfAwsConfig, CtfFlag } from './flags';

export const PAYMENTS_BUCKET = 'landfall-ctf-config';
export const PAYMENTS_ENV_KEY = 'payments/production.env';
export const PAYMENTS_LOG_GROUP = '/landfall/services/payments';
export const PAYMENTS_DEPLOY_LOG = '/landfall/deployments/payments';

function benign(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? '';
  return name === 'ResourceAlreadyExistsException' || name === 'BucketAlreadyOwnedByYou' || name === 'BucketAlreadyExists';
}
async function tolerate<T>(op: Promise<T>): Promise<void> {
  try { await op; } catch (e) { if (!benign(e)) throw e; }
}

/** Plant the payments-degraded flags into LocalStack. Idempotent. */
export async function plantPaymentsFlags(cfg: CtfAwsConfig, nowMs: number): Promise<CtfFlag[]> {
  const aws = {
    endpoint: cfg.endpoint,
    region: cfg.region,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  };
  const s3 = new S3Client({ ...aws, forcePathStyle: true });
  const logs = new CloudWatchLogsClient(aws);

  // FLAG 3 — the shipped config that turned on sync fraud + starved the DDB table.
  await tolerate(s3.send(new CreateBucketCommand({ Bucket: PAYMENTS_BUCKET })));
  await s3.send(new PutObjectCommand({
    Bucket: PAYMENTS_BUCKET,
    Key: PAYMENTS_ENV_KEY,
    ContentType: 'text/plain',
    Body: [
      '# payments production environment — shipped with v4.1.0 (15:07 deploy)',
      'PAYMENTS_SYNC_FRAUD_CHECK=true   # <- v4.0.x had this false (fraud check was async)',
      'FRAUD_DDB_TABLE=fraud-scores',
      'FRAUD_DDB_RCU=5                  # <- read capacity far too low for sync path',
      'PAYMENT_TIMEOUT_MS=2000',
    ].join('\n'),
  }));

  // FLAG 2 — the payments timeout + DynamoDB throttling crash story.
  await tolerate(logs.send(new CreateLogGroupCommand({ logGroupName: PAYMENTS_LOG_GROUP })));
  await tolerate(logs.send(new CreateLogStreamCommand({ logGroupName: PAYMENTS_LOG_GROUP, logStreamName: 'app' })));
  const lines = [
    'payments v4.1.0 booting (config: s3://landfall-ctf-config/payments/production.env)',
    'INFO sync fraud check ENABLED (PAYMENTS_SYNC_FRAUD_CHECK=true)',
    'ERROR DynamoDB ProvisionedThroughputExceededException on table fraud-scores (RCU=5)',
    'ERROR TIMEOUT calling fraud-service (deadline 2000ms exceeded) — POST /v1/charge',
    'ERROR payment declined: fraud check timed out (txn abandoned)',
    'ERROR DynamoDB ProvisionedThroughputExceededException on table fraud-scores (RCU=5)',
  ];
  await logs.send(new PutLogEventsCommand({
    logGroupName: PAYMENTS_LOG_GROUP,
    logStreamName: 'app',
    logEvents: lines.map((message, i) => ({ timestamp: nowMs - (lines.length - i) * 30_000, message })),
  }));

  // FLAG 1 — the deploy correlation.
  await tolerate(logs.send(new CreateLogGroupCommand({ logGroupName: PAYMENTS_DEPLOY_LOG })));
  await tolerate(logs.send(new CreateLogStreamCommand({ logGroupName: PAYMENTS_DEPLOY_LOG, logStreamName: 'deploys' })));
  await logs.send(new PutLogEventsCommand({
    logGroupName: PAYMENTS_DEPLOY_LOG,
    logStreamName: 'deploys',
    logEvents: [{ timestamp: nowMs - 8 * 60_000, message: '15:07 deploy payments v4.1.0 (enable synchronous fraud check)' }],
  }));

  return [
    { id: 'deploy-correlation', planted: '15:07 deploy payments v4.1.0 enabled synchronous fraud checking', capture: `aws logs filter-log-events --log-group-name ${PAYMENTS_DEPLOY_LOG}` },
    { id: 'timeout-throttle', planted: `${PAYMENTS_LOG_GROUP}: TIMEOUT calling fraud-service + DynamoDB ProvisionedThroughputExceededException`, capture: `aws logs filter-log-events --log-group-name ${PAYMENTS_LOG_GROUP} --filter-pattern ERROR` },
    { id: 'root-cause-env', planted: `s3://${PAYMENTS_BUCKET}/${PAYMENTS_ENV_KEY}: PAYMENTS_SYNC_FRAUD_CHECK=true + FRAUD_DDB_RCU=5 (too low for the sync path)`, capture: `aws s3 cp s3://${PAYMENTS_BUCKET}/${PAYMENTS_ENV_KEY} -` },
  ];
}
