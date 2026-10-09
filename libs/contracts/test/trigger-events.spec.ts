// trigger-events.spec.ts — story #207, tasks T003 (#379) / T004 (#380).
//
// The Opsgenie vocabulary is four literal strings and a two-field payload, so
// the only thing worth testing is the part that is a PROMISE rather than a
// value: that adding it broke nothing. Every pre-existing member of both enums
// is asserted here by name, because a union member silently disappearing in a
// later edit would fail at the call site of some unrelated feature (feature
// 002's `token`, feature 040's `sns`) rather than here.
import {
  TRIGGER_EVENT_TYPES,
  TriggerSourceSchema,
  IncidentTriggeredPayloadSchema,
  OpsgenieAlertActionPayloadSchema,
} from '../src/trigger-events';
import {
  INTERNAL_TRIGGER_SOURCES,
  TRIGGER_PROVIDER_IDS,
  TRIGGER_SOURCES,
  isTriggerProviderId,
  isTriggerSource,
} from '../src/trigger-sources';

describe('TriggerSourceSchema', () => {
  // ── ONE VOCABULARY (pluggable-core US4, research.md R17; closes #320) ──────
  // This block used to name members one by one and assert that `grafana` was
  // refused, because `grafana` had no ingest path. It now has one (a Grafana
  // `TriggerProvider`), and the enum is BUILT from `TRIGGER_SOURCES` rather
  // than spelled twice, so the property worth pinning is no longer "these
  // members exist" but "the schema admits exactly that list and nothing else".
  // The registry-side half — that the list equals the registered provider ids
  // plus the two internal sources — lives next to the registry
  // (`apps/core-api/src/triggers/providers/providers.spec.ts`).
  it('accepts exactly the ordered TRIGGER_SOURCES list', () => {
    expect([...TriggerSourceSchema.options]).toEqual([...TRIGGER_SOURCES]);
    for (const source of TRIGGER_SOURCES) {
      expect(TriggerSourceSchema.parse(source)).toBe(source);
    }
  });

  it('is the provider ids followed by the internal sources (person- or poller-originated)', () => {
    expect([...TRIGGER_SOURCES]).toEqual([...TRIGGER_PROVIDER_IDS, ...INTERNAL_TRIGGER_SOURCES]);
    // specs/20260825-vendor-status-watch: 'vendor-status' joins as a third internal source — a
    // background poller, not a person, but with the same "no webhook auth mode" shape.
    expect([...INTERNAL_TRIGGER_SOURCES]).toEqual(['manual', 'edge-investigation', 'vendor-status', 'heartbeat']);
    // Every member that predates this feature is still here, by name — a
    // union member silently disappearing would fail at some unrelated call
    // site rather than here.
    for (const source of [
      'datadog',
      'cloudwatch',
      'manual',
      'edge-investigation',
      'pagerduty',
      'opsgenie',
      'coralogix',
      'github',
      'sentry',
      'alertmanager',
      'buzz',
    ]) {
      expect(TRIGGER_SOURCES).toContain(source);
    }
    // The members this feature and its follow-ons admitted, together with their ingest paths.
    expect(TRIGGER_PROVIDER_IDS).toContain('grafana');
    expect(TRIGGER_PROVIDER_IDS).toContain('remote');
  });

  it('accepts coralogix', () => {
    expect(TriggerSourceSchema.parse('coralogix')).toBe('coralogix');
    // 20260905-104436-buzz-acp-integration (US4): additive widening, same as every member.
    expect(TriggerSourceSchema.parse('buzz')).toBe('buzz');
    // 20260906-204144-data-source-sdk (US4): the generic remote source, same additive widening.
    expect(TriggerSourceSchema.parse('remote')).toBe('remote');
  });

  it('is still a closed vocabulary', () => {
    // An unregistered id is refused, as is the empty string. The vocabulary is
    // CLOSED: widening it means adding a provider (R17), never a string here.
    expect(() => TriggerSourceSchema.parse('bogus')).toThrow();
    expect(() => TriggerSourceSchema.parse('')).toThrow();
    expect(() => TriggerSourceSchema.parse('nagios')).toThrow();
    expect(isTriggerSource('bogus')).toBe(false);
    expect(isTriggerProviderId('manual')).toBe(false);
    expect(isTriggerProviderId('grafana')).toBe(true);
  });
});

describe('IncidentTriggeredPayloadSchema.ingest', () => {
  const base = {
    source: 'opsgenie' as const,
    title: 'Checkout API 5xx',
    entity: { kind: 'service', id: 'checkout-api' },
    rawSummary: 'P1 · checkout-api',
  };

  it('accepts an opsgenie-ingested trigger payload end to end', () => {
    expect(
      IncidentTriggeredPayloadSchema.parse({ ...base, ingest: 'opsgenie' }),
    ).toEqual({ ...base, ingest: 'opsgenie' });
  });

  it('accepts the vendor-status poller\'s "internal" credential path (specs/20260825-vendor-status-watch, M4)', () => {
    expect(
      IncidentTriggeredPayloadSchema.parse({
        ...base,
        source: 'vendor-status',
        ingest: 'internal',
      }).ingest,
    ).toBe('internal');
  });

  it('still accepts every credential path that predates story #207', () => {
    for (const ingest of ['token', 'session', 'sns', 'pagerduty', 'buzz']) {
      expect(
        IncidentTriggeredPayloadSchema.parse({
          ...base,
          source: 'datadog',
          ingest,
        }).ingest,
      ).toBe(ingest);
    }
  });

  it('rejects an unknown credential path', () => {
    expect(() =>
      IncidentTriggeredPayloadSchema.parse({ ...base, ingest: 'webhook' }),
    ).toThrow();
  });
});

describe('TRIGGER_EVENT_TYPES', () => {
  it('carries the two Opsgenie action event types', () => {
    expect(TRIGGER_EVENT_TYPES.OPSGENIE_ALERT_ACKNOWLEDGED).toBe(
      'opsgenie.alert.acknowledged',
    );
    expect(TRIGGER_EVENT_TYPES.OPSGENIE_ALERT_CLOSED).toBe(
      'opsgenie.alert.closed',
    );
  });

  it('leaves the feature-002 event types untouched', () => {
    expect(TRIGGER_EVENT_TYPES.INCIDENT_TRIGGERED).toBe('incident.triggered');
    expect(TRIGGER_EVENT_TYPES.SEVERITY_PROPOSED).toBe('severity.proposed');
    expect(TRIGGER_EVENT_TYPES.SIGNAL_THRESHOLD_CROSSED).toBe(
      'signal.threshold_crossed',
    );
    expect(TRIGGER_EVENT_TYPES.CHANGE_DETECTED).toBe('change.detected');
  });

  it('does not reuse status.changed for an Opsgenie action (FR-008)', () => {
    // The whole point of two dedicated types: "Opsgenie closed the alert" must
    // stay distinguishable from "a human resolved the incident in Landfall".
    expect(Object.values(TRIGGER_EVENT_TYPES)).not.toContain('status.changed');
  });
});

describe('OpsgenieAlertActionPayloadSchema', () => {
  const payload = {
    opsgenieAlertId: '1a2b3c4d-0000-1111-2222-333344445555',
    actionAt: '2026-08-07T21:14:00.000Z',
  };

  it('accepts an action payload', () => {
    expect(OpsgenieAlertActionPayloadSchema.parse(payload)).toEqual(payload);
  });

  it('requires both fields', () => {
    expect(() =>
      OpsgenieAlertActionPayloadSchema.parse({
        opsgenieAlertId: payload.opsgenieAlertId,
      }),
    ).toThrow();
    expect(() =>
      OpsgenieAlertActionPayloadSchema.parse({ actionAt: payload.actionAt }),
    ).toThrow();
  });

  it('does not coerce a non-string alert id', () => {
    // Opsgenie alert ids are opaque strings; accepting a number here would let
    // a normalizer hand a coerced value to the OpsgenieAlertLink lookup key.
    expect(() =>
      OpsgenieAlertActionPayloadSchema.parse({ ...payload, opsgenieAlertId: 7 }),
    ).toThrow();
  });
});
