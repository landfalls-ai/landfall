import { emptyStateActions, EMPTY_ACTION_LABEL, type EmptyStateInput } from './emptyState';

const input = (over: Partial<EmptyStateInput> = {}): EmptyStateInput => ({
  status: 'no-data',
  windowIsIncident: false,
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

  it('does NOT offer to widen when the canvas is already on the incident window', () => {
    // The incident window is the default, so this is the common case rather than the
    // edge case: a button that would change nothing reads as a broken button.
    expect(emptyStateActions(input({ windowIsIncident: true }))).toEqual(['ask-beacon']);
  });

  it('offers a retry rather than a widen when the source could not be read', () => {
    // A wider window will not reach a source that refused. Offering it would be
    // suggesting a fix that cannot work.
    expect(emptyStateActions(input({ unavailable: true }))).toEqual(['refresh', 'ask-beacon']);
  });

  it('never offers to widen a card that FAILED', () => {
    expect(emptyStateActions(input({ status: 'failed' }))).toEqual(['refresh', 'ask-beacon']);
    expect(emptyStateActions(input({ status: 'failed', windowIsIncident: false }))).not.toContain('widen');
  });

  it('offers nothing the host did not wire', () => {
    // An offer that cannot fire is worse than no offer.
    expect(emptyStateActions(input({ canWiden: false, canAsk: false, canRefresh: false }))).toEqual([]);
    expect(emptyStateActions(input({ canWiden: false }))).toEqual(['ask-beacon']);
    expect(emptyStateActions(input({ status: 'failed', canRefresh: false }))).toEqual(['ask-beacon']);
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
