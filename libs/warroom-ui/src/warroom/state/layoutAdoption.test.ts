import {
  DEFAULT_ADOPTION,
  adoptShared,
  adoptionKey,
  decideAdoption,
  justShared,
  keepMine,
  loadAdoption,
  markDiverged,
  saveAdoption,
  type LayoutAdoption,
} from './layoutAdoption';

const own = (seq: number): LayoutAdoption => ({ v: 1, state: 'own', seq });
const following = (seq: number): LayoutAdoption => ({ v: 1, state: 'following', seq });

describe('decideAdoption — one guard, used identically in every state', () => {
  it('unset + a share exists: apply silently, no offer, becomes following', () => {
    expect(decideAdoption({ adoption: DEFAULT_ADOPTION, sharedSeq: 3 })).toEqual({
      apply: true,
      offer: false,
      next: following(3),
    });
  });
  it('unset + nothing shared yet: a true no-op', () => {
    expect(decideAdoption({ adoption: DEFAULT_ADOPTION, sharedSeq: null })).toEqual({
      apply: false,
      offer: false,
      next: DEFAULT_ADOPTION,
    });
  });
  it('following + a newer share: keep mirroring transparently', () => {
    expect(decideAdoption({ adoption: following(3), sharedSeq: 7 })).toEqual({
      apply: true,
      offer: false,
      next: following(7),
    });
  });
  it('following + the SAME share: a no-op, not a re-apply', () => {
    expect(decideAdoption({ adoption: following(3), sharedSeq: 3 })).toEqual({
      apply: false,
      offer: false,
      next: following(3),
    });
  });
  it('following + no share visible (a stale/short read): does NOT un-follow', () => {
    expect(decideAdoption({ adoption: following(3), sharedSeq: null })).toEqual({
      apply: false,
      offer: false,
      next: following(3),
    });
  });
  it('own + a newer share: offer only, nothing applied yet', () => {
    expect(decideAdoption({ adoption: own(3), sharedSeq: 7 })).toEqual({
      apply: false,
      offer: true,
      next: own(3),
    });
  });
  it('own + the same or an older share: no repeat offer', () => {
    expect(decideAdoption({ adoption: own(7), sharedSeq: 7 })).toEqual({ apply: false, offer: false, next: own(7) });
    expect(decideAdoption({ adoption: own(7), sharedSeq: 3 })).toEqual({ apply: false, offer: false, next: own(7) });
  });
  it('own + nothing shared yet: a true no-op', () => {
    expect(decideAdoption({ adoption: own(7), sharedSeq: null })).toEqual({ apply: false, offer: false, next: own(7) });
  });
});

describe('the explicit transitions', () => {
  it('adoptShared / keepMine answer the offer', () => {
    expect(adoptShared(9)).toEqual(following(9));
    expect(keepMine(9)).toEqual(own(9));
  });
  it('markDiverged moves following -> own at the SAME seq (this share stops being re-offered, a newer one still would be)', () => {
    expect(markDiverged(following(5))).toEqual(own(5));
  });
  it('markDiverged is a no-op outside following', () => {
    expect(markDiverged(own(5))).toEqual(own(5));
    expect(markDiverged(DEFAULT_ADOPTION)).toEqual(DEFAULT_ADOPTION);
  });
  it('justShared moves straight to following regardless of prior state — the self-share fix', () => {
    expect(justShared(11)).toEqual(following(11));
  });
  it('the seq -1 sentinel never collides with a real share: seq 0 is real and still counts as news', () => {
    expect(decideAdoption({ adoption: DEFAULT_ADOPTION, sharedSeq: 0 }).apply).toBe(true);
  });
});

describe('storage', () => {
  beforeEach(() => window.localStorage.clear());
  it('keys per viewer per room per scope, the layoutKey convention', () => {
    expect(adoptionKey('acme', 'inc-1', 'shared')).toBe('landfall.warroom.canvasLayoutAdoption.acme.inc-1.shared');
  });
  it('round-trips, and a missing key is the default', () => {
    const key = adoptionKey('acme', 'inc-1', 'shared');
    expect(loadAdoption(key)).toEqual(DEFAULT_ADOPTION);
    saveAdoption(key, following(4));
    expect(loadAdoption(key)).toEqual(following(4));
  });
  it('garbage in storage yields the default', () => {
    const key = adoptionKey('acme', 'inc-1', 'shared');
    window.localStorage.setItem(key, '{not json');
    expect(loadAdoption(key)).toEqual(DEFAULT_ADOPTION);
    window.localStorage.setItem(key, JSON.stringify({ v: 1, state: 'orbiting', seq: 4 }));
    expect(loadAdoption(key)).toEqual(DEFAULT_ADOPTION);
    window.localStorage.setItem(key, JSON.stringify({ v: 2, state: 'own', seq: 4 }));
    expect(loadAdoption(key)).toEqual(DEFAULT_ADOPTION);
  });
});
