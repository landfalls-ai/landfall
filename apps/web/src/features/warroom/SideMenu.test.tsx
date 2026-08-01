// Feature 031 US2 — the side menu is CLOSED by default (renders only the thin
// rail, aria-expanded=false) and does NOT surface the former top-bar actions
// until opened (SC-004/SC-005). Rendered to a static string (no jsdom); the
// store initializes from an empty localStorage → collapsed by default.
import { renderToStaticMarkup } from 'react-dom/server';
import { SideMenu } from './SideMenu';
import type { IncidentMeta } from './hooks/useIncidentMeta';

const meta: IncidentMeta = {
  title: null,
  status: null,
  severity: null,
  number: null,
  displayId: null,
  selfMonitoring: false,
};

describe('SideMenu (left-edge, closed by default)', () => {
  it('renders the collapsed rail by default and hides the former top-bar actions', () => {
    const html = renderToStaticMarkup(
      <SideMenu
        slug="acme"
        incident="id"
        meta={meta}
        openedAt={null}
        investigation="idle"
        onStart={() => undefined}
        onVoice={() => undefined}
        onShareAgent={() => undefined}
        onShareIncident={() => undefined}
      onConnectAssistant={() => undefined}
      />,
    );
    // collapsed rail
    expect(html).toContain('wr-sidemenu--collapsed');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Menu');
    // the moved actions/nav are NOT rendered while collapsed
    for (const hidden of ['Start investigation', 'Postmortem', 'Status page', 'Share with agent']) {
      expect(html).not.toContain(hidden);
    }
  });
});
