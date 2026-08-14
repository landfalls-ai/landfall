// The incident tile feature: known trigger sources get a real display label,
// and an unrecognized one still renders something honest rather than nothing.
import { alertSourceLabel } from './alertSourceLabel';

describe('alertSourceLabel', () => {
  it.each([
    ['datadog', 'Datadog'],
    ['cloudwatch', 'AWS CloudWatch'],
    ['pagerduty', 'PagerDuty'],
    ['opsgenie', 'Opsgenie'],
    ['coralogix', 'Coralogix'],
    ['grafana', 'Grafana'],
    ['edge-investigation', 'Declared from CLI'],
    ['manual', 'Manually declared'],
  ])('labels %s as %s', (source, label) => {
    expect(alertSourceLabel(source)).toBe(label);
  });

  it('falls back to the raw value for an unrecognized source, never blank', () => {
    expect(alertSourceLabel('some-future-source')).toBe('some-future-source');
  });
});
