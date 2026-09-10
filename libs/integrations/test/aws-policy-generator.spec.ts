// aws-policy-generator.spec.ts — 604-aws-iam-onboarding (Stories 2-3 / issues
// #606-#607, T012/T016). Pure functions, no I/O.
import {
  buildTrustPolicy,
  buildPermissionPolicy,
  BASE_ACTIONS,
  ARCHITECTURE_MAP_ACTIONS,
  OPTIONAL_ACTIONS,
} from '../src';

describe('buildTrustPolicy (Story 2, T012)', () => {
  it('names the given principal and external id in the standard AWS trust-policy shape', () => {
    const doc = buildTrustPolicy(
      'arn:aws:iam::692539599137:role/landfall-dev-app-instance',
      'ext-id-value',
    ) as { Version: string; Statement: Array<Record<string, unknown>> };

    expect(doc).toEqual({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { AWS: 'arn:aws:iam::692539599137:role/landfall-dev-app-instance' },
          Action: 'sts:AssumeRole',
          Condition: { StringEquals: { 'sts:ExternalId': 'ext-id-value' } },
        },
      ],
    });
  });

  it('is a pure function — no I/O, deterministic for the same inputs', () => {
    const a = buildTrustPolicy('arn:aws:iam::1:role/r', 'x');
    const b = buildTrustPolicy('arn:aws:iam::1:role/r', 'x');
    expect(a).toEqual(b);
  });
});

describe('buildPermissionPolicy (Story 3, T016)', () => {
  it('the default request (no log groups, no addons) grants exactly the six base actions', () => {
    const { document, notes } = buildPermissionPolicy();
    const allActions = document.Statement.flatMap((s) => s.Action);
    expect(allActions.sort()).toEqual([...BASE_ACTIONS].sort());
    expect(document.Statement).toHaveLength(3); // Metrics, LogsDiscovery, LogsRead — no addons
  });

  it('LandfallCloudWatchMetrics is always account-wide, with the AWS-limitation note present', () => {
    const { document, notes } = buildPermissionPolicy();
    const metrics = document.Statement.find((s) => s.Sid === 'LandfallCloudWatchMetrics')!;
    expect(metrics.Resource).toBe('*');
    expect(metrics.Action).toEqual(['cloudwatch:ListMetrics', 'cloudwatch:GetMetricData', 'cloudwatch:GetMetricStatistics']);
    expect(notes.some((n) => n.includes('do not support resource-level scoping'))).toBe(true);
  });

  it('LandfallCloudWatchLogsDiscovery (DescribeLogGroups) is UNCONDITIONALLY account-wide, even when log groups are named', () => {
    const { document, notes } = buildPermissionPolicy({ logGroupArns: ['arn:aws:logs:us-east-1:1:log-group:/my-app'] });
    const discovery = document.Statement.find((s) => s.Sid === 'LandfallCloudWatchLogsDiscovery')!;
    expect(discovery.Action).toEqual(['logs:DescribeLogGroups']);
    expect(discovery.Resource).toBe('*');
    expect(notes.some((n) => n.includes('DescribeLogGroups is an AWS list operation'))).toBe(true);
  });

  it('with no log groups named, LandfallCloudWatchLogsRead falls back to "*" and the fallback note is present', () => {
    const { document, notes } = buildPermissionPolicy();
    const read = document.Statement.find((s) => s.Sid === 'LandfallCloudWatchLogsRead')!;
    expect(read.Action).toEqual(['logs:DescribeLogStreams', 'logs:FilterLogEvents']);
    expect(read.Resource).toBe('*');
    expect(notes.some((n) => n.includes('No log group was named'))).toBe(true);
  });

  it('with log groups named, LandfallCloudWatchLogsRead is scoped to exactly those ARNs, normalized to end in ":*"', () => {
    const { document, notes } = buildPermissionPolicy({
      logGroupArns: ['arn:aws:logs:us-east-1:1:log-group:/my-app', 'arn:aws:logs:us-east-1:1:log-group:/already-starred:*'],
    });
    const read = document.Statement.find((s) => s.Sid === 'LandfallCloudWatchLogsRead')!;
    expect(read.Resource).toEqual([
      'arn:aws:logs:us-east-1:1:log-group:/my-app:*',
      'arn:aws:logs:us-east-1:1:log-group:/already-starred:*',
    ]);
    expect(notes.some((n) => n.includes('No log group was named'))).toBe(false);
  });

  it('addons:["architecture-map"] appends its own, separately-labeled statement — never merged into the base grant', () => {
    const { document } = buildPermissionPolicy({ addons: ['architecture-map'] });
    expect(document.Statement).toHaveLength(4);
    const addon = document.Statement.find((s) => s.Sid === 'LandfallArchitectureMap')!;
    expect(addon.Action.sort()).toEqual([...ARCHITECTURE_MAP_ACTIONS].sort());
    expect(addon.Resource).toBe('*');
  });

  it('addons:["optional-capabilities"] appends its own, separately-labeled statement', () => {
    const { document } = buildPermissionPolicy({ addons: ['optional-capabilities'] });
    expect(document.Statement).toHaveLength(4);
    const addon = document.Statement.find((s) => s.Sid === 'LandfallOptionalCapabilities')!;
    expect(addon.Action.sort()).toEqual([...OPTIONAL_ACTIONS].sort());
  });

  it('both addons together produce three base statements plus two DISTINCT addon statements — never merged into each other', () => {
    const { document } = buildPermissionPolicy({ addons: ['architecture-map', 'optional-capabilities'] });
    expect(document.Statement).toHaveLength(5);
    const sids = document.Statement.map((s) => s.Sid);
    expect(sids).toEqual([
      'LandfallCloudWatchMetrics',
      'LandfallCloudWatchLogsDiscovery',
      'LandfallCloudWatchLogsRead',
      'LandfallArchitectureMap',
      'LandfallOptionalCapabilities',
    ]);
  });

  it('an unrecognized addon id is ignored, not a 400/thrown error (forward-compatible)', () => {
    const { document } = buildPermissionPolicy({ addons: ['not-a-real-addon' as never] });
    expect(document.Statement).toHaveLength(3);
  });

  it('is a pure function — no I/O, deterministic for the same inputs', () => {
    const a = buildPermissionPolicy({ addons: ['architecture-map'] });
    const b = buildPermissionPolicy({ addons: ['architecture-map'] });
    expect(a).toEqual(b);
  });
});
