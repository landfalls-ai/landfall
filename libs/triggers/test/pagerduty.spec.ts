// pagerduty.spec.ts — the gate for tasks #237/#238. Everything the public
// webhook endpoint's safety rests on is pure, so it is all provable here with no
// HTTP, no database and no clock.

import { createHmac } from 'node:crypto';
import {
  MAX_SIGNATURES,
  hexEquals,
  PAGERDUTY_EVENT_TYPES,
  normalizeTriggerLinks,
  pdTriggerLinks,
  PD_EVENT_TYPES,
  computePdSignature,
  normalizePagerDuty,
  normalizeTrigger,
  parsePdSignatureHeader,
  parsePdWebhookEnvelope,
  pdExternalRef,
  pdSeverity,
  verifyPdSignature,
} from '../src';

const SECRET = 'e93facc0-a2b0-4e1a-9d1e-6f2c8a5b4d3e';
const OTHER_SECRET = '11112222-3333-4444-5555-666677778888';

/** A representative PagerDuty Webhooks v3 `incident.triggered` delivery. */
function triggeredPayload(overrides: Record<string, unknown> = {}) {
  const { data: dataOverride, ...eventOverrides } = overrides;
  return {
    event: {
      id: '01BRB6ZQTBQ2VGL3XZ4W1MDCXH',
      event_type: 'incident.triggered',
      resource_type: 'incident',
      occurred_at: '2026-08-07T10:15:00Z',
      agent: { id: 'PWCLEMS', type: 'user_reference', summary: 'Ada' },
      client: null,
      ...eventOverrides,
      data: {
        id: 'PGR0VU2',
        type: 'incident',
        self: 'https://api.pagerduty.com/incidents/PGR0VU2',
        html_url: 'https://acme.pagerduty.com/incidents/PGR0VU2',
        number: 1234,
        status: 'triggered',
        title: 'Checkout 5xx rate above 2%',
        urgency: 'high',
        priority: { id: 'PXA1B2', summary: 'P2', type: 'priority_reference' },
        service: { id: 'PF9KMXH', summary: 'checkout-api', type: 'service_reference' },
        escalation_policy: { id: 'PT20YPA', summary: 'Checkout on-call', type: 'escalation_policy_reference' },
        ...((dataOverride as Record<string, unknown>) ?? {}),
      },
    },
  };
}

function sign(body: unknown, secret = SECRET): { raw: string; header: string } {
  const raw = JSON.stringify(body);
  return { raw, header: `v1=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}` };
}

describe('PagerDuty signature header parsing', () => {
  it('extracts a single v1 signature', () => {
    const sig = 'a'.repeat(64);
    expect(parsePdSignatureHeader(`v1=${sig}`)).toEqual([sig]);
  });

  it('extracts BOTH signatures during a secret rotation', () => {
    // PagerDuty signs with the old and the new secret while a rotation is in
    // flight. Taking only the first would break every rotation.
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    expect(parsePdSignatureHeader(`v1=${a},v1=${b}`)).toEqual([a, b]);
  });

  it('skips unknown versions rather than failing the whole header', () => {
    const v1 = 'c'.repeat(64);
    expect(parsePdSignatureHeader(`v2=deadbeef,v1=${v1}`)).toEqual([v1]);
  });

  it('drops values that are not 64 lower-case hex characters', () => {
    expect(parsePdSignatureHeader('v1=nothex')).toEqual([]);
    expect(parsePdSignatureHeader(`v1=${'a'.repeat(63)}`)).toEqual([]);
    expect(parsePdSignatureHeader(`v1=${'z'.repeat(64)}`)).toEqual([]);
  });

  it('caps how many signatures one header can buy', () => {
    const header = Array.from({ length: 50 }, () => `v1=${'a'.repeat(64)}`).join(',');
    expect(parsePdSignatureHeader(header)).toHaveLength(MAX_SIGNATURES);
  });

  it('returns nothing for an absent or empty header', () => {
    expect(parsePdSignatureHeader(undefined)).toEqual([]);
    expect(parsePdSignatureHeader('')).toEqual([]);
  });
});

describe('PagerDuty signature verification', () => {
  it('accepts a delivery signed with the configured secret', () => {
    const { raw, header } = sign(triggeredPayload());
    expect(verifyPdSignature({ rawBody: raw, header, secrets: [SECRET] })).toEqual({ ok: true });
  });

  it('accepts a delivery signed with ANY of the tenant’s connections', () => {
    const { raw, header } = sign(triggeredPayload(), OTHER_SECRET);
    expect(
      verifyPdSignature({ rawBody: raw, header, secrets: [SECRET, OTHER_SECRET] }),
    ).toEqual({ ok: true });
  });

  it('rejects a body altered after signing', () => {
    const { header } = sign(triggeredPayload());
    const tampered = JSON.stringify(triggeredPayload({ data: { title: 'Something else' } }));
    expect(verifyPdSignature({ rawBody: tampered, header, secrets: [SECRET] })).toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('rejects a signature computed with the wrong secret', () => {
    const { raw, header } = sign(triggeredPayload(), OTHER_SECRET);
    expect(verifyPdSignature({ rawBody: raw, header, secrets: [SECRET] })).toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('fails CLOSED when the tenant has configured no secret', () => {
    const { raw, header } = sign(triggeredPayload());
    expect(verifyPdSignature({ rawBody: raw, header, secrets: [] })).toEqual({
      ok: false,
      reason: 'not_configured',
    });
    expect(verifyPdSignature({ rawBody: raw, header, secrets: [''] })).toEqual({
      ok: false,
      reason: 'not_configured',
    });
  });

  it('distinguishes an absent header from an unparseable one', () => {
    const { raw } = sign(triggeredPayload());
    expect(verifyPdSignature({ rawBody: raw, header: undefined, secrets: [SECRET] })).toEqual({
      ok: false,
      reason: 'missing_signature',
    });
    expect(verifyPdSignature({ rawBody: raw, header: 'garbage', secrets: [SECRET] })).toEqual({
      ok: false,
      reason: 'malformed_signature',
    });
  });

  it('is byte-sensitive: re-serializing the body invalidates the signature', () => {
    // The guard MUST hash the raw request bytes. A parsed-and-restringified body
    // differs in key order, and every genuine delivery would be refused.
    const body = triggeredPayload();
    const { header } = sign(body);
    const reordered = JSON.stringify({ event: { ...body.event } , _extra: 1 });
    expect(verifyPdSignature({ rawBody: reordered, header, secrets: [SECRET] }).ok).toBe(false);
  });

  it('computePdSignature matches an independently computed HMAC', () => {
    const raw = JSON.stringify(triggeredPayload());
    expect(computePdSignature(SECRET, raw)).toBe(
      createHmac('sha256', SECRET).update(raw, 'utf8').digest('hex'),
    );
  });
});

describe('PagerDuty envelope parsing', () => {
  it('parses a full incident.triggered delivery', () => {
    const parsed = parsePdWebhookEnvelope(triggeredPayload());
    expect(parsed).not.toBeNull();
    if (parsed === null || 'unsupported' in parsed) {
      throw new Error('expected a parsed event');
    }
    expect(parsed.id).toBe('01BRB6ZQTBQ2VGL3XZ4W1MDCXH');
    expect(parsed.eventType).toBe(PD_EVENT_TYPES.TRIGGERED);
    expect(parsed.data).toMatchObject({
      id: 'PGR0VU2',
      title: 'Checkout 5xx rate above 2%',
      number: 1234,
      urgency: 'high',
      priority: 'P2',
      serviceId: 'PF9KMXH',
      serviceSummary: 'checkout-api',
      escalationPolicySummary: 'Checkout on-call',
    });
  });

  it('reports an unhandled-but-valid event type separately from junk', () => {
    // The two must not collapse: unsupported is a 200 (PagerDuty did nothing
    // wrong), junk is a 4xx.
    const unsupported = parsePdWebhookEnvelope(
      triggeredPayload({ event_type: 'incident.acknowledged' }),
    );
    expect(unsupported).toEqual({ unsupported: true });

    expect(parsePdWebhookEnvelope(null)).toBeNull();
    expect(parsePdWebhookEnvelope({})).toBeNull();
    expect(parsePdWebhookEnvelope({ event: {} })).toBeNull();
    expect(parsePdWebhookEnvelope('not an object')).toBeNull();
    expect(parsePdWebhookEnvelope([{ event: {} }])).toBeNull();
  });

  it('rejects an envelope with no incident id — the attach identity', () => {
    const body = triggeredPayload();
    delete (body.event.data as Record<string, unknown>).id;
    expect(parsePdWebhookEnvelope(body)).toBeNull();
  });

  it('separates the ATTACH identity from the REPLAY identity', () => {
    const parsed = parsePdWebhookEnvelope(triggeredPayload());
    if (parsed === null || 'unsupported' in parsed) {
      throw new Error('expected a parsed event');
    }
    const ref = pdExternalRef(parsed);
    expect(ref).toEqual({
      system: 'pagerduty',
      id: 'PGR0VU2', // the PagerDuty INCIDENT — follow-ups attach by this
      deliveryId: '01BRB6ZQTBQ2VGL3XZ4W1MDCXH', // the EVENT — replays reject by this
      url: 'https://acme.pagerduty.com/incidents/PGR0VU2',
    });
    expect(ref.id).not.toEqual(ref.deliveryId);
  });

  it('parses escalated and resolved deliveries', () => {
    for (const type of [PD_EVENT_TYPES.ESCALATED, PD_EVENT_TYPES.RESOLVED]) {
      const parsed = parsePdWebhookEnvelope(triggeredPayload({ event_type: type }));
      if (parsed === null || 'unsupported' in parsed) {
        throw new Error(`expected ${type} to parse`);
      }
      expect(parsed.eventType).toBe(type);
    }
  });
});

describe('PagerDuty severity mapping', () => {
  it('maps priority P1..P5 ahead of urgency', () => {
    expect(pdSeverity({ id: 'x', priority: 'P1', urgency: 'low' }).severity).toBe('SEV-1');
    expect(pdSeverity({ id: 'x', priority: 'P2' }).severity).toBe('SEV-2');
    expect(pdSeverity({ id: 'x', priority: 'P3' }).severity).toBe('SEV-3');
    expect(pdSeverity({ id: 'x', priority: 'P4' }).severity).toBe('SEV-4');
    expect(pdSeverity({ id: 'x', priority: 'P5' }).severity).toBe('SEV-4');
  });

  it('falls back to urgency when no priority is set (the common case)', () => {
    expect(pdSeverity({ id: 'x', urgency: 'high' }).severity).toBe('SEV-2');
    expect(pdSeverity({ id: 'x', urgency: 'low' }).severity).toBe('SEV-4');
  });

  it('defaults to SEV-3 when neither is present, and says so in the basis', () => {
    const r = pdSeverity({ id: 'x' });
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toContain('no priority or urgency');
  });

  it('always carries a provenance basis naming the field it used', () => {
    expect(pdSeverity({ id: 'x', priority: 'P1' }).basis).toBe('pagerduty priority=P1');
    expect(pdSeverity({ id: 'x', urgency: 'high' }).basis).toContain('urgency=high');
  });
});

describe('PagerDuty → CanonicalTrigger (task #238)', () => {
  const parsed = parsePdWebhookEnvelope(triggeredPayload());
  if (parsed === null || 'unsupported' in parsed) {
    throw new Error('fixture must parse');
  }

  it('maps title, severity, entity and signal from the payload', () => {
    const t = normalizePagerDuty(parsed, '2026-08-07T10:15:01Z');
    expect(t).toMatchObject({
      source: 'pagerduty',
      entity: 'checkout-api',
      severity: 'SEV-2',
      title: 'Checkout 5xx rate above 2%',
      signal: 'Checkout on-call',
      receivedAt: '2026-08-07T10:15:01Z',
      dedupIdentity: 'PGR0VU2',
    });
  });

  it('degrades a sparse payload instead of throwing', () => {
    const sparse = parsePdWebhookEnvelope({
      event: { id: 'EV1', event_type: 'incident.triggered', data: { id: 'PDX' } },
    });
    if (sparse === null || 'unsupported' in sparse) {
      throw new Error('expected a parsed event');
    }
    const t = normalizePagerDuty(sparse, '2026-08-07T10:15:01Z');
    expect(t.title).toBe('PagerDuty incident PDX');
    expect(t.entity).toBe('unknown');
    expect(t.severity).toBe('SEV-3');
    expect(t.dedupIdentity).toBe('PDX');
  });

  it('is deterministic — the same event maps to the same trigger', () => {
    const a = normalizePagerDuty(parsed, '2026-08-07T10:15:01Z');
    const b = normalizePagerDuty(parsed, '2026-08-07T10:15:01Z');
    expect(a).toEqual(b);
  });

  it('is reachable through the shared normalizeTrigger dispatch', () => {
    const t = normalizeTrigger('pagerduty', triggeredPayload(), '2026-08-07T10:15:01Z');
    expect(t.source).toBe('pagerduty');
    expect(t.entity).toBe('checkout-api');
  });

  it('rejects an unrecognizable payload rather than fabricating a trigger', () => {
    expect(() => normalizeTrigger('pagerduty', { nope: true }, 'now')).toThrow(
      /unrecognized PagerDuty/,
    );
  });
});

describe('the timeline vocabulary this feature adds', () => {
  it('is exactly two new event types, and neither is a status change', () => {
    expect(Object.values(PAGERDUTY_EVENT_TYPES)).toEqual([
      'pagerduty.escalated',
      'pagerduty.resolved',
    ]);
    expect(Object.values(PAGERDUTY_EVENT_TYPES)).not.toContain('status.changed');
  });
});

// specs/20260921-101054-war-room-chat-context (FR-026, research.md R10, T046):
// the incident's `links[]` (`{href, text}`) survive envelope parsing and are
// classified for `incident.triggered.links` by their caption.
describe('PagerDuty incident links (FR-026)', () => {
  const links = [
    { href: 'https://wiki.example.com/runbooks/checkout', text: 'Checkout RUNBOOK' },
    { href: 'https://grafana.example.com/d/checkout', text: 'Checkout dashboard' },
    { href: 'https://status.example.com' },
    { nope: true },
    { href: 42 },
  ];

  it('parses well-formed {href, text?} entries and skips the rest', () => {
    const parsed = parsePdWebhookEnvelope(triggeredPayload({ data: { links } }));
    if (parsed === null || 'unsupported' in parsed) throw new Error('fixture must parse');
    expect(parsed.data.links).toEqual([
      { href: 'https://wiki.example.com/runbooks/checkout', text: 'Checkout RUNBOOK' },
      { href: 'https://grafana.example.com/d/checkout', text: 'Checkout dashboard' },
      { href: 'https://status.example.com' },
    ]);
    const bare = parsePdWebhookEnvelope(triggeredPayload());
    if (bare === null || 'unsupported' in bare) throw new Error('fixture must parse');
    expect(bare.data).not.toHaveProperty('links');
  });

  it('classifies a caption mentioning "runbook" (any case) as runbook, everything else as dashboard, caption as label', () => {
    const parsed = parsePdWebhookEnvelope(triggeredPayload({ data: { links } }));
    if (parsed === null || 'unsupported' in parsed) throw new Error('fixture must parse');
    expect(pdTriggerLinks(parsed.data)).toEqual([
      { kind: 'runbook', url: 'https://wiki.example.com/runbooks/checkout', label: 'Checkout RUNBOOK' },
      { kind: 'dashboard', url: 'https://grafana.example.com/d/checkout', label: 'Checkout dashboard' },
      { kind: 'dashboard', url: 'https://status.example.com' },
    ]);
    expect(pdTriggerLinks({ id: 'x' })).toEqual([]);
  });
});

describe('normalizeTriggerLinks — the one filter every provider passes links through', () => {
  it('keeps http(s) only, dedups by URL, trims labels to 120 chars, caps at 10, never throws', () => {
    const out = normalizeTriggerLinks([
      { kind: 'runbook', url: ' https://a.example.com/rb ', label: 'x'.repeat(200) },
      { kind: 'runbook', url: 'https://a.example.com/rb' },
      { kind: 'alert', url: 'http://prom:9090/graph' },
      { kind: 'dashboard', url: 'javascript:alert(1)' },
      { kind: 'dashboard', url: 'file:///etc/passwd' },
      { kind: 'dashboard', url: 'not a url' },
      { kind: 'dashboard', url: 42 },
      { kind: 'dashboard', url: '' },
      ...Array.from({ length: 12 }, (_, i) => ({ kind: 'alert' as const, url: `https://b.example.com/${i}` })),
    ]);
    expect(out).toHaveLength(10);
    expect(out[0]).toEqual({ kind: 'runbook', url: 'https://a.example.com/rb', label: 'x'.repeat(120) });
    expect(out[1]).toEqual({ kind: 'alert', url: 'http://prom:9090/graph' });
    expect(out.every((l) => /^https?:/.test(l.url))).toBe(true);
  });
});

describe('hexEquals', () => {
  const digest = 'ab'.repeat(32);

  it('matches equal digests, case-insensitively as hex', () => {
    expect(hexEquals(digest, digest)).toBe(true);
    expect(hexEquals(digest, digest.toUpperCase())).toBe(true);
  });

  it('returns false, never throws, for a same-length string that is not valid hex', () => {
    const notHex = 'zz' + 'ab'.repeat(31);
    expect(() => hexEquals(digest, notHex)).not.toThrow();
    expect(hexEquals(digest, notHex)).toBe(false);
    expect(hexEquals(notHex, notHex)).toBe(false);
  });

  it('returns false for different lengths', () => {
    expect(hexEquals(digest, digest.slice(2))).toBe(false);
  });
});
