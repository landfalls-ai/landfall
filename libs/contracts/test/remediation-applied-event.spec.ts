// remediation-applied-event.spec.ts — the record that a person applied a
// suggestion outside Landfall (suggest-only remediation, 2026-09-28).
import {
  APPLIED_ACTION_MAX_CHARS,
  APPLIED_NOTE_MAX_CHARS,
  RemediationAppliedExternallyPayloadSchema as Schema,
  isSuggestionEventType,
} from '../src/dto/remediation-applied-event';

describe('RemediationAppliedExternallyPayloadSchema', () => {
  it('accepts what the forms send: a suggestion seq, what was done and an optional note', () => {
    expect(Schema.safeParse({ sourceSeq: 7, action: 'rolled back from the deploy console' }).success).toBe(true);
    expect(Schema.safeParse({ sourceSeq: 7, remediationId: 'rem-1', action: 'rolled back', note: 'took two minutes' }).success).toBe(true);
  });

  it('still accepts the shape an older Edge build sends (note only, no action)', () => {
    expect(Schema.safeParse({ sourceSeq: 7, remediationId: 'rem-1', note: 'paged from the PagerDuty console' }).success).toBe(true);
    expect(Schema.safeParse({ sourceSeq: 0 }).success).toBe(true);
  });

  it('requires a whole, non-negative suggestion seq', () => {
    expect(Schema.safeParse({ action: 'x' }).success).toBe(false);
    expect(Schema.safeParse({ sourceSeq: -1, action: 'x' }).success).toBe(false);
    expect(Schema.safeParse({ sourceSeq: 1.5, action: 'x' }).success).toBe(false);
    expect(Schema.safeParse({ sourceSeq: '7', action: 'x' }).success).toBe(false);
  });

  it('refuses a blank or oversized "what was done", and an oversized note', () => {
    expect(Schema.safeParse({ sourceSeq: 1, action: '   ' }).success).toBe(false);
    expect(Schema.safeParse({ sourceSeq: 1, action: 'a'.repeat(APPLIED_ACTION_MAX_CHARS + 1) }).success).toBe(false);
    expect(Schema.safeParse({ sourceSeq: 1, action: 'a'.repeat(APPLIED_ACTION_MAX_CHARS) }).success).toBe(true);
    expect(Schema.safeParse({ sourceSeq: 1, note: 'n'.repeat(APPLIED_NOTE_MAX_CHARS + 1) }).success).toBe(false);
  });

  it('names exactly the two suggestion event types', () => {
    expect(isSuggestionEventType('remediation.proposed')).toBe(true);
    expect(isSuggestionEventType('edge.action.proposed')).toBe(true);
    expect(isSuggestionEventType('agent.remediation.proposed')).toBe(false);
    expect(isSuggestionEventType('agent.finding')).toBe(false);
    expect(isSuggestionEventType(undefined)).toBe(false);
  });
});
