// grpc-payload-codec.spec.ts — round-trip fidelity for payload-codec.ts
// (research.md R3), including the exact values google.protobuf.Struct would
// have lost had the first draft's design shipped (H5, an Opus review finding).
import { encodePayload, decodePayload } from '../src/grpc/payload-codec';

describe('payload-codec round-trip', () => {
  it('round-trips a plain object', () => {
    const payload = { message: 'hello', count: 3, ok: true, nested: { a: 1 } };
    expect(decodePayload(encodePayload(payload))).toEqual(payload);
  });

  it('round-trips an empty object', () => {
    expect(decodePayload(encodePayload({}))).toEqual({});
  });

  it('round-trips an array-valued field', () => {
    const payload = { tags: ['a', 'b', 'c'] };
    expect(decodePayload(encodePayload(payload))).toEqual(payload);
  });

  it('round-trips a null value, unlike google.protobuf.Struct\'s own gaps', () => {
    const payload = { maybeValue: null };
    expect(decodePayload(encodePayload(payload))).toEqual(payload);
  });

  it('round-trips a Date-shaped ISO string as a string (never coerced)', () => {
    const iso = '2026-08-17T12:00:00.000Z';
    const payload = { occurredAt: iso };
    const decoded = decodePayload(encodePayload(payload));
    expect(decoded.occurredAt).toBe(iso);
    expect(typeof decoded.occurredAt).toBe('string');
  });

  it('round-trips a large integer without precision loss (unlike Struct, which coerces every number to a double)', () => {
    const payload = { seq: Number.MAX_SAFE_INTEGER };
    expect(decodePayload(encodePayload(payload)).seq).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('decodePayload treats an empty/absent string as {}, matching DriverEvent.payload\'s "always an object" contract', () => {
    expect(decodePayload('')).toEqual({});
    expect(decodePayload(undefined)).toEqual({});
  });
});
