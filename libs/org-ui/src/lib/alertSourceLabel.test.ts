// The incident tile feature: known trigger sources get a real display label,
// and an unrecognized one still renders something honest rather than nothing.
import { TRIGGER_SOURCES } from '@landfall/contracts';
import { alertSourceLabel } from './alertSourceLabel';

describe('alertSourceLabel', () => {
  it.each([
    ['datadog', 'Datadog'],
    ['cloudwatch', 'AWS CloudWatch'],
    ['pagerduty', 'PagerDuty'],
    ['opsgenie', 'Opsgenie'],
    ['coralogix', 'Coralogix'],
    ['sentry', 'Sentry'],
    ['alertmanager', 'Alertmanager'],
    ['grafana', 'Grafana'],
    ['github', 'GitHub'],
    ['buzz', 'Buzz'],
    ['remote', 'Remote source'],
    ['cortex-xdr', 'Cortex XDR'],
    ['vendor-status', 'Vendor Status Watch'],
    ['heartbeat', 'Silent heartbeat'],
    ['edge-investigation', 'Declared from CLI'],
    ['manual', 'Manually declared'],
  ])('labels %s as %s', (source, label) => {
    expect(alertSourceLabel(source)).toBe(label);
  });

  it('has a real label for every trigger source the contract admits', () => {
    // `TRIGGER_SOURCES` is the one vocabulary `incident.triggered.source` is
    // typed by: the registered webhook providers plus the internal sources.
    // A member with no entry here would put its raw id on the incident tile.
    const unlabeled = TRIGGER_SOURCES.filter((source) => alertSourceLabel(source) === source);
    expect(unlabeled).toEqual([]);
  });

  it('falls back to the raw value for an unrecognized source, never blank', () => {
    expect(alertSourceLabel('some-future-source')).toBe('some-future-source');
  });
});
