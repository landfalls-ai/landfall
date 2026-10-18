// BeliefWhyPanel.mount.test.tsx: the admin actions of a thought, mounted onto the minimal host in
// `testing/hostNode` (no jsdom). Delete is the shared inline two-step (`ConfirmAction`): the first
// click only asks, Cancel puts the Delete button back, and only "Confirm delete" calls the
// handler. A failure is reported under the actions, and Retire and Correct still open their own
// forms. The string renders of each state are in BeliefWhyPanel.test.tsx.
import React from 'react';
import { buttonByText, byRole, click, installHostGlobals, mountOn, settle, unmount, type Mounted } from '../../testing/hostNode';
import { BeliefWhyView } from './BeliefWhyPanel';
import { POOL, POOL_DETAIL } from './learning.fixtures';

beforeAll(installHostGlobals);

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
});

const view = (props: Partial<React.ComponentProps<typeof BeliefWhyView>> = {}): React.ReactElement => (
  <BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister {...props} />
);

describe('<BeliefWhyView> delete', () => {
  it('asks first, and calls onDelete only from "Confirm delete"', async () => {
    const onDelete = jest.fn().mockResolvedValue(undefined);
    mounted = await mountOn(view({ onDelete }));
    const c = mounted.container;
    expect(buttonByText(c, 'Confirm delete')).toBeNull();
    await click(buttonByText(c, 'Delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(c.textContent).toContain('Delete this thought for good?');
    expect(byRole(c, 'group').map((g) => g.getAttribute('aria-label'))).toEqual(['Confirm delete']);
    await click(buttonByText(c, 'Confirm delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('Cancel puts the Delete button back and deletes nothing', async () => {
    const onDelete = jest.fn().mockResolvedValue(undefined);
    mounted = await mountOn(view({ onDelete }));
    const c = mounted.container;
    await click(buttonByText(c, 'Delete'));
    await click(buttonByText(c, 'Cancel'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(c.textContent).not.toContain('Delete this thought for good?');
    expect(buttonByText(c, 'Delete')).not.toBeNull();
  });

  it('opens already asking when started in delete mode', async () => {
    mounted = await mountOn(view({ initialMode: 'delete' }));
    expect(mounted.container.textContent).toContain('Delete this thought for good?');
    expect(buttonByText(mounted.container, 'Confirm delete')).not.toBeNull();
  });

  it('reports a failed delete under the actions in words, with the question put away', async () => {
    const onDelete = jest.fn().mockRejectedValue(new Error('You do not have access to do that.'));
    mounted = await mountOn(view({ onDelete }));
    const c = mounted.container;
    await click(buttonByText(c, 'Delete'));
    await click(buttonByText(c, 'Confirm delete'));
    await settle();
    expect(byRole(c, 'alert').map((a) => a.textContent)).toEqual(['You do not have access to do that.']);
    expect(buttonByText(c, 'Delete')).not.toBeNull();
    expect(buttonByText(c, 'Confirm delete')).toBeNull();
  });

  it('leaves Correct and Retire working: each opens its own form', async () => {
    mounted = await mountOn(view());
    const c = mounted.container;
    await click(buttonByText(c, 'Retire'));
    expect(c.textContent).toContain('Why are you retiring this thought?');
    expect(buttonByText(c, 'Delete')).toBeNull();
    await click(buttonByText(c, 'Cancel'));
    await click(buttonByText(c, 'Correct'));
    expect(c.textContent).toContain('Once a person corrects a thought');
    await click(buttonByText(c, 'Cancel'));
    expect(buttonByText(c, 'Delete')).not.toBeNull();
  });
});
