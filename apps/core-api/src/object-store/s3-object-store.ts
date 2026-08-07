// s3-object-store.ts — the S3 adapter behind the ObjectStore port (feature
// 025, D2; extracted to a shared module + given `delete` by feature 051).
// Uses @aws-sdk/client-s3 with `forcePathStyle` + an endpoint from
// AppConfigService.aws, so it targets LocalStack `s3` in dev/CI and real
// S3/MinIO in prod via the SAME env — never production AWS by accident (the AWS
// endpoint is always explicit, mirroring the feature-002 telemetry adapters).
// Tenancy/incident isolation is baked into the key prefix (never the bucket).
import { Injectable, Logger } from '@nestjs/common';
import {
  S3Client,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { AppConfigService } from '@landfall/config';
import { ObjectStore, type StoredObject } from './object-store.port';

@Injectable()
export class S3ObjectStore extends ObjectStore {
  private readonly logger = new Logger(S3ObjectStore.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private bucketReady = false;

  constructor(config: AppConfigService) {
    super();
    this.bucket = config.artifacts.bucket;
    this.client = new S3Client({
      // Endpoint + credentials omitted when unset, so a deployed environment
      // reaches real S3 under the instance's IAM role.
      ...config.awsClientConfig,
      // path-style addressing is required for LocalStack + MinIO (no vhost DNS).
      forcePathStyle: true,
    });
  }

  /** Create the artifacts bucket on first use; tolerate "already owned". */
  private async ensureBucket(): Promise<void> {
    if (this.bucketReady) return;
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      const name = (error as { name?: string })?.name ?? '';
      if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') {
        this.logger.warn(`ensureBucket(${this.bucket}) failed: ${(error as Error).message}`);
        throw error;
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
