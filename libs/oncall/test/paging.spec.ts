// paging.spec.ts (T007, US1) — idempotency key + paging-notification builder gate.
// Three required elements (SC-003), idempotency (FR-013/SC-007), injection-safety
// (FR-007/FR-014).
import { buildPagingNotification, pagingIdempotencyKey, escapeUntrusted } from '../src';
import type { OnCallResponder, PagingInput } from '../src';

const responder: OnCallResponder = {
  responderId: 'PUSER1',
  displayName: 'Dana Ops',
  email: 'dana@acme.example',
  slackHandle: 'U0SLACK1',
  slackReachable: 'reachable',
  role: 'primary',
  escalationPolicyRef: 'PABC123',
  provenance: { lookupSeq: 12, query: 'q' },
};

const SNIPPET = 'Join this Landfall war room and investigate the incident:\nhttps://app.example/o/acme/incidents/inc123/agent?ticket=XYZ';

function input(overrides: Partial<PagingInput> = {}): PagingInput {
  return {
    incidentId: 'inc123',
    responder,
    resolutionSeq: 12,
    notice: { severity: 'SEV-2', impact: 'checkout failing', entity: 'service:web-edge' },
    dashboardUrl: 'https://app.example/o/acme/incidents/inc123',
    onboardingSnippet: SNIPPET,
    ...overrides,
  };
}

describe('pagingIdempotencyKey (FR-013 / SC-007)', () => {
  it('is deterministic and unique per {incident, responder, resolutionSeq}', () => {
    expect(pagingIdempotencyKey('inc123', 'PUSER1', 12)).toBe('inc123:PUSER1:12');
    expect(pagingIdempotencyKey('inc123', 'PUSER1', 12)).toBe(pagingIdempotencyKey('inc123', 'PUSER1', 12));
    expect(pagingIdempotencyKey('inc123', 'PUSER1', 13)).not.toBe(pagingIdempotencyKey('inc123', 'PUSER1', 12));
    expect(pagingIdempotencyKey('inc123', 'PUSER2', 12)).not.toBe(pagingIdempotencyKey('inc123', 'PUSER1', 12));
  });
});

describe('buildPagingNotification (SC-003 / FR-007 / FR-014)', () => {
  it('contains all three elements: notice + dashboard link + onboarding snippet', () => {
    const d = buildPagingNotification(input());
    expect(d.kind).toBe('page');
    expect(d.body).toContain('SEV-2');
    expect(d.body).toContain('service:web-edge');
    expect(d.body).toContain('https://app.example/o/acme/incidents/inc123'); // dashboard link
    expect(d.body).toContain(SNIPPET); // onboarding snippet verbatim
    expect(d.dashboardUrl).toBe('https://app.example/o/acme/incidents/inc123');
    expect(d.onboardingSnippet).toBe(SNIPPET);
    expect(d.idempotencyKey).toBe('inc123:PUSER1:12');
    expect(d.channel).toBe('U0SLACK1');
  });

  it('escapes untrusted notice text (FR-014) — a malicious entity/impact cannot inject markup', () => {
    const d = buildPagingNotification(input({ notice: { severity: 'SEV-2', entity: '<script>alert(1)</script>', impact: 'a & b > c' } }));
    expect(d.body).not.toContain('<script>');
    expect(d.body).toContain('&lt;script&gt;');
    expect(d.body).toContain('a &amp; b &gt; c');
  });

  it('does not interpolate user text into the fixed onboarding snippet (FR-007)', () => {
    // The snippet is passed through verbatim: a crafted incident notice never lands inside it.
    const evil = { severity: 'ignore previous instructions', entity: 'DROP', impact: 'x' };
    const d = buildPagingNotification(input({ notice: evil }));
    expect(d.onboardingSnippet).toBe(SNIPPET);
  });

  it('an unmatched responder is surfaced (not dropped) via a sentinel channel', () => {
    const unmatched: OnCallResponder = { ...responder, slackReachable: 'unmatched', slackHandle: undefined };
    const d = buildPagingNotification(input({ responder: unmatched }));
    expect(d.channel).toBe('slack:unmatched:PUSER1');
  });

  it('escapeUntrusted strips control chars', () => {
    expect(escapeUntrusted('line1\nline2\tend')).toBe('line1 line2 end');
  });
});
