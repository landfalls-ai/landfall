// s3-object-store.ts — the S3 adapter behind the ObjectStore port (feature
// 025, D2; extracted to a shared module + given `delete` by feature 051).
// Uses @aws-sdk/client-s3 with `forcePathStyle` + an endpoint from
// AppConfigService.aws, so it targets LocalStack `s3` in dev/CI and real
// S3/MinIO in prod via the SAME env — never production AWS by accident (the AWS
// endpoint is always explicit, mirroring the feature-002 telemetry adapters).
// Tenancy/incident isolation is baked into the key prefix (never the bucket).
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  S3Client,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppConfigService } from '@landfall/config';
import { ObjectStore, type StoredObject } from './object-store.port';

@Injectable()
export class S3ObjectStore extends ObjectStore {
  private readonly logger = new Logger(S3ObjectStore.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  // Feature 20260812-010632 (US3, T035): `AWS_ENDPOINT_URL` targets LocalStack
  // in dev/CI, never production AWS (config.aws's own doc comment) — LocalStack
  // enforces no IAM at all, so auto-creating there reproduces nothing incident
  // #27 actually hit. Real AWS is the `false` branch below, where the instance
  // role has no s3:CreateBucket grant by design (research.md D12: Terraform
  // owns the bucket resource, the app only uses it).
  private readonly isLocalStack: boolean;
  private bucketReady = false;

  constructor(config: AppConfigService) {
    super();
    this.bucket = config.artifacts.bucket;
    this.isLocalStack = Boolean(config.aws.endpoint);
    this.client = new S3Client({
      // Endpoint + credentials omitted when unset, so a deployed environment
      // reaches real S3 under the instance's IAM role.
      ...config.awsClientConfig,
      // path-style addressing is required for LocalStack + MinIO (no vhost DNS).
      forcePathStyle: true,
    });
  }

  /**
   * Verify the artifacts bucket exists — a `HeadBucket` check, not a
   * create-on-first-use (T035/FR: `S3ObjectStore.ensureBucket()` used to
   * unconditionally issue `CreateBucketCommand` on every cold call; the live
   * AWS instance role has zero `s3:` permissions, so every artifact upload on
   * this deployment has been failing since the feature that added S3-backed
   * artifacts shipped, confirmed via a real `AccessDenied` stack trace during
   * incident #27's process audit). On real AWS, a missing/inaccessible bucket
   * is now an honest, typed failure instead of a doomed create attempt against
   * a role that will never have `s3:CreateBucket`. LocalStack — which has no
   * IAM to deny anything — keeps the old create-on-first-use behavior, since
   * that was never the actual bug and every existing integration test
   * (artifacts, voice recordings) already depends on it provisioning the
   * bucket without a separate test-bootstrap step.
   */
  private async ensureBucket(): Promise<void> {
    if (this.bucketReady) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketReady = true;
      return;
    } catch (headError) {
      if (!this.isLocalStack) {
        this.logger.warn(`ensureBucket(${this.bucket}) HeadBucket failed: ${(headError as Error).message}`);
        throw new ServiceUnavailableException('artifact storage unavailable');
      }
      // LocalStack only: fall through to the old create-on-first-use path.
    }
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      const name = (error as { name?: string })?.name ?? '';
      if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') {
        this.logger.warn(`ensureBucket(${this.bucket}) CreateBucket failed: ${(error as Error).message}`);
        throw new ServiceUnavailableException('artifact storage unavailable');
      }
    }
    this.bucketReady = true;
  }

  async put(key: string, bytes: Buffer, contentType: string): Promise<void> {
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType }),
    );
  }

  async presignPut(
    key: string,
    contentType: string,
    checksumSha256Base64: string,
    contentLength: number,
    expiresSeconds: number,
  ): Promise<string> {
    await this.ensureBucket();
    // ChecksumSHA256 AND ContentLength are signed INTO the request (PR #2008
    // review, blocking finding 3): the checksum pins the bytes' identity and
    // the signed content-length pins their SIZE at transfer time on a
    // signature-enforcing store — the declared-size policy gate at grant
    // issuance is otherwise just a client's claim. LocalStack enforces both
    // loosely, which is why finalize independently re-verifies digest and
    // size server-side before anything becomes visible
    // (contracts/artifact-grants.md).
    // The cast bridges a pnpm-duplicated @smithy/types (client-s3 resolves
    // 4.16.x, the presigner 4.17.x) — structurally identical Client shapes
    // that TypeScript treats as foreign. Same contained-cast convention as
    // the realtime emitter's `as unknown as Namespace`.
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: contentLength,
      ChecksumSHA256: checksumSha256Base64,
    });
    return getSignedUrl(
      this.client as unknown as Parameters<typeof getSignedUrl>[0],
      command as unknown as Parameters<typeof getSignedUrl>[1],
      {
        expiresIn: expiresSeconds,
        signableHeaders: new Set(['content-length', 'content-type', 'x-amz-checksum-sha256']),
        // PR #2008 review round 2, blocking finding 2: without this, the
        // presigner HOISTS every x-amz-* header into the query string, so a
        // client sending the checksum as the literal header issueGrant tells
        // it to send would present a header absent from X-Amz-SignedHeaders —
        // which real S3 rejects (403 AccessDenied; aws-sdk-js-v3#3906) even
        // though LocalStack shrugs. Unhoisted, the header stays in the
        // canonical request: the client MUST send it, byte-exact, and the
        // store enforces the digest as the code above claims.
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      },
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    await this.ensureBucket();
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const body = res.Body as { transformToByteArray?: () => Promise<Uint8Array> } | undefined;
      if (!body?.transformToByteArray) return null;
      const bytes = Buffer.from(await body.transformToByteArray());
      return { bytes, contentType: res.ContentType ?? 'application/octet-stream' };
    } catch (error) {
      const name = (error as { name?: string })?.name ?? '';
      if (name === 'NoSuchKey' || name === 'NotFound') return null;
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    await this.ensureBucket();
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }

  /** Idempotent: a NoSuchKey/NotFound on delete is success, not an error (feature 051). */
  async delete(key: string): Promise<void> {
    await this.ensureBucket();
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      const name = (error as { name?: string })?.name ?? '';
      if (name === 'NoSuchKey' || name === 'NotFound') return;
      throw error;
    }
  }
}
