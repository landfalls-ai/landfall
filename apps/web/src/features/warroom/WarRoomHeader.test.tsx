// Feature 048 — the incident header is now the home for everything
// incident-scoped (severity/status/elapsed/Share/Voice/Start), since account
// chrome moved to the persistent `AppRail` and the side menu that used to
// hold these is deleted. Rendered to a static string (no jsdom needed).
import { renderToStaticMarkup } from 'react-dom/server';
import { WarRoomHeader } from './WarRoomHeader';

const RAW_UUID = '018f9c2a-1b3d-7e4f-9a2b-1c2d3e4f5a6b';

const baseProps = {
  slug: 'acme',
  displayId: 'Acme 42',
  investigation: 'idle' as const,
  onStart: () => undefined,
  onVoice: () => undefined,
  onShareAgent: () => undefined,
  onShareIncident: () => undefined,
  onConnectAssistant: () => undefined,
};

describe('WarRoomHeader (incident-scoped controls)', () => {
  it('renders the human-readable incident id and no raw uuid', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('Acme 42');
    expect(html).not.toContain(RAW_UUID);
    // no truncated-uuid pattern either
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
  });

  it('renders a skeleton, never a fallback string, while the id has not loaded', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} displayId={null} />);
    expect(html).toContain('wr-title-skeleton');
    expect(html).not.toContain('>Incident<');
  });

  it('hosts the incident-scoped controls that used to live in the deleted side menu', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} severity="sev2" status="open" openedAt={new Date().toISOString()} />,
    );
    expect(html).toContain('SEV2');
    expect(html).toContain('open');
    expect(html).toContain('Elapsed');
    expect(html).toContain('Share ▾');
    expect(html).toContain('Start investigation');
  });

  it('links back to the organization\'s incident list — the Incidents tab, not Overview', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('Incidents');
    expect(html).toContain('/?org=1&amp;slug=acme&amp;tab=incidents');
  });

  it('shows the agent-investigating state and disables the start button while running', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="running" />);
    expect(html).toContain('Agent investigating');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>/);
  });

  it('badges self-monitoring incidents distinct from customer incidents (FR-015)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} selfMonitoring />);
    expect(html).toContain('Self-monitoring');
  });

  it('does not badge an ordinary customer incident', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).not.toContain('Self-monitoring');
  });
});
