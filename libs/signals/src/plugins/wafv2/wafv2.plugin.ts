// WAFv2 read-only source plugin (627-aws-security-signals, US3 / issue #633).
//
// Reads the account's WAFv2 Web ACLs and sampled/blocked requests through the SAME `'aws'`
// stored connection every other AWS-backed plugin reads. RAW passthrough only (spec FR-005).
//
// Two AWS API constraints this plugin handles explicitly (never left for the caller to know):
//   1. CloudFront-scoped Web ACLs exist only on the `us-east-1` API surface, regardless of the
//      connection's configured region (research.md R5) — this plugin holds TWO WAFV2Client
//      instances and picks between them per-call based on the caller-supplied `Scope`.
//   2. `GetSampledRequests` accepts a nested `TimeWindow: { StartTime, EndTime }`, not flat
//      top-level fields (research.md R6) — `dispatch()` does this translation, matching
//      CloudWatchPlugin's own flat-to-Date coercion pattern.
//   3. `GetSampledRequests` only serves the last 3 hours: AWS silently CLAMPS an older
//      `StartTime` rather than erroring (research.md R12/M4) — this plugin detects that BEFORE
//      sending (comparing the requested `StartTime` to `Date.now() - 3h`, the bound AWS's own
//      SDK type docs state) and marks the result `partial: true` rather than silently
//      mispresenting a shorter, unrequested window as a full answer.

import {
  WAFV2Client,
  ListWebACLsCommand,
  GetSampledRequestsCommand,
  type ListWebACLsCommandInput,
  type GetSampledRequestsCommandInput,
} from '@aws-sdk/client-wafv2';

import { awsEndpointGuard } from '@landfall/net-policy';
import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { registerWindows, type WindowSpec } from '../../model/window';
import { rawResult } from '../plugin';
import type { AwsPluginConfig } from '../cloudwatch/cloudwatch.plugin';

export type { AwsPluginConfig };

/** AWS's own documented bound (`GetSampledRequestsRequest.TimeWindow`'s SDK type doc): "You
 * can specify any time range in the previous three hours. If you specify a start time that's
 * earlier than three hours ago, WAF sets it to three hours ago." research.md R12/M4. */
const SAMPLED_REQUESTS_LOOKBACK_MS = 3 * 60 * 60 * 1000;

/** WAFv2's CloudFront scope is served ONLY from this region, regardless of the connection's
 * own configured region (research.md R5). */
const CLOUDFRONT_REGION = 'us-east-1';

function toDate(value: unknown): Date | undefined {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  return undefined;
}

/** Read-only plugin for the `wafv2` source. Owns TWO `WAFV2Client` instances — one built from
 * the connection's own region, one pinned to `us-east-1` for CLOUDFRONT-scope calls. */
export class WafV2Plugin {
  readonly source = 'wafv2';

  static readonly WINDOWS: Record<string, WindowSpec> = {
    getSampledRequests: { start: 'StartTime', end: 'EndTime', format: 'date' },
  };

  private readonly regional: WAFV2Client;
  private readonly cloudfront: WAFV2Client;

  constructor(config: AwsPluginConfig) {
    const baseConfig = {
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        ...(config.sessionToken ? { sessionToken: config.sessionToken } : {}),
      },
      // specs/334-aws-endpoint-guard: see cloudwatch.plugin.ts's identical field for why.
      requestHandler: awsEndpointGuard(config.allowInsecureEndpoint ?? false),
    };
    this.regional = new WAFV2Client({ ...baseConfig, region: config.region });
    // Overriding ONLY region: same credentials, same (LocalStack) endpoint override when
    // present — the CloudFront/us-east-1 split is a real-AWS-only concern (research.md R5).
    this.cloudfront = new WAFV2Client({ ...baseConfig, region: CLOUDFRONT_REGION });
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listWebAcls',
        kind: 'changes',
        description:
          'WAFv2 ListWebACLs — DISCOVER Web ACLs in a scope (REGIONAL or CLOUDFRONT). REGIONAL is ' +
          "scoped to the connection's configured region; an empty result can mean \"no Web ACLs\" OR " +
          '"wrong region for this account\'s actual resources" (research.md S3).',
        params: {
          Scope: '"REGIONAL" | "CLOUDFRONT" (required — CLOUDFRONT is always served from us-east-1, research.md R5)',
          Limit: 'optional, max ACLs per page',
          NextMarker: 'optional pagination token',
        },
      },
      {
        operation: 'getSampledRequests',
        kind: 'changes',
        window: WafV2Plugin.WINDOWS['getSampledRequests'],
        description:
          'WAFv2 GetSampledRequests — sampled/blocked requests for one Web ACL + rule over a time ' +
          'window. AWS serves ONLY THE LAST 3 HOURS: a StartTime older than that is silently ' +
          'CLAMPED (not rejected) by AWS — the result is flagged partial:true with the actual ' +
          'window served when this is detected (research.md R12/M4).',
        params: {
          WebAclArn: 'required — from listWebAcls',
          RuleMetricName: 'required — the rule (or "ALL"/the ACL default metric name) to sample',
          Scope: '"REGIONAL" | "CLOUDFRONT" (required, selects which internal client is used)',
          StartTime:
            'window start (RFC3339 or epoch) — translated into the nested TimeWindow.StartTime AWS ' +
            'actually requires (research.md R6). MUST be within the last 3 hours or AWS clamps it ' +
            '(research.md R12/M4).',
          EndTime: 'window end, same translation',
          MaxItems: 'required by AWS — max sampled requests to return (max 500)',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    if (operation === 'getSampledRequests') {
      return this.invokeGetSampledRequests(params);
    }
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Scope-aware client selection (research.md R5). Throws before either client is touched on
   * an unrecognized scope. */
  private clientFor(scope: unknown): WAFV2Client {
    if (scope === 'CLOUDFRONT') return this.cloudfront;
    if (scope === 'REGIONAL') return this.regional;
    throw new Error('wafv2: Scope must be "REGIONAL" or "CLOUDFRONT"');
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'listWebAcls':
        return this.clientFor(params['Scope']).send(
          new ListWebACLsCommand({ ...params } as unknown as ListWebACLsCommandInput),
        );
      default:
        throw new Error(`Unknown wafv2 operation: ${operation}`);
    }
  }

  /**
   * `getSampledRequests` needs its own path: (1) the flat StartTime/EndTime → nested
   * TimeWindow translation (research.md R6), and (2) the pre-call 3-hour clamp detection
   * (research.md R12/M4) — the RAW payload is still returned unmodified either way; the clamp
   * check only adds `partial`/`error` metadata alongside it.
   */
  private async invokeGetSampledRequests(params: Record<string, unknown>): Promise<RawResult> {
    const requestedStart = toDate(params['StartTime']);
    const requestedEnd = toDate(params['EndTime']);
    const { StartTime: _start, EndTime: _end, ...rest } = params;
    const input = {
      ...rest,
      TimeWindow: { StartTime: requestedStart, EndTime: requestedEnd },
    } as unknown as GetSampledRequestsCommandInput;

    const raw = await this.clientFor(params['Scope']).send(new GetSampledRequestsCommand(input));

    const clampThreshold = Date.now() - SAMPLED_REQUESTS_LOOKBACK_MS;
    if (requestedStart && requestedStart.getTime() < clampThreshold) {
      return {
        ...rawResult(this.source, 'getSampledRequests', params, raw),
        partial: true,
        error:
          `requested StartTime (${requestedStart.toISOString()}) is more than 3 hours before now; ` +
          'AWS\'s GetSampledRequests API only honors the last 3 hours and does not serve an older ' +
          'start — the returned SampledRequests, if any, do not cover the full requested window.',
      };
    }
    return rawResult(this.source, 'getSampledRequests', params, raw);
  }
}

registerWindows('wafv2', WafV2Plugin.WINDOWS);
