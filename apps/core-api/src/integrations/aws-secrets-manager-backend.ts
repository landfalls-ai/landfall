// aws-secrets-manager-backend.ts — the shipped SecretsBackend adapter (feature
// 041, D1 in research.md). Uses @aws-sdk/client-secrets-manager against
// AWS_ENDPOINT_URL — LocalStack `secretsmanager` in dev/CI, real AWS Secrets
// Manager in prod — mirroring apps/core-api/src/object-store/s3-object-store.ts.
// Secret VALUES never touch Postgres; this is the only place they are read or
// written.
import { Injectable, Logger } from '@nestjs/common';
import {
  SecretsManagerClient,
  CreateSecretCommand,
  PutSecretValueCommand,
  GetSecretValueCommand,
  DeleteSecretCommand,
  ResourceExistsException,
  ResourceNotFoundException,
} from '@aws-sdk/client-secrets-manager';
import { AppConfigService } from '@landfall/config';
import { SecretsBackend } from './secrets-backend.port';

@Injectable()
export class AwsSecretsManagerBackend extends SecretsBackend {
  private readonly logger = new Logger(AwsSecretsManagerBackend.name);
  private readonly client: SecretsManagerClient;
  private readonly forceDelete: boolean;

  constructor(config: AppConfigService) {
    super();
    // Endpoint + credentials are omitted when unset, so a deployed environment
    // reaches real Secrets Manager under the instance's IAM role rather than a
    // LocalStack that isn't there (dev's runs no `secretsmanager`).
    this.client = new SecretsManagerClient(config.awsClientConfig);
    // Real deletes MUST honor the recovery window in production; only tests/dev
    // force an immediate, unrecoverable delete.
    this.forceDelete = config.nodeEnv !== 'production';
  }

  async put(ref: string, secrets: Record<string, string>): Promise<string> {
    const SecretString = JSON.stringify(secrets);
    try {
      await this.client.send(new CreateSecretCommand({ Name: ref, SecretString }));
    } catch (error) {
      if (!(error instanceof ResourceExistsException)) throw error;
      await this.client.send(new PutSecretValueCommand({ SecretId: ref, SecretString }));
    }
    return ref;
  }

  async get(ref: string): Promise<Record<string, string>> {
    try {
      const res = await this.client.send(new GetSecretValueCommand({ SecretId: ref }));
      if (!res.SecretString) return {};
      return JSON.parse(res.SecretString) as Record<string, string>;
    } catch (error) {
      if (error instanceof ResourceNotFoundException) return {};
      // Fail closed (FR-015): any other error (transport, throttling, auth) MUST
      // propagate — never substitute an empty credential set.
      throw error;
    }
  }

  async delete(ref: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteSecretCommand({ SecretId: ref, ForceDeleteWithoutRecovery: this.forceDelete }),
      );
    } catch (error) {
      if (error instanceof ResourceNotFoundException) return; // idempotent
      this.logger.warn(`delete(${ref}) failed: ${(error as Error).message}`);
      throw error;
    }
  }
}
