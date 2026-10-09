// cloudwatch/factory.ts — the CloudWatch source factory (pluggable-core US4, R16). The
// `buildFrom` body is the `source === 'cloudwatch'` arm moved verbatim from core-api's
// `tenant-credential-resolver.ts` (feature 046 + 079); the AWS connection parser and the
// STS-performing credential resolver arrive through `FactoryDeps.aws`.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, type BuildTarget, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { CloudWatchPlugin, type AwsPluginConfig } from './cloudwatch.plugin';

/** The real parser is `readAwsConnection` (`deps.aws.read`); this schema names the
 * fields the wizard stores so the shape is visible here, and leaves the rest open. */
export const cloudwatchCredentialSchema = z
  .object({
    region: z.string().min(1, 'aws connection is unusable — region is required'),
    authMode: z.enum(['keys', 'role']).optional(),
    endpoint: z.string().optional(),
    accessKeyId: z.string().optional(),
    secretAccessKey: z.string().optional(),
    roleArn: z.string().optional(),
    externalId: z.string().optional(),
    memberRoleName: z.string().optional(),
    memberAccounts: z.array(z.object({ accountId: z.string(), label: z.string().optional() })).optional(),
  })
  .passthrough();

export class CloudWatchSourceFactory implements SourcePluginFactory<AwsPluginConfig> {
  readonly sourceId = 'cloudwatch';
  readonly integrationId = 'aws';
  readonly proxyKey = 'aws';
  readonly credentialSchema = cloudwatchCredentialSchema;

  create(pluginConfig: AwsPluginConfig): SourcePlugin {
    return new CloudWatchPlugin(pluginConfig);
  }

  async buildFrom(
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    deps: FactoryDeps,
    target: BuildTarget = {},
  ): Promise<SourcePlugin> {
    if (!deps.aws) throw new SourceConfigError('invalid-config', 'aws credential resolver is not available');
    const parsed = deps.aws.read({ ...config, ...secrets });
    if (!parsed.ok) throw new SourceConfigError('invalid-config', `aws connection is unusable — ${parsed.detail}`);
    const accountId = target.accountId;
    // 079 (FR-013): an addressed member account must be DECLARED. Refused here, before
    // any STS call — the same "never guess, never fall back" posture as unknown-connection.
    if (accountId && !parsed.value.memberAccounts?.some((m) => m.accountId === accountId)) {
      throw new SourceConfigError('unknown-account', `no member account "${accountId}" is declared on this connection`);
    }
    let credentials;
    try {
      // For an assumed role this performs the STS AssumeRole and yields SHORT-LIVED
      // credentials (FR-026b) — chained a second hop for a declared member account (079).
      // Bounded by the resolver's 60s cache, so the assumption is re-performed at most
      // once a minute per target.
      credentials = await deps.aws.resolveCredentials(parsed.value, accountId);
    } catch (e) {
      throw new SourceConfigError('invalid-config', `aws credentials could not be resolved — ${(e as Error).message}`);
    }
    if (!credentials) throw new SourceConfigError('invalid-config', 'aws connection produced no credentials');
    return this.create({
      region: parsed.value.region,
      endpoint: parsed.value.endpoint,
      accessKeyId: credentials.accessKeyId,
      secretAccessKey: credentials.secretAccessKey,
      sessionToken: credentials.sessionToken,
      // specs/334-aws-endpoint-guard: the SAME "outside production only" gate
      // remote-source's own plaintext-endpoint carve-out uses.
      allowInsecureEndpoint: deps.remoteInsecureAllowed ?? false,
    });
  }

  /** 079: the declared member fan-out for the capability listing (connection-level only;
   * the resolver asks this only when no accountId is addressed). */
  memberAccounts(config: Record<string, unknown>, deps: FactoryDeps) {
    const parsed = deps.aws?.read(config);
    return parsed?.ok ? parsed.value.memberAccounts : undefined;
  }
}
