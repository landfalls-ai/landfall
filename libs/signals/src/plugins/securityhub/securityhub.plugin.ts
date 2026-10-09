// Security Hub read-only source plugin (627-aws-security-signals, US2 / issue #632).
//
// Reads the account's Security Hub (ASFF) findings through the SAME `'aws'` stored connection
// every other AWS-backed plugin reads. RAW passthrough only (spec FR-005). Unlike GuardDuty, no
// discovery operation is needed: `GetFindings` is directly callable once Security Hub is
// enabled — there is no per-account identifier analogous to GuardDuty's `DetectorId`.

import {
  SecurityHubClient,
  GetFindingsCommand,
  type GetFindingsCommandInput,
} from '@aws-sdk/client-securityhub';

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { rawResult } from '../plugin';
import { awsEndpointGuard } from '@landfall/net-policy';
import type { AwsPluginConfig } from '../cloudwatch/cloudwatch.plugin';

export type { AwsPluginConfig };

/** Read-only plugin for the `securityhub` source. Owns its own `SecurityHubClient`, built
 * from the same injected endpoint/region/credentials shape every AWS-backed plugin uses. */
export class SecurityHubPlugin {
  readonly source = 'securityhub';

  private readonly securityHub: SecurityHubClient;

  constructor(config: AwsPluginConfig) {
    this.securityHub = new SecurityHubClient({
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      region: config.region,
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
        operation: 'getFindings',
        kind: 'changes',
        description:
          'Security Hub GetFindings — ASFF-format findings, optionally filtered/sorted. Per-region ' +
          'unless the account is a Security Hub cross-region aggregation administrator — an empty ' +
          'result can mean "no findings" OR "wrong region/not an aggregation admin" (research.md S3).',
        params: {
          Filters: 'optional Security Hub AwsSecurityFindingFilters object, passed through verbatim',
          SortCriteria: 'optional [{ Field, SortOrder }]',
          MaxResults: 'optional, max findings per page (Security Hub caps at 100)',
          NextToken: 'optional pagination token',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Only `GetFindingsCommand` — structurally read-only, verified by
   * `securityhub-read-only.spec.ts`. */
  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'getFindings':
        return this.securityHub.send(new GetFindingsCommand({ ...params } as unknown as GetFindingsCommandInput));
      default:
        throw new Error(`Unknown securityhub operation: ${operation}`);
    }
  }
}
