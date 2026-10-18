// useFocusAfterRemoval.mount.test.tsx: the timing of the hook. Focus moves only once the removed row
// has left the list AND the confirm dialog is gone, however late the list catches up; a row that is
// still there afterwards is left alone for the dialog's own focus return. The root is a stand-in
// that records what was focused, since the test host has no focus model.
import React, { act } from 'react';
import { installHostGlobals, mountOn, settle, unmount, type Mounted } from '../../testing/hostNode';
import { useFocusAfterRemoval } from './useFocusAfterRemoval';

const focused: string[] = [];
const trigger = (name: string): { focus: () => void } => ({ focus: () => void focused.push(name) });
const root = {
  current: {
    querySelectorAll: () => [trigger('first'), trigger('second'), trigger('third')],
    querySelector: () => null,
  },
};

let remove: (id: string) => void = () => undefined;
function Probe({ ids, blocked }: { ids: readonly string[]; blocked: boolean }): React.ReactElement {
  remove = useFocusAfterRemoval(root, ids, '.menu', blocked);
  return <div />;
}

beforeAll(installHostGlobals);

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
  focused.length = 0;
});

const rerender = async (el: React.ReactElement): Promise<void> => {
  await act(async () => {
    mounted?.root.render(el);
  });
  await settle();
};

describe('useFocusAfterRemoval', () => {
  it('waits for the row to leave the list and the dialog to close, then focuses the row that took its place', async () => {
    mounted = await mountOn(<Probe ids={['a', 'b', 'c']} blocked />);
    await act(async () => remove('b'));
    await settle();
    // The dialog is still open and the list still holds the row: nothing yet.
    expect(focused).toEqual([]);
    await rerender(<Probe ids={['a', 'b', 'c']} blocked={false} />);
    expect(focused).toEqual([]);
    // The list catches up: 'c' now sits where 'b' did (index 1 of the new triggers).
    await rerender(<Probe ids={['a', 'c']} blocked={false} />);
    expect(focused).toEqual(['second']);
    // Once only.
    await rerender(<Probe ids={['a']} blocked={false} />);
    expect(focused).toEqual(['second']);
  });

  it('does not move focus while the dialog is still open, even after the row has gone', async () => {
    mounted = await mountOn(<Probe ids={['a', 'b']} blocked />);
    await act(async () => remove('a'));
    await rerender(<Probe ids={['b']} blocked />);
    expect(focused).toEqual([]);
    await rerender(<Probe ids={['b']} blocked={false} />);
    expect(focused).toEqual(['first']);
  });

  it('leaves focus alone when the row is still there, for the dialog\'s own focus return', async () => {
    mounted = await mountOn(<Probe ids={['a', 'b']} blocked={false} />);
    await act(async () => remove('a'));
    await settle();
    await rerender(<Probe ids={['a', 'b']} blocked={false} />);
    expect(focused).toEqual([]);
  });
});
