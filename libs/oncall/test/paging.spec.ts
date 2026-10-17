// paging.spec.ts (T007, US1) — idempotency key + paging-notification builder gate.
// Three required elements (SC-003), idempotency (FR-013/SC-007), injection-safety
// (FR-007/FR-014).
import {
  buildPagingNotification,
  escalationIdempotencyKey,
  escapeUntrusted,
  pagingIdempotencyKey,
  responderChannel,
} from '../src';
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

  it('an unmatched responder with NEITHER Slack nor email is surfaced (not dropped) via a sentinel channel (FR-007)', () => {
    const unmatched: OnCallResponder = { ...responder, slackReachable: 'unmatched', slackHandle: undefined, email: undefined };
    const d = buildPagingNotification(input({ responder: unmatched }));
    expect(d.channel).toBe('slack:unmatched:PUSER1');
  });

  it('escapeUntrusted strips control chars', () => {
    expect(escapeUntrusted('line1\nline2\tend')).toBe('line1 line2 end');
  });
});

// --- email fallback channel (epic #197, research.md R5/FR-006/FR-007/FR-010) ---
describe('buildPagingNotification — email fallback channel', () => {
  it('targets email:<address> for a Slack-unreachable responder with a known email', () => {
    const unreachable: OnCallResponder = { ...responder, slackReachable: 'unmatched', slackHandle: undefined };
    const d = buildPagingNotification(input({ responder: unreachable }));
    expect(d.channel).toBe('email:dana@acme.example');
  });

  it('targets email:<address> even for a responder with slackReachable "reachable" but no actual handle', () => {
    // Defensive: the "reachable" branch also requires a truthy slackHandle.
    const noHandle: OnCallResponder = { ...responder, slackReachable: 'reachable', slackHandle: undefined };
    const d = buildPagingNotification(input({ responder: noHandle }));
    expect(d.channel).toBe('email:dana@acme.example');
  });

  it('still produces the honest slack:unmatched: sentinel when neither Slack nor email is available (FR-007)', () => {
    const neither: OnCallResponder = { ...responder, slackReachable: 'unmatched', slackHandle: undefined, email: undefined };
    const d = buildPagingNotification(input({ responder: neither }));
    expect(d.channel).toBe('slack:unmatched:PUSER1');
  });

  it('prefers Slack when the responder is genuinely reachable there, even with an email also present (Edge Cases — Slack wins)', () => {
    // The base `responder` fixture already carries both a reachable Slack handle
    // and an email; the existing 'contains all three elements' test above already
    // asserts channel === 'U0SLACK1' for it — this test names the non-regression
    // explicitly, so a future change to fallback ordering cannot silently prefer
    // email over an already-reachable Slack handle (FR-010: additive, never a
    // degradation of the existing Slack-only path).
    const d = buildPagingNotification(input());
    expect(d.channel).toBe('U0SLACK1');
  });
});

describe('buildPagingNotification — acknowledgement link (feature 055, FR-002)', () => {
  const ACK_URL = 'https://api.example/o/acme/incidents/inc123/oncall/ack/eyJhbGciOiJIUzI1NiJ9.e30.sig';

  it('includes the ack link verbatim, alongside the dashboard link and the snippet', () => {
    const d = buildPagingNotification(input({ ackUrl: ACK_URL }));

    expect(d.body).toContain(ACK_URL);
    // Still all three pre-055 elements — the ack link is an addition, not a swap.
    expect(d.body).toContain('SEV-2');
    expect(d.body).toContain('https://app.example/o/acme/incidents/inc123');
    expect(d.body).toContain(SNIPPET);
  });

  it('offers acknowledgement before the dashboard — answering the page is the ask', () => {
    const d = buildPagingNotification(input({ ackUrl: ACK_URL }));

    expect(d.body.indexOf(ACK_URL)).toBeLessThan(d.body.indexOf('Dashboard:'));
  });

  it('does not escape the URL — a mangled link is a broken link, not a safer one', () => {
    // The ack URL is Landfall-constructed (config base + path + minted token), the
    // same class as dashboardUrl. Running it through escapeUntrusted would turn
    // any `&` into `&amp;` and hand the responder a link that does not resolve.
    const withQuery = 'https://api.example/o/acme/incidents/inc123/oncall/ack/tok?a=1&b=2';
    const d = buildPagingNotification(input({ ackUrl: withQuery }));

    expect(d.body).toContain(withQuery);
    expect(d.body).not.toContain('&amp;b=2');
  });

  it('omits the ack line entirely when no link was minted, byte-identical to pre-055', () => {
    // A page whose ack link could not be minted must still page: it degrades to
    // the previous body rather than failing, and the room button remains a way
    // to answer it.
    const withAck = buildPagingNotification(input({ ackUrl: ACK_URL }));
    const without = buildPagingNotification(input());

    expect(without.body).not.toContain('Acknowledge');
    expect(without.body).not.toContain(ACK_URL);
    expect(without.body.split('\n').length).toBe(withAck.body.split('\n').length - 1);
  });

  it('keeps the ack link out of the draft metadata — the body is the only carrier', () => {
    // The drafted event payload is readable by everyone in the room; the ticket in
    // this URL acknowledges a page AS the named responder, so it is not copied
    // into a second, separately-consumed field.
    const d = buildPagingNotification(input({ ackUrl: ACK_URL }));

    expect(Object.values(d).filter((v) => v === ACK_URL)).toHaveLength(0);
  });
});

// --- routedPolicy rendering (epic #640, FR-009/research.md R6) ---------------
describe('buildPagingNotification — routedPolicy (epic #640, classification-aware routing)', () => {
  it('renders the routing line only when routedPolicy.category is present', () => {
    const d = buildPagingNotification(
      input({ routedPolicy: { chainSource: 'provider-policy', policyRef: 'PSEC001', category: 'security' } }),
    );
    expect(d.body).toContain('Routed to the "security" escalation policy (PSEC001) based on this incident\'s classification.');
  });

  it('omits the line entirely when routedPolicy is absent — byte-identical to today (FR-002/SC-006)', () => {
    const withRouting = buildPagingNotification(
      input({ routedPolicy: { chainSource: 'provider-policy', policyRef: 'PSEC001', category: 'security' } }),
    );
    const without = buildPagingNotification(input());
    expect(without.body).not.toContain('Routed to');
    expect(without.body.split('\n').length).toBe(withRouting.body.split('\n').length - 1);
  });

  it('the gate is routedPolicy.category, not chainSource alone (senior design review nit)', () => {
    // A routedPolicy with no category (e.g. a future, category-agnostic
    // default-policy branch) must render nothing, even though chainSource is
    // still 'provider-policy'.
    const d = buildPagingNotification(
      input({ routedPolicy: { chainSource: 'provider-policy', policyRef: 'PDEFAULT', category: '' } }),
    );
    expect(d.body).not.toContain('Routed to');
  });

  it('escapes an untrusted category value the same way the incident notice is', () => {
    const d = buildPagingNotification(
      input({ routedPolicy: { chainSource: 'provider-policy', policyRef: 'P1', category: '<script>alert(1)</script>' } }),
    );
    expect(d.body).not.toContain('<script>');
    expect(d.body).toContain('&lt;script&gt;');
  });

  it('places the routing line after the incident notice, before the ack/dashboard links', () => {
    const ACK_URL = 'https://api.example/o/acme/incidents/inc123/oncall/ack/tok';
    const d = buildPagingNotification(
      input({ ackUrl: ACK_URL, routedPolicy: { chainSource: 'provider-policy', policyRef: 'PSEC001', category: 'security' } }),
    );
    const routedIdx = d.body.indexOf('Routed to');
    expect(routedIdx).toBeGreaterThan(-1);
    expect(routedIdx).toBeLessThan(d.body.indexOf(ACK_URL));
    expect(routedIdx).toBeLessThan(d.body.indexOf('Dashboard:'));
  });
});

// --- escalationIdempotencyKey (task #470, story #210) ------------------------
// The at-most-once key for an escalation page. Appended here rather than in a
// new file because it extends `pagingIdempotencyKey` directly and the two must
// be read together to see that they cannot collide.
describe('escalationIdempotencyKey', () => {
  it('extends the paging key rather than inventing a parallel scheme', () => {
    // Written as a relationship, not a literal, so the two keys cannot drift:
    // a change to the paging format has to carry through here or fail.
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 2)).toBe(
      `${pagingIdempotencyKey('inc123', 'PUSER1', 12)}:L2`,
    );
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 2)).toBe('inc123:PUSER1:12:L2');
  });

  it('gives two levels of the same (incident, responder, round) different keys', () => {
    // The core of the ticket. Without the level in the key, every level after
    // the first collides with level 1 and is suppressed as a duplicate —
    // escalation would send one page and then silently stop.
    const l1 = escalationIdempotencyKey('inc123', 'PUSER1', 12, 1);
    const l2 = escalationIdempotencyKey('inc123', 'PUSER1', 12, 2);
    const l3 = escalationIdempotencyKey('inc123', 'PUSER1', 12, 3);

    expect(new Set([l1, l2, l3]).size).toBe(3);
  });

  it('gives the same level for a different responder a different key', () => {
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 1)).not.toBe(
      escalationIdempotencyKey('inc123', 'PUSER2', 12, 1),
    );
  });

  it('stays distinct across incidents and paging rounds', () => {
    // A new round means genuinely re-paging the chain; it must not be swallowed
    // by the previous round's keys.
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 1)).not.toBe(
      escalationIdempotencyKey('inc999', 'PUSER1', 12, 1),
    );
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 1)).not.toBe(
      escalationIdempotencyKey('inc123', 'PUSER1', 13, 1),
    );
  });

  it('never collides with the unescalated page to the same responder and round', () => {
    // The `:L` marker is what keeps these apart. A level-1 escalation page and
    // the original page are two different sends to the same person in the same
    // round, and suppressing either as a duplicate of the other would be wrong.
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 1)).not.toBe(
      pagingIdempotencyKey('inc123', 'PUSER1', 12),
    );
  });

  it('is deterministic — the same arguments always yield the same key', () => {
    // The sweep is stateless and re-derives from the timeline on every tick, on
    // any replica; at-most-once holds only if the key is a pure function of its
    // arguments.
    expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 2)).toBe(
      escalationIdempotencyKey('inc123', 'PUSER1', 12, 2),
    );
  });

  // Senior design review M1 (epic #640, research.md R0): without a chain id in
  // the key, a responder sitting at level 1 of BOTH the default chain and a
  // category-mapped chain would collide on the identical key, and the second
  // chain's own page would silently never record as sent.
  describe('chainId scoping (senior design review M1, research.md R0)', () => {
    it('omitted chainId reproduces the exact pre-fix key (byte-identical for org-fallback pages)', () => {
      expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 2)).toBe('inc123:PUSER1:12:L2');
    });

    it('two different chainIds for the same (incident, responder, round, level) produce different keys', () => {
      const a = escalationIdempotencyKey('inc123', 'PUSER1', 12, 1, 'provider-policy|pagerduty|PDEFAULT');
      const b = escalationIdempotencyKey('inc123', 'PUSER1', 12, 1, 'provider-policy|pagerduty|PSEC001');
      const noChain = escalationIdempotencyKey('inc123', 'PUSER1', 12, 1);
      expect(new Set([a, b, noChain]).size).toBe(3);
    });

    it('the same chainId is deterministic', () => {
      const chainId = 'provider-policy|pagerduty|PSEC001';
      expect(escalationIdempotencyKey('inc123', 'PUSER1', 12, 1, chainId)).toBe(
        escalationIdempotencyKey('inc123', 'PUSER1', 12, 1, chainId),
      );
    });
  });

  it('keeps a multi-digit level distinct from its leading digit', () => {
    // `:L1` and `:L12` are different keys — the boundary that matters, since a
    // real PagerDuty policy can have more levels than one digit.
    expect(escalationIdempotencyKey('inc', 'P', 1, 12)).not.toBe(
      escalationIdempotencyKey('inc', 'P', 1, 1),
    );
  });

  it('does not confuse the round with the level', () => {
    // The `:L` marker is load-bearing here: without it, (round 1, level 12) and
    // (round 12, level 1) would both tail off as `...:1:12`.
    expect(escalationIdempotencyKey('inc', 'P', 1, 12)).not.toBe(
      escalationIdempotencyKey('inc', 'P', 12, 1),
    );
  });
});

// --- responderChannel (specs/20261017-103618-handoff-brief) -------------------
describe('responderChannel', () => {
  it('picks the Slack handle when it is reachable', () => {
    expect(responderChannel(responder)).toEqual({ channel: 'U0SLACK1', kind: 'slack' });
  });

  it('falls back to email when Slack is not reachable', () => {
    expect(responderChannel({ ...responder, slackReachable: 'unmatched', slackHandle: undefined })).toEqual({ channel: 'email:dana@acme.example', kind: 'email' });
  });

  it('reports a responder with neither as unreachable, never as the sentinel channel', () => {
    const none = { ...responder, slackReachable: 'unmatched' as const, slackHandle: undefined, email: undefined };
    expect(responderChannel(none)).toEqual({ unreachable: true });
  });

  it('agrees with buildPagingNotification on every reachable case', () => {
    for (const r of [responder, { ...responder, slackReachable: 'unmatched' as const, slackHandle: undefined }]) {
      const picked = responderChannel(r);
      expect('channel' in picked && picked.channel).toBe(buildPagingNotification(input({ responder: r })).channel);
    }
  });

  it('leaves the paging notification for an unreachable responder on the slack:unmatched sentinel', () => {
    const none = { ...responder, slackReachable: 'unmatched' as const, slackHandle: undefined, email: undefined };
    expect(buildPagingNotification(input({ responder: none })).channel).toBe('slack:unmatched:PUSER1');
  });
});
