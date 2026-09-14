// org-picker-view.spec.tsx — which screen the panel shows, and what the
// mandatory org picker is (specs/20260914-090029-edge-desktop-parity, T020;
// spec US1 scenarios 1–4, FR-003, FR-008; analysis finding C1).
//
// The view rule is `view-selection.ts`'s pure `selectView`, driven here with
// fixture sessions. The picker and the settings row are server-rendered with
// fixture props (`react-dom/server`; effects do not run, which is the point —
// no daemon, no bridge, the markup alone is what is asserted).
import { renderToStaticMarkup } from 'react-dom/server';

import { selectView } from '../src/panel/ui/view-selection';
import { OrgSwitcher } from '../src/panel/ui/OrgSwitcher';
import { ControlPlaneRow } from '../src/panel/ui/Settings';

describe('selectView — the top-level screen (US1 scenarios 1–4)', () => {
  it('signed out and not joined → welcome', () => {
    expect(selectView({ orgSession: { signedIn: false }, joined: false })).toBe('welcome');
  });

  it('signed in with no organization chosen → the mandatory org picker', () => {
    expect(selectView({ orgSession: { signedIn: true }, joined: false })).toBe('org-picker');
  });

  it('signed in with an organization chosen → shell', () => {
    expect(selectView({ orgSession: { signedIn: true, orgSlug: 'acme' }, joined: false })).toBe('shell');
  });

  it('joined by link while signed out → shell in guest mode (FR-008)', () => {
    expect(selectView({ orgSession: { signedIn: false }, joined: true })).toBe('shell');
  });

  it('joined by link while signed in with no org chosen → shell, the picker never blocks a live room', () => {
    expect(selectView({ orgSession: { signedIn: true }, joined: true })).toBe('shell');
  });

  it('asking for Attach while signed out opens the shell in guest mode (FR-008; ⌘8)', () => {
    expect(selectView({ orgSession: { signedIn: false }, joined: false, destinationPage: 'attach' })).toBe('shell');
    // And the app's own Settings page (Settings… ⌘,): machine-level, like Attach (FR-009 scenario 3; T094).
    expect(selectView({ orgSession: { signedIn: false }, joined: false, destinationPage: 'app-settings' })).toBe('shell');
    expect(selectView({ orgSession: { signedIn: false }, joined: false, destinationPage: 'settings' })).toBe('welcome');
    expect(selectView({ orgSession: { signedIn: false }, joined: false, destinationPage: 'settings' })).toBe('welcome');
  });

  it('a session that flips to signedIn: false mid-run → welcome on the next read, never stale org content (FR-003)', () => {
    const before = selectView({ orgSession: { signedIn: true, orgSlug: 'acme' }, joined: false });
    expect(before).toBe('shell');
    // The daemon revoked/expired the session; `orgSlug` is gone with it, but
    // even if a stale slug lingered the signed-in check comes first.
    expect(selectView({ orgSession: { signedIn: false }, joined: false })).toBe('welcome');
    expect(selectView({ orgSession: { signedIn: false, orgSlug: 'acme' }, joined: false })).toBe('welcome');
  });
});

describe('OrgSwitcher in page mode — a full page, one list, no dismiss (T019)', () => {
  const html = renderToStaticMarkup(
    <OrgSwitcher session={{ signedIn: true, email: 'a@example.test' }} onSwitched={async () => undefined} />,
  );

  it('renders as a page with a title and no Close control', () => {
    expect(html).toContain('edge-org-switcher--page');
    expect(html).toContain('Choose an organization');
    expect(html).not.toContain('>Close<');
  });

  it('keeps its explanation behind a popover trigger, not on the page (panel-navigation §5)', () => {
    // The popover is closed at rest, so the sentence is not in the markup —
    // only the trigger that reveals it.
    expect(html).toContain('Why am I choosing an organization?');
    expect(html).not.toContain('data-explains');
    expect(html).not.toContain('never picks one for you');
  });

  it('the voluntary switcher (onClose given) keeps its Close control and is not a page', () => {
    const voluntary = renderToStaticMarkup(
      <OrgSwitcher session={{ signedIn: true }} onClose={() => undefined} onSwitched={async () => undefined} />,
    );
    expect(voluntary).toContain('>Close<');
    expect(voluntary).not.toContain('edge-org-switcher--page');
  });
});

describe('Settings › This machine › control plane row (T018)', () => {
  it('names the bundled host without a chip', () => {
    const html = renderToStaticMarkup(
      <ControlPlaneRow config={{ apiBase: 'https://api.landfalls.ai', webBase: 'https://app.landfalls.ai', source: 'bundled' }} />,
    );
    expect(html).toContain('Connected to');
    expect(html).toContain('app.landfalls.ai');
    expect(html).not.toContain('https://');
    expect(html).not.toContain('Set by your organization');
  });

  it('says "Set by your organization" when the value was not the shipped default', () => {
    for (const source of ['env', 'options'] as const) {
      const html = renderToStaticMarkup(
        <ControlPlaneRow config={{ apiBase: 'https://api.corp.example', webBase: 'https://landfall.corp.example', source }} />,
      );
      expect(html).toContain('landfall.corp.example');
      expect(html).toContain('Set by your organization');
    }
  });

  it('reports "Not configured" when nothing set it, and while the daemon is unreachable', () => {
    expect(renderToStaticMarkup(<ControlPlaneRow config={{ source: 'unset' }} />)).toContain('Not configured');
    expect(renderToStaticMarkup(<ControlPlaneRow config={undefined} />)).toContain('Not configured');
  });
});
