// securityhub/factory.ts — the Security Hub source factory (627-aws-security-signals, US2).
// `buildFrom`/`memberAccounts` are `CloudWatchSourceFactory`'s copied verbatim (research.md
// R2), reading the SAME `'aws'` stored connection. `proxyKey` is `'aws'`, shared with every
// AWS-backed factory (senior design review M2) — not a per-source key.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, type BuildTarget, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { SecurityHubPlugin, type AwsPluginConfig } from './securityhub.plugin';

export const securityhubCredentialSchema = z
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

export class SecurityHubSourceFactory implements SourcePluginFactory<AwsPluginConfig> {
  readonly sourceId = 'securityhub';
  readonly integrationId = 'aws';
  readonly proxyKey = 'aws';
  readonly credentialSchema = securityhubCredentialSchema;

  create(pluginConfig: AwsPluginConfig): SourcePlugin {
    return new SecurityHubPlugin(pluginConfig);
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
    if (accountId && !parsed.value.memberAccounts?.some((m) => m.accountId === accountId)) {
      throw new SourceConfigError('unknown-account', `no member account "${accountId}" is declared on this connection`);
    }
    let credentials;
    try {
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
      // specs/334-aws-endpoint-guard: see cloudwatch/factory.ts's identical field for why.
      allowInsecureEndpoint: deps.remoteInsecureAllowed ?? false,
    });
  }

  /** 079 / research.md S2 — identical fan-out to `CloudWatchSourceFactory`. */
  memberAccounts(config: Record<string, unknown>, deps: FactoryDeps) {
    const parsed = deps.aws?.read(config);
    return parsed?.ok ? parsed.value.memberAccounts : undefined;
  }
}
