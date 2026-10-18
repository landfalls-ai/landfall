// closeOnEscape: an Escape that closes a room-bar popover hands focus back to
// its trigger when focus was inside it, and leaves focus alone otherwise.
import { closeOnEscape, type DismissSlot } from './useDismiss';

function slot(inside: unknown[]): DismissSlot & { focused: number } {
  const trigger = { focus: () => undefined };
  const s = {
    focused: 0,
    contains: (other: unknown) => inside.includes(other),
    querySelector: (selector: string) =>
      selector === '[aria-haspopup]'
        ? {
            focus: () => {
              s.focused += 1;
              trigger.focus();
            },
          }
        : null,
  };
  return s;
}

describe('closeOnEscape', () => {
  it('closes, then focuses the trigger when focus was on the panel', () => {
    const panelButton = {};
    const s = slot([panelButton]);
    const close = jest.fn();
    closeOnEscape(s, panelButton, close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(s.focused).toBe(1);
  });

  it('closes and leaves focus where it is when focus was elsewhere (the composer)', () => {
    const s = slot([]);
    const close = jest.fn();
    closeOnEscape(s, { composer: true }, close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(s.focused).toBe(0);
  });

  it('closes without a slot or without an active element', () => {
    const close = jest.fn();
    closeOnEscape(null, {}, close);
    closeOnEscape(slot([]), null, close);
    expect(close).toHaveBeenCalledTimes(2);
  });
});
