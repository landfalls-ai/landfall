import { emptyStateActions, EMPTY_ACTION_LABEL, type EmptyStateInput } from './emptyState';

const input = (over: Partial<EmptyStateInput> = {}): EmptyStateInput => ({
  status: 'no-data',
  wideningWidens: true,
  unavailable: false,
  canWiden: true,
  canAsk: true,
  canRefresh: true,
  ...over,
});

describe('emptyStateActions', () => {
  it('offers to widen and to ask, for an empty narrowed window', () => {
    expect(emptyStateActions(input())).toEqual(['widen', 'ask-beacon']);
  });

  it('does NOT offer to widen when widening would not widen', () => {
    // Two cases collapse into this one flag, and the caller decides which: the canvas
    // is already on the incident window (the default, so the COMMON case), or the
    // viewer picked something wider than the incident window and "widening" would
    // actually narrow it. Either way a button that does not do what it says is worse
    // than no button. `widensToIncident` in state/canvasView.ts answers it.
    expect(emptyStateActions(input({ wideningWidens: false }))).toEqual(['ask-beacon']);
  });

  it('offers ONE retry, no widen and no second button, when the source could not be read', () => {
    // A wider window will not reach a source that refused. Offering it would be
    // suggesting a fix that cannot work. "Ask Beacon why" is in the card menu (T040).
    expect(emptyStateActions(input({ unavailable: true }))).toEqual(['refresh']);
  });

  it('never offers to widen a card that FAILED', () => {
    expect(emptyStateActions(input({ status: 'failed' }))).toEqual(['refresh']);
    expect(emptyStateActions(input({ status: 'failed', wideningWidens: true }))).not.toContain('widen');
  });

  it('offers nothing the host did not wire', () => {
    // An offer that cannot fire is worse than no offer.
    expect(emptyStateActions(input({ canWiden: false, canAsk: false, canRefresh: false }))).toEqual([]);
    expect(emptyStateActions(input({ canWiden: false }))).toEqual(['ask-beacon']);
    expect(emptyStateActions(input({ status: 'failed', canRefresh: false }))).toEqual([]);
  });

  it('has words for every action it can return', () => {
    const all = new Set([
      ...emptyStateActions(input()),
      ...emptyStateActions(input({ status: 'failed' })),
      ...emptyStateActions(input({ unavailable: true })),
    ]);
    for (const a of all) expect(EMPTY_ACTION_LABEL[a]).toBeTruthy();
  });
});
