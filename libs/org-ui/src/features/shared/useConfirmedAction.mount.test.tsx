// useConfirmedAction.mount.test.tsx: the state a confirm dialog reads while its action happens. The
// hook is mounted onto the minimal host in `testing/hostNode` (no jsdom) through a probe that
// exposes what it returns. Busy while the call is pending, a rejection kept as a human sentence
// (or the caller's fallback for a raw code), a new attempt and `reset` forgetting it, and a call
// that settles after the dialog's owner is gone touching nothing.
import React, { act } from 'react';
import { installHostGlobals, mountOn, settle, unmount, type Mounted } from '../../testing/hostNode';
import { useConfirmedAction, type ConfirmedAction } from './useConfirmedAction';

let latest: ConfirmedAction;
function Probe(): React.ReactElement {
  latest = useConfirmedAction();
  return <div />;
}

beforeAll(installHostGlobals);

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
  jest.restoreAllMocks();
});

/** A promise the test settles by hand, so "pending" can be observed. */
function deferred(): { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void } {
  let resolve: () => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useConfirmedAction', () => {
  it('is idle at first', async () => {
    mounted = await mountOn(<Probe />);
    expect(latest.busy).toBe(false);
    expect(latest.error).toBeNull();
  });

  it('is busy while the action is pending and reports success once it resolves', async () => {
    mounted = await mountOn(<Probe />);
    const call = deferred();
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = latest.run(() => call.promise, 'Could not do it.');
    });
    expect(latest.busy).toBe(true);
    await act(async () => call.resolve());
    expect(await result).toBe(true);
    await settle();
    expect(latest.busy).toBe(false);
    expect(latest.error).toBeNull();
  });

  it('awaits an action that returns a promise before it reports success', async () => {
    mounted = await mountOn(<Probe />);
    const order: string[] = [];
    await act(async () => {
      const ok = await latest.run(async () => {
        await Promise.resolve();
        order.push('action');
      }, 'Could not do it.');
      order.push(ok ? 'ok' : 'failed');
    });
    expect(order).toEqual(['action', 'ok']);
  });

  it('keeps a failure as a human sentence and reports false', async () => {
    mounted = await mountOn(<Probe />);
    let ok = true;
    await act(async () => {
      ok = await latest.run(() => Promise.reject(new Error('You do not have access to do that.')), 'Could not do it.');
    });
    expect(ok).toBe(false);
    expect(latest.error).toBe('You do not have access to do that.');
    expect(latest.busy).toBe(false);
  });

  it('says the caller\'s fallback for a raw API code, never the code', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mounted = await mountOn(<Probe />);
    await act(async () => {
      await latest.run(() => Promise.reject(new Error('some_unmapped_code')), 'Could not archive the policy.');
    });
    expect(latest.error).toBe('Could not archive the policy.');
  });

  it('catches a synchronous throw from the action too', async () => {
    mounted = await mountOn(<Probe />);
    let ok = true;
    await act(async () => {
      ok = await latest.run(() => {
        throw new Error('You do not have access to do that.');
      }, 'Could not do it.');
    });
    expect(ok).toBe(false);
    expect(latest.error).toBe('You do not have access to do that.');
  });

  it('forgets the last failure when the question is asked again, and on reset', async () => {
    mounted = await mountOn(<Probe />);
    await act(async () => {
      await latest.run(() => Promise.reject(new Error('You do not have access to do that.')), 'Could not do it.');
    });
    expect(latest.error).not.toBeNull();
    // A second attempt clears the old reason while it is in flight, and keeps it clear on success.
    const call = deferred();
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = latest.run(() => call.promise, 'Could not do it.');
    });
    expect(latest.error).toBeNull();
    await act(async () => call.resolve());
    expect(await result).toBe(true);

    await act(async () => {
      await latest.run(() => Promise.reject(new Error('You do not have access to do that.')), 'Could not do it.');
    });
    expect(latest.error).not.toBeNull();
    await act(async () => latest.reset());
    expect(latest.error).toBeNull();
  });

  it('lets a call that settles after unmount finish without touching state', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mounted = await mountOn(<Probe />);
    const call = deferred();
    let result: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      result = latest.run(() => call.promise, 'Could not do it.');
    });
    await unmount(mounted);
    mounted = null;
    call.reject(new Error('You do not have access to do that.'));
    expect(await result).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });
});
