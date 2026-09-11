// cortex-xdr.spec.ts — 641-cortex-xdr-integration. Direct table test for
// cortexXdrSeverity() (research.md Decision 9) and verifyCortexXdrSignature()
// (research.md Decision 7, M4/M5).

import { computeCortexXdrSignature, cortexXdrSeverity, verifyCortexXdrSignature } from '../src';

describe('cortexXdrSeverity', () => {
  it('critical -> SEV-1', () => {
    const r = cortexXdrSeverity('critical');
    expect(r.severity).toBe('SEV-1');
    expect(r.basis).toBe('cortex-xdr severity=critical');
  });

  it('high -> SEV-2', () => {
    const r = cortexXdrSeverity('high');
    expect(r.severity).toBe('SEV-2');
    expect(r.basis).toBe('cortex-xdr severity=high');
  });

  it('medium -> SEV-3', () => {
    const r = cortexXdrSeverity('medium');
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe('cortex-xdr severity=medium');
  });

  it.each(['low', 'informational'])('%s floors at SEV-4', (level) => {
    const r = cortexXdrSeverity(level);
    expect(r.severity).toBe('SEV-4');
    expect(r.basis).toBe(`cortex-xdr severity=${level}`);
  });

  it('unrecognized value floors at SEV-4', () => {
    const r = cortexXdrSeverity('something-unrecognized');
    expect(r.severity).toBe('SEV-4');
    expect(r.basis).toBe('cortex-xdr severity=something-unrecognized');
  });

  it('absent severity floors at SEV-4 with an honest basis', () => {
    const r = cortexXdrSeverity(undefined);
    expect(r.severity).toBe('SEV-4');
    expect(r.basis).toBe('cortex-xdr severity unstated');
  });

  it('is case- and whitespace-insensitive', () => {
    expect(cortexXdrSeverity('  CRITICAL  ').severity).toBe('SEV-1');
    expect(cortexXdrSeverity('High').severity).toBe('SEV-2');
  });

  it('never produces a sentry-attributed basis', () => {
    for (const level of ['critical', 'high', 'medium', 'low', 'informational', undefined, 'garbage']) {
      expect(cortexXdrSeverity(level).basis).not.toContain('sentry');
      expect(cortexXdrSeverity(level).basis).toMatch(/^cortex-xdr /);
    }
  });
});

describe('verifyCortexXdrSignature', () => {
  const rawBody = '{"incident_id":"123","creation_time":1700000000000}';
  const secret = 'a-tenant-webhook-secret';

  it('accepts a correctly-signed delivery', () => {
    const header = computeCortexXdrSignature(secret, rawBody);
    const result = verifyCortexXdrSignature({ rawBody, header, secrets: [secret] });
    expect(result.ok).toBe(true);
  });

  it('is case-insensitive on the presented header', () => {
    const header = computeCortexXdrSignature(secret, rawBody).toUpperCase();
    const result = verifyCortexXdrSignature({ rawBody, header, secrets: [secret] });
    expect(result.ok).toBe(true);
  });

  it('checks every candidate secret (multiple Cortex XDR connections)', () => {
    const header = computeCortexXdrSignature(secret, rawBody);
    const result = verifyCortexXdrSignature({ rawBody, header, secrets: ['wrong-secret', secret] });
    expect(result.ok).toBe(true);
  });

  it('rejects a missing header', () => {
    const result = verifyCortexXdrSignature({ rawBody, header: undefined, secrets: [secret] });
    expect(result).toEqual({ ok: false, reason: 'missing_signature' });
  });

  it('rejects an empty header', () => {
    const result = verifyCortexXdrSignature({ rawBody, header: '', secrets: [secret] });
    expect(result).toEqual({ ok: false, reason: 'missing_signature' });
  });

  it('rejects a malformed (non-hex, wrong-length) header before touching any secret', () => {
    const result = verifyCortexXdrSignature({ rawBody, header: 'not-a-hex-digest', secrets: [secret] });
    expect(result).toEqual({ ok: false, reason: 'malformed_signature' });
  });

  it('rejects when no secret is configured for the tenant', () => {
    const header = computeCortexXdrSignature(secret, rawBody);
    const result = verifyCortexXdrSignature({ rawBody, header, secrets: [] });
    expect(result).toEqual({ ok: false, reason: 'not_configured' });
  });

  it('rejects a well-formed but wrong signature', () => {
    const header = computeCortexXdrSignature('a-different-secret', rawBody);
    const result = verifyCortexXdrSignature({ rawBody, header, secrets: [secret] });
    expect(result).toEqual({ ok: false, reason: 'signature_invalid' });
  });

  it('rejects when the body was tampered with after signing', () => {
    const header = computeCortexXdrSignature(secret, rawBody);
    const result = verifyCortexXdrSignature({ rawBody: rawBody + 'tampered', header, secrets: [secret] });
    expect(result).toEqual({ ok: false, reason: 'signature_invalid' });
  });
});
