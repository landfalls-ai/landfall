// incident-cursor.spec.ts — feature 047: opaque cursor encode/decode.
import { encodeCursor, decodeCursor } from './incident-cursor';

describe('incident-cursor (047)', () => {
  it('round-trips a range of numbers', () => {
    for (const n of [1, 2, 42, 1000, 999_999]) {
      expect(decodeCursor(encodeCursor(n))).toBe(n);
    }
  });

  it('rejects an empty string', () => {
    expect(() => decodeCursor('')).toThrow();
  });

  it('rejects a non-base64 string', () => {
    expect(() => decodeCursor('!!!not-base64!!!')).toThrow();
  });

  it('rejects a future/unsupported version tag (i2:)', () => {
    const raw = Buffer.from('i2:42', 'utf8').toString('base64url');
    expect(() => decodeCursor(raw)).toThrow();
  });

  it('rejects a non-integer payload (i1:abc)', () => {
    const raw = Buffer.from('i1:abc', 'utf8').toString('base64url');
    expect(() => decodeCursor(raw)).toThrow();
  });

  it('rejects a negative number (i1:-1)', () => {
    const raw = Buffer.from('i1:-1', 'utf8').toString('base64url');
    expect(() => decodeCursor(raw)).toThrow();
  });

  it('rejects zero (i1:0)', () => {
    const raw = Buffer.from('i1:0', 'utf8').toString('base64url');
    expect(() => decodeCursor(raw)).toThrow();
  });

  it('rejects a decodable base64 payload with no colon at all', () => {
    const raw = Buffer.from('i1abc', 'utf8').toString('base64url');
    expect(() => decodeCursor(raw)).toThrow();
  });

  it('never returns a default value on failure — always throws', () => {
    expect(() => decodeCursor('garbage')).toThrow();
  });
});
