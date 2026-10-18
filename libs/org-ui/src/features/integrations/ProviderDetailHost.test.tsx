// ProviderDetailHost.test.tsx: specs/20261018-ui-overhaul (T056, FR-005). The
// detail docks at 1280px and up and is a Drawer (a full-screen sheet under
// 720px, which the Drawer's own CSS handles) below that.
import { renderToStaticMarkup } from 'react-dom/server';
import type { Provider } from '../../api';
import { DOCK_MIN_WIDTH, ProviderDetailHost, isDocked } from './ProviderDetailHost';

const datadog: Provider = { id: 'datadog', name: 'Datadog', capabilities: ['telemetry'], configSchema: { fields: [] } };
const noop = (): void => undefined;

const render = (docked: boolean) =>
  renderToStaticMarkup(
    <ProviderDetailHost provider={datadog} docked={docked} onClose={noop} use={<div>THE-SWITCH</div>}>
      <div>THE-PANE</div>
    </ProviderDetailHost>,
  );

describe('isDocked', () => {
  it('docks from 1280px, and treats an unmeasured area as wide', () => {
    expect(DOCK_MIN_WIDTH).toBe(1280);
    expect(isDocked(1280)).toBe(true);
    expect(isDocked(1600)).toBe(true);
    expect(isDocked(1279)).toBe(false);
    expect(isDocked(390)).toBe(false);
    expect(isDocked(0)).toBe(true);
  });
});

describe('ProviderDetailHost', () => {
  it('docks beside the catalog with a close button and the switch above the pane', () => {
    const html = render(true);
    expect(html).toContain('data-testid="integ-dock"');
    expect(html).toContain('aria-label="Datadog settings"');
    expect(html).toContain('aria-label="Close"');
    expect(html).not.toContain('role="dialog"');
    expect(html.indexOf('THE-SWITCH')).toBeGreaterThan(-1);
    expect(html.indexOf('THE-SWITCH')).toBeLessThan(html.indexOf('THE-PANE'));
  });

  it('opens a labelled drawer when it cannot dock', () => {
    const html = render(false);
    expect(html).toContain('role="dialog"');
    expect(html).toMatch(/<h2 id="[^"]+" class="ds-drawer-title"[^>]*>Datadog settings<\/h2>/);
    expect(html).toContain('ds-drawer--md');
    expect(html).toContain('integ-in-drawer');
    expect(html).not.toContain('data-testid="integ-dock"');
    expect(html).toContain('THE-SWITCH');
    expect(html).toContain('THE-PANE');
  });
});
