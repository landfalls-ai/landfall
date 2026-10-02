// The real PracticeIo: the demos' paced AWS client plus the plain EC2 Query client,
// pointed at one run's sandbox account.
import { DEFAULT_PACING, DemoAws, type PacingOptions } from '../web-edge-demo/aws';
import { Ec2Api } from '../cascade-demo/infra';
import type { PracticeIo, SandboxAccess } from './types';

export interface PracticeIoHandle extends PracticeIo {
  /** Requests made so far, for the caller's own accounting. */
  requests(): number;
  destroy(): void;
}

/**
 * Pacing for a caller inside the sandbox's own network, where no edge rate limit
 * applies: a generous window, and a short retry budget so a sandbox that is down
 * fails a tick quickly instead of holding it.
 */
export const INTERNAL_PACING: PacingOptions = {
  ...DEFAULT_PACING,
  maxPerWindow: 400,
  minGapMs: 0,
  maxAttempts: 3,
  baseBackoffMs: 300,
  maxBackoffMs: 2_000,
};

export function createPracticeIo(access: SandboxAccess, opts: { ec2: boolean; pacing?: PacingOptions; log?: (line: string) => void }): PracticeIoHandle {
  const aws = new DemoAws(access, opts.pacing ?? INTERNAL_PACING, opts.log ?? (() => undefined));
  const ec2 = opts.ec2 ? new Ec2Api(aws, access) : undefined;
  return {
    putMetricPoints: (points) => aws.putMetricPoints(points),
    putLogEvents: (events) => aws.putLogEvents(events),
    ensureLogStream: (group, stream) => aws.ensureLogStream(group, stream),
    deleteLogGroup: (group) => aws.deleteLogGroup(group),
    ensureBucket: (bucket) => aws.ensureBucket(bucket),
    enableVersioning: (bucket) => aws.enableVersioning(bucket),
    putObject: (bucket, key, body, contentType, metadata) => aws.putObject(bucket, key, body, contentType, metadata),
    getObjectText: (bucket, key) => aws.getObjectText(bucket, key),
    deleteBucket: (bucket) => aws.deleteBucket(bucket),
    ec2,
    requests: () => aws.ledger.total,
    destroy: () => aws.destroy(),
  };
}

/** Twelve digits: LocalStack treats such an access key id as the account id, so each run gets its own account. */
export function sandboxAccountId(random: () => number = Math.random): string {
  let id = String(1 + Math.floor(random() * 9));
  while (id.length < 12) id += String(Math.floor(random() * 10));
  return id;
}
