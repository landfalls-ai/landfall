// instructions.spec.ts — specs/20260921-101054-war-room-chat-context, PR
// review finding (concurrent-edit data loss on the organization instructions
// document). Proves the wire shape of the optimistic-concurrency guard added
// to `PUT /o/:slug/instructions`: `baseVersion` is required (not defaulted —
// a caller that never read the document has no business writing it blind),
// and the 409 conflict body round-trips the document a client needs to show
// "someone else saved a newer version."
import { EMPTY_INSTRUCTIONS, InstructionsConflictSchema, InstructionsPutSchema, InstructionsViewSchema } from '../src';

describe('InstructionsPutSchema (baseVersion, PR review OCC finding)', () => {
  const base = { body: 'Check payments first.', componentSections: { el1: 'Owned by team A' } };

  it('accepts a body with an explicit baseVersion', () => {
    const r = InstructionsPutSchema.safeParse({ ...base, baseVersion: 3 });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.baseVersion).toBe(3);
  });

  it('accepts baseVersion 0 ("no document yet")', () => {
    const r = InstructionsPutSchema.safeParse({ ...base, baseVersion: 0 });
    expect(r.success).toBe(true);
  });

  it('rejects a missing baseVersion — never silently defaulted', () => {
    const r = InstructionsPutSchema.safeParse(base);
    expect(r.success).toBe(false);
  });

  it('rejects a negative or non-integer baseVersion', () => {
    expect(InstructionsPutSchema.safeParse({ ...base, baseVersion: -1 }).success).toBe(false);
    expect(InstructionsPutSchema.safeParse({ ...base, baseVersion: 1.5 }).success).toBe(false);
    expect(InstructionsPutSchema.safeParse({ ...base, baseVersion: '3' }).success).toBe(false);
  });

  it('still refuses any other key (.strict())', () => {
    const r = InstructionsPutSchema.safeParse({ ...base, baseVersion: 0, extra: 'nope' });
    expect(r.success).toBe(false);
  });

  it('componentSections still defaults to {} when omitted', () => {
    const r = InstructionsPutSchema.safeParse({ body: 'x', baseVersion: 0 });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.componentSections).toEqual({});
  });
});

describe('InstructionsConflictSchema (the 409 body)', () => {
  it('accepts the shape the server sends: the reason, a message, and the current document', () => {
    const r = InstructionsConflictSchema.safeParse({
      error: 'instructions_conflict',
      message: 'Someone else saved a newer version. Reload to see it, then reapply your change.',
      current: { version: 4, body: 'New guidance.', componentSections: { compB: 'x' }, updatedAt: '2026-09-21T10:00:00.000Z', updatedBy: 'user-2' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts the empty document as `current` (nobody had saved yet)', () => {
    const r = InstructionsConflictSchema.safeParse({
      error: 'instructions_conflict',
      message: 'stale',
      current: EMPTY_INSTRUCTIONS,
    });
    expect(r.success).toBe(true);
  });

  it('rejects the wrong error literal', () => {
    const r = InstructionsConflictSchema.safeParse({ error: 'conflict', message: 'stale', current: EMPTY_INSTRUCTIONS });
    expect(r.success).toBe(false);
  });

  it('current must itself be a valid InstructionsView', () => {
    expect(InstructionsViewSchema.safeParse(EMPTY_INSTRUCTIONS).success).toBe(true);
    const r = InstructionsConflictSchema.safeParse({ error: 'instructions_conflict', message: 'stale', current: { version: 'nope' } });
    expect(r.success).toBe(false);
  });
});
