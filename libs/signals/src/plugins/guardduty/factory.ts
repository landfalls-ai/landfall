// guardduty/factory.ts — the GuardDuty source factory (627-aws-security-signals, US1).
// `buildFrom`/`memberAccounts` are `CloudWatchSourceFactory`'s copied verbatim (research.md
// R2) — reading the SAME `'aws'` stored connection, differing only in which plugin class
// `create()` constructs. `proxyKey` is `'aws'`, NOT `'guardduty'` (senior design review M2):
// it indexes `SignalsProxyConfig`'s one field per stored-connection shape, shared by every
// AWS-backed factory, not a per-source key.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, type BuildTarget, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { GuardDutyPlugin, type AwsPluginConfig } from './guardduty.plugin';

/** Same shape as `cloudwatchCredentialSchema` — both factories read the identical stored
 * AWS connection; the real parser is `readAwsConnection` (`deps.aws.read`). */
export const guarddutyCredentialSchema = z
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

export class GuardDutySourceFactory implements SourcePluginFactory<AwsPluginConfig> {
  readonly sourceId = 'guardduty';
  readonly integrationId = 'aws';
  readonly proxyKey = 'aws';
  readonly credentialSchema = guarddutyCredentialSchema;

  create(pluginConfig: AwsPluginConfig): SourcePlugin {
    return new GuardDutyPlugin(pluginConfig);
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
    // 079 (FR-013): an addressed member account must be DECLARED — refused here, before any
    // STS call, same "never guess, never fall back" posture as unknown-connection.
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

  /** 079 / research.md S2: the declared member fan-out, identical to
   * `CloudWatchSourceFactory.memberAccounts` — security findings are, if anything, MORE
   * valuable fanned out per member account than metrics are (GuardDuty findings are
   * themselves per-account), so this is not optional the way it might look. */
  memberAccounts(config: Record<string, unknown>, deps: FactoryDeps) {
    const parsed = deps.aws?.read(config);
    return parsed?.ok ? parsed.value.memberAccounts : undefined;
  }
}
