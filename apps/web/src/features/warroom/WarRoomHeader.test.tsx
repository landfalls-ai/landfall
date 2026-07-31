// Feature 031 US1 (web) — the clean top bar renders ONLY the human-readable
// incident id (no raw uuid), and no longer hosts the moved nav/actions
// (SC-001/SC-005/SC-010). Rendered to a static string (no jsdom needed).
import { renderToStaticMarkup } from 'react-dom/server';
import { WarRoomHeader } from './WarRoomHeader';

const RAW_UUID = '018f9c2a-1b3d-7e4f-9a2b-1c2d3e4f5a6b';

describe('WarRoomHeader (clean top bar)', () => {
  it('renders the human-readable incident id and no raw uuid', () => {
    const html = renderToStaticMarkup(<WarRoomHeader displayId="Acme 42" />);
    expect(html).toContain('Acme 42');
    expect(html).not.toContain(RAW_UUID);
    // no truncated-uuid pattern either
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
  });

  it('does not host the former top-bar nav/actions (they moved to the side menu)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader displayId="Acme 42" userSlot={null} />);
    for (const moved of [
      'Status page',
      'Postmortem',
      'Comms',
      'Integrations',
      'Share with agent',
      'Voice',
      'Start investigation',
    ]) {
      expect(html).not.toContain(moved);
    }
  });

  it('renders the provided user slot', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader displayId="Acme 42" userSlot={<span>USER_SLOT_MARKER</span>} />,
    );
    expect(html).toContain('USER_SLOT_MARKER');
  });

  it('badges self-monitoring incidents distinct from customer incidents (FR-015)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader displayId="Acme 42" selfMonitoring />);
    expect(html).toContain('Self-monitoring');
  });

  it('does not badge an ordinary customer incident', () => {
    const html = renderToStaticMarkup(<WarRoomHeader displayId="Acme 42" />);
    expect(html).not.toContain('Self-monitoring');
  });
});
