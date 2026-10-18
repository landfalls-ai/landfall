// useReturnFocus — specs/20261018-ui-overhaul (T020, T021).
// The focus restore itself needs a browser (verified there); under string
// rendering the contract is that the handler takes over from Radix's own
// close handling and never throws without a `document`.
import { renderToStaticMarkup } from 'react-dom/server';
import { useReturnFocus } from './returnFocus';

function capture(open: boolean): (e: Event) => void {
  let handler: ((e: Event) => void) | undefined;
  function Probe(): null {
    handler = useReturnFocus(open);
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return handler!;
}

describe('useReturnFocus', () => {
  it('prevents Radix\'s default close focus (which would target a missing Trigger)', () => {
    const handler = capture(true);
    const event = { preventDefault: jest.fn() } as unknown as Event;
    expect(() => handler(event)).not.toThrow();
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('does nothing else when no element had focus (no document under string rendering)', () => {
    const handler = capture(false);
    const event = { preventDefault: jest.fn() } as unknown as Event;
    expect(() => handler(event)).not.toThrow();
  });
});
