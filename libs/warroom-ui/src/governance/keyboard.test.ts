// keyboard.test.ts — J/K/E in the ledger (spec 20260929-201526, FR-027).
import { isTypingTarget, ledgerKey } from './keyboard';

const keys = ['a', 'b', 'c'];

describe('ledgerKey', () => {
  it('moves down with J and up with K, staying at the ends', () => {
    expect(ledgerKey({ key: 'j' }, keys, 'a')).toEqual({ kind: 'focus', key: 'b' });
    expect(ledgerKey({ key: 'J' }, keys, 'c')).toEqual({ kind: 'focus', key: 'c' });
    expect(ledgerKey({ key: 'k' }, keys, 'b')).toEqual({ kind: 'focus', key: 'a' });
    expect(ledgerKey({ key: 'k' }, keys, 'a')).toEqual({ kind: 'focus', key: 'a' });
  });
  it('starts at the first or last row when nothing is focused', () => {
    expect(ledgerKey({ key: 'j' }, keys, null)).toEqual({ kind: 'focus', key: 'a' });
    expect(ledgerKey({ key: 'k' }, keys, null)).toEqual({ kind: 'focus', key: 'c' });
  });
  it('toggles all with E', () => {
    expect(ledgerKey({ key: 'e' }, keys, 'a')).toEqual({ kind: 'toggle-all' });
  });
  it('never fires while typing or with a modifier', () => {
    expect(ledgerKey({ key: 'j', target: { tagName: 'INPUT' } }, keys, 'a')).toEqual({ kind: 'none' });
    expect(ledgerKey({ key: 'e', target: { tagName: 'textarea' } }, keys, 'a')).toEqual({ kind: 'none' });
    expect(ledgerKey({ key: 'j', metaKey: true }, keys, 'a')).toEqual({ kind: 'none' });
    expect(isTypingTarget({ isContentEditable: true })).toBe(true);
  });
});
