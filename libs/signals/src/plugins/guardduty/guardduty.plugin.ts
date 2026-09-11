// GuardDuty read-only source plugin (627-aws-security-signals, US1 / issue #631).
//
// Reads the account's GuardDuty findings through the SAME `'aws'` stored connection every
// other AWS-backed plugin reads (`AwsPluginConfig`, `cloudwatch/cloudwatch.plugin.ts`) — no
// new credential, no new consent flow. RAW passthrough only: every operation returns
// GuardDuty's SDK response verbatim (spec FR-005).
//
// Three operations, not the two story #631 named — `ListDetectors` is a necessary discovery
// step research.md R7 adds: `ListFindings`/`GetFindings` are both scoped to a `DetectorId`,
// a per-region, per-account identifier the caller has no way to already know.

import {
  GuardDutyClient,
  ListDetectorsCommand,
  ListFindingsCommand,
  GetFindingsCommand,
  type ListDetectorsCommandInput,
  type ListFindingsCommandInput,
  type GetFindingsCommandInput,
} from '@aws-sdk/client-guardduty';

import { awsEndpointGuard } from '@landfall/net-policy';
import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { rawResult } from '../plugin';
import type { AwsPluginConfig } from '../cloudwatch/cloudwatch.plugin';

export type { AwsPluginConfig };

/**
 * Read-only plugin for the `guardduty` source. Owns its own `GuardDutyClient`, built from
 * the same injected endpoint/region/credentials shape every AWS-backed plugin uses — never
 * exposed to callers.
 */
export class GuardDutyPlugin {
  readonly source = 'guardduty';

  private readonly guardDuty: GuardDutyClient;

  constructor(config: AwsPluginConfig) {
    this.guardDuty = new GuardDutyClient({
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      region: config.region,
      // Credentials are ALWAYS explicit — never the SDK's default provider chain (see
      // CloudWatchPlugin's identical comment: a process-wide credential cannot be correct
      // for more than one organization).
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        ...(config.sessionToken ? { sessionToken: config.sessionToken } : {}),
      },
      // specs/334-aws-endpoint-guard: see cloudwatch.plugin.ts's identical field for why.
      requestHandler: awsEndpointGuard(config.allowInsecureEndpoint ?? false),
    });
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listDetectors',
        kind: 'changes',
        description:
          'GuardDuty ListDetectors — DISCOVER the DetectorId(s) for this account/region; required ' +
          'before listFindings/getFindings. Per-region: a detector in one region is invisible from ' +
          'another — an empty result can mean "GuardDuty not enabled" OR "wrong region for this ' +
          "account's actual detector\" (research.md S3).",
        params: {
          MaxResults: 'optional, max detector ids per page',
          NextToken: 'optional pagination token',
        },
      },
      {
        operation: 'listFindings',
        kind: 'changes',
        description: 'GuardDuty ListFindings — DISCOVER finding ids matching optional criteria, for one detector.',
        params: {
          DetectorId: 'required — from listDetectors',
          FindingCriteria: 'optional GuardDuty FindingCriteria filter object, passed through verbatim',
          SortCriteria: 'optional { AttributeName, OrderBy }',
          MaxResults: 'optional, max ids per page',
          NextToken: 'optional pagination token',
        },
      },
      {
        operation: 'getFindings',
        kind: 'changes',
        description: 'GuardDuty GetFindings — full finding detail for a set of finding ids from one detector.',
        params: {
          DetectorId: 'required — from listDetectors',
          FindingIds: 'required, string[] — from listFindings',
          SortCriteria: 'optional { AttributeName, OrderBy }',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Route to the SDK read command and return its response verbatim. Only `List*`/`Get*`
   * commands — structurally read-only, verified by `guardduty-read-only.spec.ts`. */
  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'listDetectors':
        return this.guardDuty.send(new ListDetectorsCommand({ ...params } as unknown as ListDetectorsCommandInput));
      case 'listFindings':
        return this.guardDuty.send(new ListFindingsCommand({ ...params } as unknown as ListFindingsCommandInput));
      case 'getFindings':
        return this.guardDuty.send(new GetFindingsCommand({ ...params } as unknown as GetFindingsCommandInput));
      default:
        throw new Error(`Unknown guardduty operation: ${operation}`);
    }
  }
}
