// paging-contact.spec.ts — pages follow the person's saved contact order
// (specs/20261017-oncall-contact-details, FR-009/FR-010, plan.md M3/M4/S4).
//
// The golden fixture `fixtures/paging-before-contact.json` was produced by the
// paging code as it was BEFORE this feature (HEAD d331b5ca), from the inputs
// rebuilt below. With no contact input the output must stay deep-equal to it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPagingNotification, responderChannel } from '../src';
import type { OnCallResponder, PagingContact, PagingInput } from '../src';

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
const unmatched: OnCallResponder = { ...responder, slackReachable: 'unmatched', slackHandle: undefined };
const nobody: OnCallResponder = { ...unmatched, email: undefined };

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

const golden = JSON.parse(readFileSync(join(__dirname, 'fixtures/paging-before-contact.json'), 'utf8')) as {
  reachable: unknown;
  emailFallback: unknown;
  nobody: unknown;
  ch: unknown[];
};

const contact = (order: PagingContact['order'], more: Partial<PagingContact> = {}): PagingContact => ({ order, hasPhone: false, ...more });

describe('no contact input: output is unchanged (M3)', () => {
  it('buildPagingNotification is deep-equal to the pre-feature output', () => {
    expect(buildPagingNotification(input({ ackUrl: 'https://app.example/ack/T' }))).toStrictEqual(golden.reachable);
    expect(buildPagingNotification(input({ responder: unmatched }))).toStrictEqual(golden.emailFallback);
    expect(buildPagingNotification(input({ responder: nobody }))).toStrictEqual(golden.nobody);
    expect(buildPagingNotification(input({ responder: nobody, contact: undefined }))).toStrictEqual(golden.nobody);
  });

  it('responderChannel is deep-equal to the pre-feature output', () => {
    expect([responderChannel(responder), responderChannel(unmatched), responderChannel(nobody)]).toStrictEqual(golden.ch);
  });
});

describe('a saved order picks the channel', () => {
  it('email first goes by email even when Slack is reachable', () => {
    const d = buildPagingNotification(input({ ackUrl: 'https://app.example/ack/T', contact: contact(['email']) }));
    expect(d.channel).toBe('email:dana@acme.example');
    expect(d.contactChoice).toEqual({ preferred: 'email', used: 'email' });
    // Everything but the channel and the choice is today's page.
    expect({ ...d, channel: 'U0SLACK1', contactChoice: undefined }).toEqual(golden.reachable);
  });

  it('slack first uses Slack when reachable', () => {
    expect(responderChannel(responder, contact(['slack', 'email']))).toEqual({ channel: 'U0SLACK1', kind: 'slack', contactChoice: { preferred: 'slack', used: 'slack' } });
  });

  it('a method left out is still tried, in today order (S4)', () => {
    // Saved [email] but no email anywhere: Slack is appended and used.
    const noEmail = { ...responder, email: undefined };
    expect(responderChannel(noEmail, contact(['email']))).toEqual({ channel: 'U0SLACK1', kind: 'slack', contactChoice: { preferred: 'email', used: 'slack' } });
    // Saved [slack] and Slack unmatched: email is appended and used.
    expect(responderChannel(unmatched, contact(['slack']))).toEqual({ channel: 'email:dana@acme.example', kind: 'email', contactChoice: { preferred: 'slack', used: 'email' } });
  });

  it('phone first is skipped with a note and the next usable method is used (FR-010)', () => {
    const d = buildPagingNotification(input({ contact: contact(['phone', 'email', 'slack'], { hasPhone: true }) }));
    expect(d.channel).toBe('email:dana@acme.example');
    expect(d.contactChoice).toEqual({ preferred: 'phone', used: 'email', note: 'phone-unsupported' });
    // Phone only: the walk appends slack then email.
    expect(responderChannel(responder, contact(['phone']))).toEqual({
      channel: 'U0SLACK1',
      kind: 'slack',
      contactChoice: { preferred: 'phone', used: 'slack', note: 'phone-unsupported' },
    });
  });

  it('phone after the method used carries no note', () => {
    expect(responderChannel(responder, contact(['slack', 'phone'])).contactChoice).toEqual({ preferred: 'slack', used: 'slack' });
  });

  it('the account email comes before the second email; the second email is the fallback', () => {
    expect(responderChannel(responder, contact(['email'], { secondEmail: 'dana.home@example.org' }))).toMatchObject({ channel: 'email:dana@acme.example' });
    const noAccountEmail = { ...unmatched, email: undefined };
    expect(responderChannel(noAccountEmail, contact(['email'], { secondEmail: 'dana.home@example.org' }))).toMatchObject({
      channel: 'email:dana.home@example.org',
      kind: 'email',
    });
  });

  it('nobody usable keeps the unmatched sentinel and reads as unreachable', () => {
    const d = buildPagingNotification(input({ responder: nobody, contact: contact(['phone'], { hasPhone: true }) }));
    expect(d.channel).toBe('slack:unmatched:PUSER1');
    expect(d.contactChoice).toEqual({ preferred: 'phone', used: 'none', note: 'phone-unsupported' });
    expect(responderChannel(nobody, contact(['email']))).toEqual({ unreachable: true, contactChoice: { preferred: 'email', used: 'none' } });
  });

  it('the choice carries kinds only, never an address', () => {
    const d = buildPagingNotification(input({ contact: contact(['email'], { secondEmail: 'dana.home@example.org', hasPhone: true }) }));
    const serialized = JSON.stringify(d.contactChoice);
    expect(serialized).not.toContain('@');
    expect(Object.keys(d.contactChoice!).sort()).toEqual(['preferred', 'used']);
  });
});
