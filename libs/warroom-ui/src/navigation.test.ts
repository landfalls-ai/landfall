// navigateTo: an address with no click to hand over (a menu item, a timer).
// The host's handleLinkClick decides; when it does not take the address the page
// loads natively.
import { configureWarRoomUi, warRoomHost } from './host';
import { navigateTo } from './navigation';

type Host = ReturnType<typeof warRoomHost>;
type ClickHandler = NonNullable<Host['handleLinkClick']>;

function withHost(
  handleLinkClick: ClickHandler | undefined,
  run: (assign: jest.Mock) => void,
): void {
  const base = warRoomHost();
  const assign = jest.fn();
  const win = globalThis as unknown as { window: { location?: unknown } };
  const beforeLocation = win.window.location;
  win.window.location = { assign };
  const { handleLinkClick: _drop, ...rest } = base;
  void _drop;
  configureWarRoomUi(handleLinkClick ? { ...rest, handleLinkClick } : rest);
  try {
    run(assign);
  } finally {
    configureWarRoomUi(base);
    win.window.location = beforeLocation;
  }
}

describe('navigateTo', () => {
  it('offers the host a plain left click on a plain link, and does not reload when it takes it', () => {
    const seen: unknown[] = [];
    withHost(
      (e, href) => {
        seen.push({
          href,
          button: e.button,
          modified: e.metaKey || e.ctrlKey || e.shiftKey || e.altKey,
          target: e.currentTarget.target,
        });
        e.preventDefault();
      },
      (assign) => {
        navigateTo('/o/acme/settings');
        expect(seen).toEqual([
          { href: '/o/acme/settings', button: 0, modified: false, target: '' },
        ]);
        expect(assign).not.toHaveBeenCalled();
      },
    );
  });

  it('loads the page natively when the host leaves the address to the browser', () => {
    withHost(
      () => undefined,
      (assign) => {
        navigateTo('https://example.com/docs');
        expect(assign).toHaveBeenCalledWith('https://example.com/docs');
      },
    );
  });

  it('loads the page natively when the host has no link handler (a panel with no router)', () => {
    withHost(undefined, (assign) => {
      navigateTo('/settings');
      expect(assign).toHaveBeenCalledWith('/settings');
    });
  });
});
