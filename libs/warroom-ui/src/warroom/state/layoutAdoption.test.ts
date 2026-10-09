import {
  DEFAULT_ADOPTION,
  adoptShared,
  adoptionKey,
  afterWallEdit,
  decideAdoption,
  justShared,
  keepMine,
  loadAdoption,
  resolveAdoption,
  saveAdoption,
  type LayoutAdoption,
  type WallEdit,
} from './layoutAdoption';
import { EMPTY_LAYOUT, layoutKey, loadLayout, saveLayout, withOrder, withSize, type CanvasLayout } from './canvasLayout';

const own = (seq: number): LayoutAdoption => ({ v: 1, state: 'own', seq });
const following = (seq: number): LayoutAdoption => ({ v: 1, state: 'following', seq });
const blank = (): CanvasLayout => ({ ...EMPTY_LAYOUT, order: [], size: {} });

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
  it('an arrange edit moves following -> own at the SAME seq (this share stops being re-offered, a newer one still would be)', () => {
    expect(afterWallEdit(following(5), 'arrange')).toEqual(own(5));
  });
  it('a curate edit (hide, show, pin, unpin) leaves a following viewer following: a share never touches those', () => {
    const f = following(5);
    expect(afterWallEdit(f, 'curate')).toBe(f);
  });
  it.each<WallEdit>(['arrange', 'curate'])('any %s edit makes an unset viewer own, at seq -1 so the next share is still news', (edit) => {
    expect(afterWallEdit(DEFAULT_ADOPTION, edit)).toEqual(own(-1));
  });
  it.each<WallEdit>(['arrange', 'curate'])('a %s edit changes nothing for an own viewer, and hands back the same object so nothing is written', (edit) => {
    const o = own(5);
    expect(afterWallEdit(o, edit)).toBe(o);
  });
  it('justShared moves straight to following regardless of prior state — the self-share fix', () => {
    expect(justShared(11)).toEqual(following(11));
  });
  it('the seq -1 sentinel never collides with a real share: seq 0 is real and still counts as news', () => {
    expect(decideAdoption({ adoption: DEFAULT_ADOPTION, sharedSeq: 0 }).apply).toBe(true);
  });
});

describe('resolveAdoption: a wall arranged before the record said so', () => {
  it('unset with nothing stored stays unset (the same object)', () => {
    expect(resolveAdoption(DEFAULT_ADOPTION, blank())).toBe(DEFAULT_ADOPTION);
  });
  it('unset with a stored order is own: somebody dragged that wall', () => {
    expect(resolveAdoption(DEFAULT_ADOPTION, withOrder(blank(), ['b', 'a']))).toEqual(own(-1));
  });
  it('unset with only a stored size is own: a resize never writes an order', () => {
    expect(resolveAdoption(DEFAULT_ADOPTION, withSize(blank(), 'a', { span: 2 }))).toEqual(own(-1));
  });
  it('own and following are already an answer, and come back untouched', () => {
    const arranged = withOrder(blank(), ['b', 'a']);
    const o = own(4);
    const f = following(4);
    expect(resolveAdoption(o, arranged)).toBe(o);
    expect(resolveAdoption(f, arranged)).toBe(f);
  });
});

// The bug this suite pins down (2026-09-28): a viewer who arranged their wall
// before ever following a share stayed `unset`, so the incident commander's next
// share replaced their arrangement with no offer. Both paths, end to end through
// the same storage the hook uses: `useSharedLayout` calls `afterWallEdit` on every
// deliberate edit, `resolveAdoption` on every load, and `decideAdoption` on every
// fold change, and nothing else decides anything.
describe('an arrangement made before any share', () => {
  const SLUG = 'acme';
  const INCIDENT = 'inc-1';
  const aKey = adoptionKey(SLUG, INCIDENT, 'shared');
  const lKey = layoutKey(SLUG, INCIDENT, 'shared');
  const load = (): LayoutAdoption => resolveAdoption(loadAdoption(aKey), loadLayout(lKey));
  beforeEach(() => window.localStorage.clear());

  it.each<[string, WallEdit]>([
    ['drags a card', 'arrange'],
    ['resizes a card', 'arrange'],
    ['hides a card', 'curate'],
    ['pins a card', 'curate'],
    ['unpins a card', 'curate'],
  ])('a viewer who %s, then sees a share, is offered it and keeps their wall', (_what, edit) => {
    // Dana has never followed anything: nothing shared yet.
    expect(load()).toEqual(DEFAULT_ADOPTION);
    expect(decideAdoption({ adoption: load(), sharedSeq: null })).toEqual({ apply: false, offer: false, next: DEFAULT_ADOPTION });

    saveAdoption(aKey, afterWallEdit(load(), edit));
    // Persisted exactly like any other `own`.
    expect(JSON.parse(window.localStorage.getItem(aKey) as string)).toEqual(own(-1));

    // Maya shares at seq 12. Offered, never applied, and a reload keeps offering it.
    expect(decideAdoption({ adoption: load(), sharedSeq: 12 })).toEqual({ apply: false, offer: true, next: own(-1) });
    // "Keep mine" records it as seen; the same share is not offered again, a newer one is.
    saveAdoption(aKey, keepMine(12));
    expect(decideAdoption({ adoption: load(), sharedSeq: 12 })).toEqual({ apply: false, offer: false, next: own(12) });
    expect(decideAdoption({ adoption: load(), sharedSeq: 15 }).offer).toBe(true);
  });

  it('a viewer who arranged on an older build (layout stored, no record at all) is offered too', () => {
    saveLayout(lKey, withOrder(blank(), ['edge-widget-2', 'edge-widget-1']));
    expect(decideAdoption({ adoption: load(), sharedSeq: 12 })).toEqual({ apply: false, offer: true, next: own(-1) });
  });

  it('a viewer who never touched their wall still follows every share silently', () => {
    const first = decideAdoption({ adoption: load(), sharedSeq: 12 });
    expect(first).toEqual({ apply: true, offer: false, next: following(12) });
    // The hook applies it: the shared layout lands and the record follows.
    saveLayout(lKey, withOrder(blank(), ['edge-widget-2', 'edge-widget-1']));
    saveAdoption(aKey, first.next);
    // The applied layout is not mistaken for the viewer's own on the next load.
    expect(load()).toEqual(following(12));
    expect(decideAdoption({ adoption: load(), sharedSeq: 15 })).toEqual({ apply: true, offer: false, next: following(15) });
  });

  it('a following viewer who then hides or pins a card keeps following; one who drags stops', () => {
    saveAdoption(aKey, following(12));
    saveAdoption(aKey, afterWallEdit(load(), 'curate'));
    expect(decideAdoption({ adoption: load(), sharedSeq: 15 }).apply).toBe(true);
    saveAdoption(aKey, afterWallEdit(load(), 'arrange'));
    expect(decideAdoption({ adoption: load(), sharedSeq: 15 })).toEqual({ apply: false, offer: true, next: own(12) });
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
