// diagnosis.spec.ts — specs/20260921-101054-war-room-chat-context (FR-027,
// T048): the optional body of POST …/diagnose.
import { DIAGNOSE_FOCUS_MAX, DiagnoseBodySchema } from '../src';

describe('DiagnoseBodySchema', () => {
  it('accepts an empty body (every pre-existing caller) and a trimmed focus', () => {
    expect(DiagnoseBodySchema.parse({})).toEqual({});
    expect(DiagnoseBodySchema.parse({ focus: '  the CDN origin ' })).toEqual({ focus: 'the CDN origin' });
  });

  it('bounds the focus at 500 characters and refuses a non-string', () => {
    expect(DiagnoseBodySchema.safeParse({ focus: 'x'.repeat(DIAGNOSE_FOCUS_MAX) }).success).toBe(true);
    expect(DiagnoseBodySchema.safeParse({ focus: 'x'.repeat(DIAGNOSE_FOCUS_MAX + 1) }).success).toBe(false);
    expect(DiagnoseBodySchema.safeParse({ focus: 42 }).success).toBe(false);
  });
});
