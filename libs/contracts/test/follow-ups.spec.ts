// follow-ups.spec.ts: specs/20261017-120818-jira-follow-ups (T002).
import {
  CreateFollowUpSchema,
  FollowUpListSchema,
  RelatedSuggestedPayloadSchema,
  UpdateFollowUpSchema,
} from '../src';

const OWNER = '0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('follow-up request bodies', () => {
  it('accepts a description with an optional owner and source', () => {
    expect(CreateFollowUpSchema.safeParse({ description: 'Add an alarm' }).success).toBe(true);
    expect(
      CreateFollowUpSchema.safeParse({ description: 'Add an alarm', ownerUserId: OWNER, source: { kind: 'suggestion', ref: 'suggestion:4' } }).success,
    ).toBe(true);
  });

  it('refuses an empty or over-long description, an unknown field and a non-uuid owner', () => {
    expect(CreateFollowUpSchema.safeParse({ description: '' }).success).toBe(false);
    expect(CreateFollowUpSchema.safeParse({ description: 'x'.repeat(2001) }).success).toBe(false);
    expect(CreateFollowUpSchema.safeParse({ description: 'x', displayName: 'Mallory' }).success).toBe(false);
    expect(CreateFollowUpSchema.safeParse({ description: 'x', ownerUserId: 'not-a-uuid' }).success).toBe(false);
  });

  it('an update needs at least one field; null clears the owner', () => {
    expect(UpdateFollowUpSchema.safeParse({}).success).toBe(false);
    expect(UpdateFollowUpSchema.safeParse({ status: 'dropped' }).success).toBe(true);
    expect(UpdateFollowUpSchema.safeParse({ ownerUserId: null }).success).toBe(true);
    expect(UpdateFollowUpSchema.safeParse({ status: 'closed' }).success).toBe(false);
  });
});

describe('the list response', () => {
  it('parses the documented shape', () => {
    const ok = FollowUpListSchema.safeParse({
      followUps: [
        {
          followUpId: 'f1',
          description: 'Add an alarm',
          ownerName: 'Ravi',
          status: 'open',
          source: { kind: 'manual' },
          createdBy: 'Dana',
          push: { state: 'in-progress' },
          history: [{ seq: 4, by: 'Dana', change: { kind: 'created' } }],
        },
      ],
      candidates: [{ candidateKey: 'suggestion:3', text: 'Raise pool', source: { kind: 'suggestion', ref: 'suggestion:3' } }],
      jira: { connected: true, writeEnabled: false, projectKey: 'OPS' },
      pushAllowed: false,
      pushBlockedReason: 'write-disabled',
    });
    expect(ok.success).toBe(true);
  });
});

describe('related.suggested openFollowUps (research R7)', () => {
  const candidate = { incidentId: 'i1', displayId: 'Acme 4', title: 't', score: 1, entryIds: [] };
  const fu = { description: 'Add an alarm', ownerName: 'Ravi', status: 'open' as const, issueKey: 'OPS-1', issueUrl: 'https://x/browse/OPS-1' };

  it('is optional, so a card written before it still parses', () => {
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [candidate] }).success).toBe(true);
  });

  it('carries at most five, open or in progress only', () => {
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [{ ...candidate, openFollowUps: [fu] }] }).success).toBe(true);
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [{ ...candidate, openFollowUps: Array(6).fill(fu) }] }).success).toBe(false);
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [{ ...candidate, openFollowUps: [{ ...fu, status: 'done' }] }] }).success).toBe(false);
  });
});
