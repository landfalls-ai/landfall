// aws-onboarding-info.service.ts — feature 081 (issue #1168, FR-001..FR-004).
//
// The one value a customer cannot know when creating their cross-account
// read-only role is the PLATFORM principal that will assume it. This service
// answers it with ZERO deployment configuration: STS GetCallerIdentity on
// core-api's OWN default credential chain (the instance role on AWS
// deployments — the same "success proves authentication, needs no IAM
// permission" property feature 046 chose it for), mapping the assumed-role ARN
// (`arn:aws:sts::A:assumed-role/N/session`) to the role principal a trust
// policy must actually name (`arn:aws:iam::A:role/N`).
//
// An env-var override was considered and rejected (research R2): a configured
// principal can silently drift from the identity the platform actually runs
// as; GetCallerIdentity IS the identity.
//
// Honesty contract (FR-003): a deployment with no cloud identity (local dev,
// CI) answers `{available: false, reason}` at HTTP 200 — a capability answer,
// deliberately distinct from the 403 a non-admin gets. A FAILED derivation is
// never cached, so a transient IMDS hiccup does not brick the endpoint until
// restart; a SUCCESSFUL one is cached for the process lifetime (FR-002 — the
// identity of a running deployment does not change under it).
//
// Read-only, secretless, zero migrations (FR-004). No tenant data is read at
// all — the admin gate on the controller is authorization, not data scoping.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';

/** Optional DI token so tests (or a future module) can inject a fake STS
 * factory; production provides nothing and gets the SDK default chain. */
export const AWS_ONBOARDING_STS_FACTORY = 'AWS_ONBOARDING_STS_FACTORY';

export type AwsOnboardingInfo =
  | {
      available: true;
      principalArn: string;
      accountId: string;
      suggestedRegion?: string;
    }
  | { available: false; reason: string };

/** Injectable for tests; the default is the SDK's own chain — NO explicit
 * credentials, which on AWS deployments resolves to the instance role. */
export type StsFactory = () => Pick<STSClient, 'send'>;

const defaultStsFactory: StsFactory = () => new STSClient({});

/** `arn:aws:sts::A:assumed-role/N/session` → `arn:aws:iam::A:role/N`;
 * anything else (a plain IAM user/role identity) passes through unchanged. */
export function principalFromIdentityArn(arn: string): string {
  const assumed = /^arn:(aws[a-z-]*):sts::(\d{12}):assumed-role\/([^/]+)\//.exec(arn);
  if (!assumed) return arn;
  return `arn:${assumed[1]}:iam::${assumed[2]}:role/${assumed[3]}`;
}

@Injectable()
export class AwsOnboardingInfoService {
  private cached: AwsOnboardingInfo | null = null;
  private readonly stsFactory: StsFactory;

  constructor(@Optional() @Inject(AWS_ONBOARDING_STS_FACTORY) stsFactory?: StsFactory) {
    this.stsFactory = stsFactory ?? defaultStsFactory;
  }

  async info(): Promise<AwsOnboardingInfo> {
    if (this.cached) return this.cached;

    try {
      const identity = await this.stsFactory().send(new GetCallerIdentityCommand({}));
      if (!identity.Arn || !identity.Account) {
        return {
          available: false,
          reason: 'this deployment has no AWS identity to derive a principal from',
        };
      }
      const value: AwsOnboardingInfo = {
        available: true,
        principalArn: principalFromIdentityArn(identity.Arn),
        accountId: identity.Account,
        // Non-credential deployment metadata: the region core-api itself runs
        // in, as a sensible default for the customer's connection. Absent off
        // AWS; the CLI falls back to the customer's own AWS CLI default.
        suggestedRegion: process.env.AWS_REGION || undefined,
      };
      this.cached = value; // only success is cached (FR-002; failures retry)
      return value;
    } catch {
      return {
        available: false,
        reason:
          'this deployment runs with no AWS identity; automated role onboarding is unavailable — use keys-mode setup instead',
      };
    }
  }
}
