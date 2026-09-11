// security-iam-inventory.ts — 627-aws-security-signals (senior design review S5).
//
// A typed, importable inventory of the IAM actions GuardDuty/Security Hub/WAFv2 need,
// for the least-privilege permission-policy generator epic #604/story #607 is building
// in PARALLEL. This feature documents and exposes the inventory; it does not implement,
// call, or block on anything from that effort (research.md R9) — no import here reaches
// into #604/#607's code (which does not exist yet), and nothing in #604/#607 is required
// for this file to exist or be correct. The relationship is purely "a future consumer
// MAY import this," never the reverse.
//
// Each entry is a distinct, separate OPT-IN scope — not folded into the AWS connection's
// existing default/core scope (`cloudwatch:ListMetrics`/`GetMetricData`/
// `GetMetricStatistics`, `logs:DescribeLogGroups`/`DescribeLogStreams`/`FilterLogEvents`) —
// matching how the connection's already-optional ELB/ECS/CloudTrail actions are marked in
// `cloudwatch.plugin.ts`'s own code comments today.
//
// `resource` states what CAN be restricted per the AWS IAM action reference, not what this
// feature itself restricts (this feature requests only read access; a policy DOCUMENT is
// #607's job, not this file's).

/** One IAM action inventory row for one signals source. */
export interface SecurityIamInventoryEntry {
  /** The signals source id this action set backs (`GuardDutyPlugin.source`, etc.). */
  readonly source: string;
  /** The IAM actions this source's operations require, fully qualified. */
  readonly actions: readonly string[];
  /** The narrowest IAM `Resource` value the AWS IAM action reference allows for every
   * action above. `'*'` when none of the actions support resource-level restriction. */
  readonly resource: string;
  readonly notes?: string;
}

export const SECURITY_IAM_INVENTORY: readonly SecurityIamInventoryEntry[] = [
  {
    source: 'guardduty',
    actions: ['guardduty:ListDetectors', 'guardduty:ListFindings', 'guardduty:GetFindings'],
    resource: '*',
    notes:
      'Account/region-scoped; none of the three actions support resource-level (per-detector ARN) ' +
      'restriction per the AWS IAM action reference. ListDetectors is required beyond story #631\'s ' +
      'named two — it is the only way to obtain the DetectorId ListFindings/GetFindings need (research.md R7).',
  },
  {
    source: 'securityhub',
    actions: ['securityhub:GetFindings'],
    resource: '*',
    notes: 'Account/region-scoped; GetFindings does not support resource-level restriction.',
  },
  {
    source: 'wafv2',
    actions: ['wafv2:ListWebACLs', 'wafv2:GetSampledRequests'],
    resource: '*',
    notes:
      'ListWebACLs is account/scope-level only (no resource-level restriction). GetSampledRequests ' +
      'DOES accept a resource-level Web ACL ARN ' +
      '(arn:aws:wafv2:<region>:<account-id>:<scope-path>/webacl/<name>/<id>) if a future least-' +
      'privilege policy wants to restrict to specific Web ACLs rather than `*`.',
  },
];
