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

describe('TriggerSourceSchema', () => {
  it('accepts opsgenie', () => {
    expect(TriggerSourceSchema.parse('opsgenie')).toBe('opsgenie');
  });

  it('still accepts every source that predates story #207', () => {
    for (const source of [
      'datadog',
      'cloudwatch',
      'manual',
      'edge-investigation',
      // Story #206, landed on dev while this branch was open.
      'pagerduty',
    ]) {
      expect(TriggerSourceSchema.parse(source)).toBe(source);
    }
  });

  it('accepts coralogix', () => {
    expect(TriggerSourceSchema.parse('coralogix')).toBe('coralogix');
    // 20260905-104436-buzz-acp-integration (US4): additive widening, same as every member.
    expect(TriggerSourceSchema.parse('buzz')).toBe('buzz');
    // 20260906-204144-data-source-sdk (US4): the generic remote source, same additive widening.
    expect(TriggerSourceSchema.parse('remote')).toBe('remote');
  });

  it('is still a closed vocabulary', () => {
    // ── CONSCIOUS RE-LOCK (story #412 / task #413) ───────────────────────────
    // This case used to assert that `coralogix` THROWS, guarding the enum
    // against "silently acquiring" a member of the separate `TriggerSource`
    // type in libs/triggers/src/types.ts ahead of story #320's reconciliation.
    //
    // Story #412 is that decision made deliberately and out loud: Coralogix now
    // reaches the real token-authenticated `POST /triggers` ingest path, so an
    // `incident.triggered` payload genuinely carries `source: 'coralogix'` and
    // an enum that rejected it would reject a real, correctly-normalized
    // incident. The word the original comment turned on was *silently*, and
    // this is not that.
    //
    // What the case still guards is unchanged and is the part that matters: the
    // vocabulary is CLOSED. `grafana` — the other member of that separate type,
    // which has no ingest path on this endpoint and therefore no reason to be
    // here — is still refused, as is the empty string. #320's reconciliation is
    // still #320's; this widened the enum by exactly the one member a shipped
    // ingest path needs.
    expect(() => TriggerSourceSchema.parse('grafana')).toThrow();
    expect(() => TriggerSourceSchema.parse('')).toThrow();
    expect(() => TriggerSourceSchema.parse('nagios')).toThrow();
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
