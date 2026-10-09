// create-incident.spec.ts — 2026-09-28 (room copy and declare): the body of
// `POST /o/:slug/incidents`. A person declaring an incident names it and may
// set a severity and a short description; an empty body still creates an
// untitled incident, so every caller that sends none keeps working.
import {
  CreateIncidentSchema,
  INCIDENT_DESCRIPTION_MAX,
  INCIDENT_SEVERITIES,
  INCIDENT_TITLE_MAX,
  SeverityChangedPayloadSchema,
  isIncidentSeverity,
} from '../src';

describe('CreateIncidentSchema', () => {
  it('accepts no body at all (the pre-dialog callers)', () => {
    expect(CreateIncidentSchema.safeParse(undefined)).toEqual({ success: true, data: {} });
    expect(CreateIncidentSchema.safeParse(null)).toEqual({ success: true, data: {} });
    expect(CreateIncidentSchema.safeParse({})).toEqual({ success: true, data: {} });
  });

  it('trims the title and description and keeps a known severity', () => {
    const r = CreateIncidentSchema.safeParse({ title: '  Checkout errors  ', severity: 'sev2', description: ' 5xx on /pay ' });
    expect(r).toEqual({ success: true, data: { title: 'Checkout errors', severity: 'sev2', description: '5xx on /pay' } });
  });

  it('rejects a blank title, an unknown severity and over-long text', () => {
    expect(CreateIncidentSchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(CreateIncidentSchema.safeParse({ title: 'x', severity: 'critical' }).success).toBe(false);
    expect(CreateIncidentSchema.safeParse({ title: 'x'.repeat(INCIDENT_TITLE_MAX + 1) }).success).toBe(false);
    expect(
      CreateIncidentSchema.safeParse({ title: 'x', description: 'y'.repeat(INCIDENT_DESCRIPTION_MAX + 1) }).success,
    ).toBe(false);
  });

  it('strips keys it does not know rather than failing on them', () => {
    const r = CreateIncidentSchema.safeParse({ title: 'x', source: 'collab-harness' });
    expect(r).toEqual({ success: true, data: { title: 'x' } });
  });
});

describe('severities', () => {
  it('are sev1..sev4, most severe first', () => {
    expect([...INCIDENT_SEVERITIES]).toEqual(['sev1', 'sev2', 'sev3', 'sev4']);
    expect(isIncidentSeverity('sev3')).toBe(true);
    expect(isIncidentSeverity('SEV3')).toBe(false);
    expect(isIncidentSeverity(undefined)).toBe(false);
  });

  it('a severity.changed payload names a known severity and may carry the previous one', () => {
    expect(SeverityChangedPayloadSchema.safeParse({ severity: 'sev1', previous: 'sev3' }).success).toBe(true);
    expect(SeverityChangedPayloadSchema.safeParse({ severity: 'sev1', previous: null }).success).toBe(true);
    expect(SeverityChangedPayloadSchema.safeParse({ severity: 'high' }).success).toBe(false);
  });
});
