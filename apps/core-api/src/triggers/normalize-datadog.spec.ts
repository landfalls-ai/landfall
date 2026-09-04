// normalize-datadog.spec.ts — 20260904-090804 (alert dedup and recovery): the
// Datadog webhook gains an alert identity, a delivery identity and a kind.
// Everything the normalizer produced before (title, hints, summary) is
// unchanged; the new fields are additive.
import { normalizeAutomated } from './normalize';

const documented = (overrides: Record<string, unknown> = {}) => ({
  title: '[core-api] Log volume above expected on dev',
  alert_type: 'error',
  priority: 'P3',
  body: 'core-api is logging above its expected volume on dev.',
  tags: ['service:core-api', 'env:dev'],
  link: 'https://app.datadoghq.com/monitors/123',
  ...overrides,
});

describe('normalizeDatadog — identity and kind (20260904-090804)', () => {
  it('keeps the pre-feature fields exactly', () => {
    const n = normalizeAutomated(documented());
    expect(n.source).toBe('datadog');
    expect(n.title).toBe('[core-api] Log volume above expected on dev');
    expect(n.entityHints).toEqual(['service:core-api', 'env:dev']);
    expect(n.severityHints).toEqual({ priority: 'P3', state: 'error' });
    expect(n.rawSummary).toBe('core-api is logging above its expected volume on dev.');
  });

  it('uses alert_id as the alert identity and event_id as the provider delivery id', () => {
    const n = normalizeAutomated(documented({ alert_id: '987', event_id: 'evt-1', alert_transition: 'Triggered' }));
    expect(n.externalRef).toEqual({ system: 'datadog', id: 'datadog:alert:987', deliveryId: 'evt-1', url: 'https://app.datadoghq.com/monitors/123' });
    expect(n.deliveryIdSource).toBe('provider');
    expect(n.kind).toBe('trigger');
  });

  it('falls back to title + sorted tags for the identity (tag order irrelevant) and a derived delivery id', () => {
    const a = normalizeAutomated(documented());
    const b = normalizeAutomated(documented({ tags: ['env:dev', 'service:core-api'] }));
    expect(a.externalRef?.id).toMatch(/^datadog:title:[0-9a-f]{64}$/);
    expect(b.externalRef?.id).toBe(a.externalRef?.id);
    expect(a.deliveryIdSource).toBe('derived');
    expect(a.externalRef?.deliveryId).toBe(b.externalRef?.deliveryId);
    const other = normalizeAutomated(documented({ title: 'Another monitor' }));
    expect(other.externalRef?.id).not.toBe(a.externalRef?.id);
  });

  it('a derived delivery id changes with the message; an unchanged message repeats it (never a replay key)', () => {
    const a = normalizeAutomated(documented());
    const same = normalizeAutomated(documented());
    const changed = normalizeAutomated(documented({ body: 'Log volume is back within the expected range.' }));
    expect(same.externalRef?.deliveryId).toBe(a.externalRef?.deliveryId);
    expect(changed.externalRef?.deliveryId).not.toBe(a.externalRef?.deliveryId);
  });

  it.each([
    ['Triggered', 'error', 'trigger'],
    ['Re-Triggered', 'error', 'trigger'],
    ['Warn', 'warning', 'trigger'],
    ['Re-Warn', 'warning', 'trigger'],
    ['Renotify', 'error', 'trigger'],
    ['Recovered', 'success', 'recovery'],
    ['No Data', 'info', 'no-data'],
    ['Recovered', 'error', 'recovery'], // transition wins over type
  ])('derives kind from alert_transition %s (alert_type %s) → %s', (transition, type, kind) => {
    expect(normalizeAutomated(documented({ alert_transition: transition, alert_type: type })).kind).toBe(kind);
  });

  it.each([
    ['error', 'trigger'],
    ['warning', 'trigger'],
    ['success', 'recovery'],
    ['info', 'no-data'],
    [undefined, 'trigger'],
  ])('without a transition, derives kind from alert_type %s → %s', (type, kind) => {
    expect(normalizeAutomated(documented({ alert_type: type, tags: ['service:x'] })).kind).toBe(kind);
  });
});
