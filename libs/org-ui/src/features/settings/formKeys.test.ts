// formKeys.test.ts: Enter in a settings form field runs the form's action, and
// nothing else does (specs/20261018-ui-overhaul, T061, T062).
import type React from 'react';
import { enterRuns } from './formKeys';

function keyEvent(over: { key?: string; tag?: string; shift?: boolean; composing?: boolean }): { event: React.KeyboardEvent<HTMLFormElement>; prevented: () => boolean } {
  let prevented = false;
  const event = {
    key: over.key ?? 'Enter',
    shiftKey: over.shift ?? false,
    nativeEvent: { isComposing: over.composing ?? false },
    target: { tagName: over.tag ?? 'INPUT' },
    preventDefault: () => {
      prevented = true;
    },
  } as unknown as React.KeyboardEvent<HTMLFormElement>;
  return { event, prevented: () => prevented };
}

describe('enterRuns', () => {
  it('runs the action on Enter inside an input, and stops the browser submitting as well', () => {
    const action = jest.fn();
    const { event, prevented } = keyEvent({});
    enterRuns(action)(event);
    expect(action).toHaveBeenCalledTimes(1);
    expect(prevented()).toBe(true);
  });

  it.each([
    ['another key', { key: 'a' }],
    ['Enter on a button', { tag: 'BUTTON' }],
    ['Enter on a select', { tag: 'SELECT' }],
    ['Shift and Enter', { shift: true }],
    ['Enter while composing text', { composing: true }],
  ])('does nothing for %s', (_name, over) => {
    const action = jest.fn();
    const { event, prevented } = keyEvent(over);
    enterRuns(action)(event);
    expect(action).not.toHaveBeenCalled();
    expect(prevented()).toBe(false);
  });
});
