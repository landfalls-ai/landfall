// normalize-cloudwatch.spec.ts — 20260904-090804 (alert dedup and recovery):
// the CloudWatch alarm JSON already carries the alarm's identity and the state
// change's identity; the normalizer now reads them.
import { normalizeAutomated } from './normalize';

const alarm = (overrides: Record<string, unknown> = {}) => ({
  AlarmName: 'core-api-db-cpu-high',
  AlarmArn: 'arn:aws:cloudwatch:eu-west-1:123456789012:alarm:core-api-db-cpu-high',
  AWSAccountId: '123456789012',
  Region: 'EU (Ireland)',
  NewStateValue: 'ALARM',
  OldStateValue: 'OK',
  NewStateReason: 'Threshold Crossed: DbCpuUtilization > 90% for 5 datapoints',
  StateChangeTime: '2026-09-04T09:41:00.000+0000',
  Trigger: { Namespace: 'AWS/RDS', MetricName: 'CPUUtilization', Threshold: 90, Dimensions: [{ name: 'DBInstanceIdentifier', value: 'core-api-db' }] },
  ...overrides,
});

describe('normalizeCloudWatch — identity and kind (20260904-090804)', () => {
  it('keeps the pre-feature fields exactly', () => {
    const n = normalizeAutomated(alarm());
    expect(n.source).toBe('cloudwatch');
    expect(n.title).toBe('core-api-db-cpu-high');
    expect(n.entityHints).toEqual(['namespace:AWS/RDS', 'DBInstanceIdentifier:core-api-db']);
    expect(n.severityHints).toEqual({ state: 'ALARM', metric: 'CPUUtilization', threshold: 90 });
    expect(n.occurredAt).toBe('2026-09-04T09:41:00.000+0000');
  });

  it('uses the alarm ARN as the identity and state-change time + state as the provider delivery id', () => {
    const n = normalizeAutomated(alarm());
    expect(n.externalRef).toEqual({
      system: 'cloudwatch',
      id: 'cloudwatch:arn:aws:cloudwatch:eu-west-1:123456789012:alarm:core-api-db-cpu-high',
      deliveryId: '2026-09-04T09:41:00.000+0000|ALARM',
    });
    expect(n.deliveryIdSource).toBe('provider');
  });

  it('falls back to account + region + name without an ARN, and to a derived delivery id without a state-change time', () => {
    const n = normalizeAutomated(alarm({ AlarmArn: undefined, StateChangeTime: undefined }));
    expect(n.externalRef?.id).toBe('cloudwatch:123456789012:EU (Ireland):core-api-db-cpu-high');
    expect(n.deliveryIdSource).toBe('derived');
    expect(n.externalRef?.deliveryId).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['ALARM', 'trigger'],
    ['OK', 'recovery'],
    ['INSUFFICIENT_DATA', 'no-data'],
    [undefined, 'trigger'],
  ])('derives kind from NewStateValue %s → %s', (state, kind) => {
    expect(normalizeAutomated(alarm({ NewStateValue: state })).kind).toBe(kind);
  });
});
