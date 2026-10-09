// canvas-layout-event.spec.ts — feature 20260921-190000 (shared canvas wall).
import { MAX_SHARED_LAYOUT_ITEMS, CARD_MIN_HEIGHT, CARD_MAX_HEIGHT } from '@landfall/widget-catalog';
import { CanvasLayoutSavedPayloadSchema } from '../src/dto/canvas-layout-event';

const valid = { scope: 'shared', layout: { v: 1, order: ['w-5xx', 'artifact-a1'], size: { 'w-5xx': { span: 2 } } } };

describe('CanvasLayoutSavedPayloadSchema', () => {
  it('accepts a real arrangement', () => {
    expect(CanvasLayoutSavedPayloadSchema.safeParse(valid).success).toBe(true);
  });
  it('accepts a sub-investigation scope, refuses a malformed one', () => {
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, scope: 'sub:h-dana' }).success).toBe(true);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, scope: 'sub:' }).success).toBe(false);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, scope: 'everyone' }).success).toBe(false);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, scope: '' }).success).toBe(false);
  });
  it('accepts displayName but does not require it (server overwrites it regardless)', () => {
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, displayName: 'Dana' }).success).toBe(true);
    expect(CanvasLayoutSavedPayloadSchema.safeParse(valid).success).toBe(true);
  });
  it('refuses a card height outside the clamp', () => {
    const tooShort = { ...valid, layout: { ...valid.layout, size: { a: { h: CARD_MIN_HEIGHT - 1 } } } };
    const tooTall = { ...valid, layout: { ...valid.layout, size: { a: { h: CARD_MAX_HEIGHT + 1 } } } };
    expect(CanvasLayoutSavedPayloadSchema.safeParse(tooShort).success).toBe(false);
    expect(CanvasLayoutSavedPayloadSchema.safeParse(tooTall).success).toBe(false);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { ...valid.layout, size: { a: { h: CARD_MIN_HEIGHT } } } }).success).toBe(true);
  });
  it('refuses a span outside 1|2|3', () => {
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { ...valid.layout, size: { a: { span: 4 } } } }).success).toBe(false);
  });
  // The dedicated bound this feature introduces (NOT MAX_BATCH_WIDGETS — a
  // review found reusing that constant would silently break Share on any
  // room past forty widgets and artifacts combined).
  it(`refuses more than ${MAX_SHARED_LAYOUT_ITEMS} order entries`, () => {
    const order = Array.from({ length: MAX_SHARED_LAYOUT_ITEMS + 1 }, (_, i) => `w-${i}`);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { v: 1, order, size: {} } }).success).toBe(false);
    const atBound = order.slice(0, MAX_SHARED_LAYOUT_ITEMS);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { v: 1, order: atBound, size: {} } }).success).toBe(true);
  });
  it(`refuses more than ${MAX_SHARED_LAYOUT_ITEMS} size entries, even with order empty`, () => {
    const size = Object.fromEntries(Array.from({ length: MAX_SHARED_LAYOUT_ITEMS + 1 }, (_, i) => [`w-${i}`, { span: 1 as const }]));
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { v: 1, order: [], size } }).success).toBe(false);
  });
  it('refuses an id longer than 100 chars', () => {
    const long = 'x'.repeat(101);
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { v: 1, order: [long], size: {} } }).success).toBe(false);
  });
  it('refuses a layout version other than 1', () => {
    expect(CanvasLayoutSavedPayloadSchema.safeParse({ ...valid, layout: { ...valid.layout, v: 2 } }).success).toBe(false);
  });
});
