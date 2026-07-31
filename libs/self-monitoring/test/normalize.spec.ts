// normalize.spec.ts (T026) — both payload shapes, per contracts/sns-ingest.md §5.
//
// The point of the second half of this file: `Message` is a STRING, and for the
// single most important alert in the account (the budget one) it is NOT JSON.
// A verifier that assumes `JSON.parse` succeeds crashes on exactly the alert you
// most needed to receive.
import { normalizeAlertMessage } from '../src/normalize';

const CLOUDWATCH_ALARM = JSON.stringify({
  AlarmName: 'landfall-dev-log-ingest-daily',
  AlarmArn:
    'arn:aws:cloudwatch:us-east-1:123456789012:alarm:landfall-dev-log-ingest-daily',
  NewStateValue: 'ALARM',
  OldStateValue: 'OK',
  NewStateReason:
    'Threshold Crossed: 1 datapoint [41231234.0 (30/07/26 00:00:00)] was greater than the threshold (35651584.0).',
  StateChangeTime: '2026-07-31T00:04:11.000+0000',
  Region: 'US East (N. Virginia)',
  Trigger: {
    MetricName: 'IncomingBytes',
    Namespace: 'AWS/Logs',
    Statistic: 'SUM',
    Period: 86400,
    EvaluationPeriods: 1,
    ComparisonOperator: 'GreaterThanThreshold',
    Threshold: 35651584.0,
    Dimensions: [{ name: 'LogGroupName', value: '/landfall/dev/core-api' }],
  },
});

describe('normalizeAlertMessage — CloudWatch alarm JSON (§5.1)', () => {
  it('extracts every FR-002 field a responder needs without the AWS console', () => {
    const result = normalizeAlertMessage(CLOUDWATCH_ALARM);
    expect(result).toMatchObject({
      kind: 'raise',
      shape: 'cloudwatch-alarm',
      alarmKey:
        'arn:aws:cloudwatch:us-east-1:123456789012:alarm:landfall-dev-log-ingest-daily',
      alarmName: 'landfall-dev-log-ingest-daily',
      environment: 'dev',
      previousState: 'OK',
      metric: 'IncomingBytes',
      namespace: 'AWS/Logs',
      statistic: 'SUM',
      comparisonOperator: 'GreaterThanThreshold',
      threshold: 35651584,
      period: 86400,
      dimensions: [{ name: 'LogGroupName', value: '/landfall/dev/core-api' }],
      region: 'US East (N. Virginia)',
    });
    expect((result as { reason: string }).reason).toContain('Threshold Crossed');
    expect((result as { firedAt: string }).firedAt).toBe('2026-07-31T00:04:11.000Z');
  });

  it('derives the environment from a prod alarm name', () => {
    const result = normalizeAlertMessage(
      JSON.stringify({ AlarmName: 'landfall-prod-log-ingest-daily', NewStateValue: 'ALARM' }),
    );
    expect(result).toMatchObject({ kind: 'raise', environment: 'prod' });
  });

  it('falls back to alarm:<name> when the payload carries no AlarmArn', () => {
    const result = normalizeAlertMessage(
      JSON.stringify({ AlarmName: 'no-arn-alarm', NewStateValue: 'ALARM' }),
    );
    expect(result).toMatchObject({ kind: 'raise', alarmKey: 'alarm:no-arn-alarm' });
  });

  it('accepts CloudWatch\'s capitalized Dimension keys as well as the lowercase ones', () => {
    const result = normalizeAlertMessage(
      JSON.stringify({
        AlarmName: 'a',
        NewStateValue: 'ALARM',
        Trigger: { Dimensions: [{ Name: 'LogGroupName', Value: '/x' }] },
      }),
    );
    expect(result).toMatchObject({
      dimensions: [{ name: 'LogGroupName', value: '/x' }],
    });
  });

  it('normalizes an OK notification as a RECOVERY, not a raise', () => {
    const result = normalizeAlertMessage(
      JSON.stringify({
        AlarmName: 'landfall-dev-log-ingest-daily',
        AlarmArn: 'arn:aws:cloudwatch:us-east-1:1:alarm:landfall-dev-log-ingest-daily',
        NewStateValue: 'OK',
        OldStateValue: 'ALARM',
        NewStateReason: 'Threshold no longer crossed',
        StateChangeTime: '2026-07-31T06:12:03.000+0000',
      }),
    );
    expect(result).toMatchObject({
      kind: 'recover',
      previousState: 'ALARM',
      recoveredAt: '2026-07-31T06:12:03.000Z',
    });
  });

  it('treats INSUFFICIENT_DATA as NEITHER raise nor recover (§5.1)', () => {
    const result = normalizeAlertMessage(
      JSON.stringify({ AlarmName: 'a', NewStateValue: 'INSUFFICIENT_DATA' }),
    );
    expect(result).toEqual({
      kind: 'ignore',
      reason: 'insufficient_data',
      alarmName: 'a',
      alarmKey: 'alarm:a',
    });
  });

  it('ignores an unrecognized state value rather than guessing', () => {
    const result = normalizeAlertMessage(
      JSON.stringify({ AlarmName: 'a', NewStateValue: 'WOBBLY' }),
    );
    expect(result).toMatchObject({ kind: 'ignore', reason: 'unknown_state' });
  });

  it('uses `now` when StateChangeTime is missing or unparseable', () => {
    const now = () => Date.parse('2026-01-01T00:00:00.000Z');
    expect(
      normalizeAlertMessage(
        JSON.stringify({ AlarmName: 'a', NewStateValue: 'ALARM', StateChangeTime: 'nonsense' }),
        undefined,
        now,
      ),
    ).toMatchObject({ firedAt: '2026-01-01T00:00:00.000Z' });
  });
});

describe('normalizeAlertMessage — AWS Budgets plain text (§5.2)', () => {
  const BUDGET_TEXT = [
    'AWS Budget Notification July 31, 2026',
    'AWS Account 123456789012',
    '',
    'Dear AWS Customer,',
    '',
    'You requested that we alert you when your budget exceeded its threshold.',
    '',
    'Budget Name: landfall-combined',
    'Budget Type: Cost',
    'Budgeted Amount: $200.00',
    'Alert Type: ACTUAL',
    'Alert Threshold: > $200.00',
    'ACTUAL Amount: $201.34',
  ].join('\n');

  it('takes the TEXT path when JSON.parse fails — no crash', () => {
    const result = normalizeAlertMessage(
      BUDGET_TEXT,
      'AWS Budgets: landfall-combined has exceeded your alert threshold',
    );
    expect(result).toMatchObject({
      kind: 'raise',
      shape: 'aws-budgets',
      alarmKey: 'budget:landfall-combined:100',
      alarmName: 'landfall-combined @ 100%',
      environment: 'all',
    });
  });

  it('preserves the verbatim text on the payload so nothing is lost to degradation', () => {
    const result = normalizeAlertMessage(BUDGET_TEXT, 'AWS Budgets: landfall-combined');
    expect((result as { rawMessage: string }).rawMessage).toBe(BUDGET_TEXT);
  });

  it('carries no structured metric fields — degraded structure, honestly', () => {
    const result = normalizeAlertMessage(BUDGET_TEXT, 'AWS Budgets: landfall-combined');
    expect(result).not.toHaveProperty('metric');
    expect(result).not.toHaveProperty('threshold');
  });

  it('derives 50% and 80% thresholds as DISTINCT episode keys', () => {
    const at80 = BUDGET_TEXT.replace('Alert Threshold: > $200.00', 'Alert Threshold: > $160.00');
    expect(
      normalizeAlertMessage(at80, 'AWS Budgets: landfall-combined'),
    ).toMatchObject({ alarmKey: 'budget:landfall-combined:80' });
  });

  it('degrades to :unknown (which cannot match the allow-list) when the amounts are unparseable', () => {
    const broken = 'AWS Budget Notification\nBudget Name: landfall-combined\n';
    expect(
      normalizeAlertMessage(broken, 'AWS Budgets: landfall-combined'),
    ).toMatchObject({ alarmKey: 'budget:landfall-combined:unknown' });
  });
});

describe('normalizeAlertMessage — anything else (§5.3)', () => {
  it('ignores valid JSON that is not an alarm — never throws', () => {
    expect(normalizeAlertMessage('{"hello":"world"}')).toEqual({
      kind: 'ignore',
      reason: 'unrecognized_shape',
    });
  });

  it('ignores plain text that is not a budget notification — never throws', () => {
    expect(normalizeAlertMessage('some other service said hello')).toEqual({
      kind: 'ignore',
      reason: 'unrecognized_shape',
    });
  });

  it.each(['', '[]', 'null', '   '])('never throws on %p', (message) => {
    expect(() => normalizeAlertMessage(message)).not.toThrow();
  });
});
