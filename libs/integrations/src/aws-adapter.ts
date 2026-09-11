// aws-adapter.ts — AWS/CloudWatch as a configurable integration (feature 046,
// US2/FR-006). Before this, AWS was the ONE telemetry source an organization
// could not express at all: it lived only in process-wide env config, so every
// organization read the same account.
//
// Two credential styles, both first-class (FR-026):
//   (a) static keys      — access key id + secret access key (+ optional session token)
//   (b) assumed IAM role — role ARN + optional external id, which is the form most
//       enterprise customers insist on and the only one that yields short-lived
//       credentials by construction.
//
// verify() is a REAL call to AWS STS GetCallerIdentity with the user's own
// credentials (FR-027) — never autonomously, exactly like every other adapter in
// this library. GetCallerIdentity is deliberate: it requires no IAM permission at
// all, so success proves AUTHENTICATION and nothing about authorization. That is
// precisely the question FR-027 asks ("can these credentials authenticate?"), and
// probing with, say, cloudwatch:ListMetrics would have conflated it with a
// second question and refused a valid key that merely has a narrow policy.
//
// SECRET VALUES never appear here beyond being passed to the SDK: partitioning
// is driven by `configSchema`'s `type: 'secret'` fields, and the caller stores
// them via the SecretsBackend, never a database column (FR-032).

import { STSClient, GetCallerIdentityCommand, AssumeRoleCommand } from '@aws-sdk/client-sts';
// specs/334-aws-endpoint-guard: the DNS-pinned SSRF guard, shared with every
// other AWS SDK v3 client construction in this monorepo (libs/signals's
// cloudwatch/wafv2/guardduty/securityhub plugins) — see
// `@landfall/net-policy`'s `guarded-node-http-handler.ts` header for the M9/M10
// fixes this closes.
import { awsEndpointGuard } from '@landfall/net-policy';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

/** How an AWS connection authenticates. */
export type AwsAuthMode = 'keys' | 'role';

/** Static AWS credentials, in the shape the SDK expects. */
export interface AwsStaticCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/** One declared member account of a management-account connection (079). */
export interface AwsMemberAccount {
  accountId: string;
  label?: string;
}

/** Declared members are CAPPED so the capability catalog handed to the agent
 * stays bounded (spec 079 edge case: "the agent must not receive an unbounded
 * list"). Raising this is a reviewed decision, not a config knob. */
export const MAX_MEMBER_ACCOUNTS = 24;

/** The resolved, validated shape of one AWS connection. Produced by
 * `readAwsConnection`; consumed by the adapter's verify() and by the signals
 * plugin factory. Secret fields are present here only in memory. */
export interface AwsConnectionConfig {
  authMode: AwsAuthMode;
  region: string;
  /** Endpoint override — the LocalStack sandbox in dev, and the seeded demo
   * connection (FR-013). Empty/absent means real AWS. */
  endpoint?: string;
  credentials?: AwsStaticCredentials;
  roleArn?: string;
  externalId?: string;
  /**
   * 079 (FR-013): the management-account shape. When present (always together
   * with `memberAccounts`), reads may be addressed to a declared member
   * account: the connection's own `roleArn` is assumed first, then chained
   * into `arn:aws:iam::<accountId>:role/<memberRoleName>`. Members are
   * DECLARED at configuration time, never discovered (spec assumption).
   */
  memberRoleName?: string;
  memberAccounts?: AwsMemberAccount[];
}

/** A factory for the STS client, so tests inject a fake without network access. */
export type StsClientFactory = (init: {
  region: string;
  endpoint?: string;
  credentials?: AwsStaticCredentials;
}) => Pick<STSClient, 'send'>;

/**
 * specs/334-aws-endpoint-guard: builds the default STS factory with the
 * DNS-pinned SSRF guard wired into its `requestHandler`. `allowInsecureEndpoint`
 * is `AppConfigService.nodeEnv !== 'production'` — the SAME flag threaded to
 * every other AWS SDK client construction (`libs/signals`'s
 * cloudwatch/wafv2/guardduty/securityhub plugins) and to the read-time
 * telemetry guards (`FactoryDeps.remoteInsecureAllowed`), so LocalStack in
 * dev/CI keeps working while a real deployment stays strict. Exported so
 * `IntegrationsModule` can wire it with the real config (a bare `new
 * AwsIntegrationAdapter()` — every existing test's own default — keeps the
 * fail-closed `false`, below).
 */
export function makeDefaultStsFactory(allowInsecureEndpoint: boolean): StsClientFactory {
  return (init) =>
    new STSClient({
      region: init.region,
      ...(init.endpoint ? { endpoint: init.endpoint } : {}),
      // No credentials -> the SDK's own default chain. Reachable ONLY when the
      // platform's own identity is assuming a customer role; a tenant-facing read
      // never lands here, because `readAwsConnection` requires explicit keys for
      // authMode 'keys' and FR-028 forbids env-sourced tenant credentials.
      ...(init.credentials ? { credentials: init.credentials } : {}),
      requestHandler: awsEndpointGuard(allowInsecureEndpoint),
    });
}

const defaultStsFactory: StsClientFactory = makeDefaultStsFactory(false);

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Validate + narrow a raw wizard config into an `AwsConnectionConfig`, or return
 * the reason it is not one. Both auth modes are optional-per-field in the schema
 * (the wizard cannot express "required only when authMode=role"), so the real
 * requirement is enforced here — in one place, used by both verify() and the
 * credential resolver, so the two can never disagree about what a valid
 * connection is.
 */
export function readAwsConnection(
  config: IntegrationConfigValues,
): { ok: true; value: AwsConnectionConfig } | { ok: false; detail: string } {
  const region = str(config.region);
  if (!region) return { ok: false, detail: 'region is required' };

  const rawMode = str(config.authMode) || 'keys';
  if (rawMode !== 'keys' && rawMode !== 'role') {
    return { ok: false, detail: `authMode must be "keys" or "role" (got ${JSON.stringify(rawMode)})` };
  }
  const authMode: AwsAuthMode = rawMode;
  const endpoint = str(config.endpoint) || undefined;

  const accessKeyId = str(config.accessKeyId);
  const secretAccessKey = str(config.secretAccessKey);
  const sessionToken = str(config.sessionToken) || undefined;
  const credentials: AwsStaticCredentials | undefined =
    accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) } : undefined;

  // 079 (FR-013): the management-account fields — validated HERE, the single
  // chokepoint verify() and the credential resolver share, so a bad member
  // declaration is a configure-time error, never a read-time surprise. Valid
  // under BOTH auth modes: static keys or an assumed role can each be the base
  // identity that chains into a declared member's role.
  const memberRoleName = str(config.memberRoleName) || undefined;
  const rawMembers = config.memberAccounts;
  let memberAccounts: AwsMemberAccount[] | undefined;
  if (rawMembers !== undefined || memberRoleName) {
    if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
      return { ok: false, detail: 'memberAccounts (a non-empty array) is required together with memberRoleName' };
    }
    if (!memberRoleName) {
      return { ok: false, detail: 'memberRoleName is required together with memberAccounts' };
    }
    if (rawMembers.length > MAX_MEMBER_ACCOUNTS) {
      return { ok: false, detail: `memberAccounts is capped at ${MAX_MEMBER_ACCOUNTS} declared accounts (got ${rawMembers.length})` };
    }
    memberAccounts = [];
    const seen = new Set<string>();
    for (const raw of rawMembers) {
      const entry = raw as Record<string, unknown>;
      const accountId = str(entry?.accountId);
      if (!/^\d{12}$/.test(accountId)) {
        return { ok: false, detail: `memberAccounts entries need a 12-digit accountId (got ${JSON.stringify(entry?.accountId)})` };
      }
      if (seen.has(accountId)) {
        return { ok: false, detail: `memberAccounts declares account ${accountId} twice` };
      }
      seen.add(accountId);
      const memberArn = memberRoleArn(accountId, memberRoleName);
      if (!/^arn:aws[a-z-]*:iam::\d{12}:role\/.+/.test(memberArn)) {
        return { ok: false, detail: `memberRoleName produces an invalid role ARN: ${memberArn}` };
      }
      const label = str(entry?.label) || undefined;
      memberAccounts.push({ accountId, ...(label ? { label } : {}) });
    }
  }

  const memberFields = memberRoleName && memberAccounts ? { memberRoleName, memberAccounts } : {};

  if (authMode === 'keys') {
    if (!credentials) {
      return { ok: false, detail: 'accessKeyId and secretAccessKey are required when authMode is "keys"' };
    }
    return { ok: true, value: { authMode, region, endpoint, credentials, ...memberFields } };
  }

  const roleArn = str(config.roleArn);
  if (!roleArn) return { ok: false, detail: 'roleArn is required when authMode is "role"' };
  if (!/^arn:aws[a-z-]*:iam::\d{12}:role\/.+/.test(roleArn)) {
    return { ok: false, detail: `roleArn is not a valid IAM role ARN: ${roleArn}` };
  }
  return {
    ok: true,
    value: {
      authMode,
      region,
      endpoint,
      roleArn,
      externalId: str(config.externalId) || undefined,
      credentials,
      ...memberFields,
    },
  };
}

/** The 12-digit account id an ARN belongs to, or undefined. Used only as FR-042
 * inference *evidence* — never to select a connection. */
export function accountIdFromArn(arn: string): string | undefined {
  return /^arn:aws[a-z-]*:[^:]*:[^:]*:(\d{12}):/.exec(arn)?.[1];
}

/** Session name for an assumed role. Fixed and non-secret — it appears in the
 * customer's own CloudTrail, where "who is this" is the useful answer. */
export const ASSUME_ROLE_SESSION_NAME = 'landfall-telemetry-read';

/** The role ARN a management connection reaches a declared member through. */
export function memberRoleArn(accountId: string, memberRoleName: string): string {
  return `arn:aws:iam::${accountId}:role/${memberRoleName}`;
}

export class AwsIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'aws';
  readonly name = 'AWS (CloudWatch)';
  // 627-aws-security-signals: 'security' added for the new GuardDuty/Security
  // Hub/WAFv2 read scope — same connection, same credentials, no new consent flow.
  readonly capabilities = ['telemetry', 'cloud', 'security'] as const;
  // Feature 20260818 (US3): the guide was already published (apps/docs/src/pages/integrations/Aws.tsx)
  // but this field was simply never set, so ProviderDetail.tsx's "Setup docs" link never rendered.
  readonly docsPath = 'integrations/aws';
  readonly configSchema = {
    fields: [
      {
        key: 'authMode',
        label: 'Authentication',
        type: 'select' as const,
        required: true,
        options: ['keys', 'role'],
        help: 'Static access keys, or an IAM role Landfall assumes (no long-lived keys leave your account)',
      },
      { key: 'region', label: 'Region', type: 'text' as const, required: true, help: 'e.g. us-east-1' },
      {
        key: 'endpoint',
        label: 'Endpoint override',
        type: 'url' as const,
        required: false,
        help: 'Leave blank for real AWS. Set only to point at a compatible endpoint (e.g. a sandbox).',
      },
      { key: 'roleArn', label: 'Role ARN', type: 'text' as const, required: false, help: 'Required when Authentication is "role"' },
      { key: 'accessKeyId', label: 'Access key id', type: 'text' as const, required: false, help: 'Required when Authentication is "keys"' },
      { key: 'secretAccessKey', label: 'Secret access key', type: 'secret' as const, required: false },
      { key: 'sessionToken', label: 'Session token', type: 'secret' as const, required: false, help: 'Only for temporary credentials' },
      { key: 'externalId', label: 'External id', type: 'secret' as const, required: false, help: 'Recommended when Authentication is "role"' },
    ],
  };

  constructor(private readonly stsFactory: StsClientFactory = defaultStsFactory) {}

  /**
   * FR-027: a real authentication check against AWS, run BEFORE the connection is
   * persisted. A connection that cannot authenticate must not be silently
   * accepted and left to fail later inside an incident, so every failure path
   * returns AWS's own message — which is what makes it actionable ("The security
   * token included in the request is invalid" tells an administrator far more
   * than "verification failed").
   *
   * The returned `detail` carries the account id on success so the administrator
   * can confirm they connected the account they meant to. Nothing can detect a
   * plausible-but-wrong account automatically (spec, Edge Cases) — showing the
   * account id is the honest best available signal.
   */
  async verify(config: IntegrationConfigValues, _ctx: VerifyContext): Promise<HealthResult> {
    const parsed = readAwsConnection(config);
    if (!parsed.ok) return { ok: false, status: 'failed', detail: parsed.detail };
    const conn = parsed.value;

    try {
      const credentials = await this.resolveCredentials(conn);
      const sts = this.stsFactory({ region: conn.region, endpoint: conn.endpoint, credentials });
      const identity = await sts.send(new GetCallerIdentityCommand({}));
      const account = identity.Account ?? 'unknown';
      return {
        ok: true,
        status: 'connected',
        detail: `Authenticated to AWS account ${account} in ${conn.region}${conn.authMode === 'role' ? ` via ${conn.roleArn}` : ''}`,
      };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  /**
   * The credentials a client should be built with. For `keys`, the user's own.
   * For `role`, short-lived credentials from STS AssumeRole — which is the point
   * of FR-026(b): the customer never hands over a long-lived key, and what
   * Landfall holds expires on its own.
   *
   * 079 (FR-013): with `memberAccountId`, the management connection's own role
   * is assumed first, then CHAINED into the declared member account's role
   * (`arn:…:<accountId>:role/<memberRoleName>`). The member must be declared —
   * an undeclared account throws (fail closed; the resolver refuses it as
   * `unknown-account` before ever reaching here, this is defense-in-depth).
   */
  async resolveCredentials(
    conn: AwsConnectionConfig,
    memberAccountId?: string,
  ): Promise<AwsStaticCredentials | undefined> {
    const base = await this.resolveConnectionCredentials(conn);
    if (!memberAccountId) return base;

    if (!conn.memberRoleName || !conn.memberAccounts?.some((m) => m.accountId === memberAccountId)) {
      throw new Error(`unknown-account: ${memberAccountId} is not a declared member of this connection`);
    }
    // Chain: the management role's short-lived credentials assume the member role.
    return this.assume(
      this.stsFactory({ region: conn.region, endpoint: conn.endpoint, credentials: base }),
      memberRoleArn(memberAccountId, conn.memberRoleName),
      undefined,
    );
  }

  /** The connection's OWN credentials (pre-079 behavior, byte-identical). */
  private async resolveConnectionCredentials(
    conn: AwsConnectionConfig,
  ): Promise<AwsStaticCredentials | undefined> {
    if (conn.authMode === 'keys') return conn.credentials;
    return this.assume(
      this.stsFactory({ region: conn.region, endpoint: conn.endpoint, credentials: conn.credentials }),
      conn.roleArn,
      conn.externalId,
    );
  }

  private async assume(
    sts: Pick<STSClient, 'send'>,
    roleArn: string | undefined,
    externalId: string | undefined,
  ): Promise<AwsStaticCredentials> {
    const res = await sts.send(
      new AssumeRoleCommand({
        RoleArn: roleArn,
        RoleSessionName: ASSUME_ROLE_SESSION_NAME,
        ...(externalId ? { ExternalId: externalId } : {}),
      }),
    );
    const c = res.Credentials;
    if (!c?.AccessKeyId || !c.SecretAccessKey) {
      // Fail closed rather than fall through to the SDK's default chain, which
      // would silently pick up the PLATFORM's own AWS identity — an env-sourced
      // credential serving a tenant read, which FR-028 forbids outright.
      throw new Error(`AssumeRole ${roleArn ?? ''} returned no usable credentials`);
    }
    return {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      ...(c.SessionToken ? { sessionToken: c.SessionToken } : {}),
    };
  }
}
