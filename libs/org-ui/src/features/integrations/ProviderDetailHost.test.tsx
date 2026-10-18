// ProviderDetailHost.test.tsx: specs/20261018-ui-overhaul (T056, FR-005). The
// detail docks when the area is 1100px wide or more (a 1366px and a 1440px
// window with the rail expanded) and is a Drawer (a full-screen sheet under
// 720px, which the Drawer's own CSS handles) below that.
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Provider } from '../../api';
import { DOCK_FALLBACK_WIDTH, DOCK_MIN_WIDTH, ProviderDetailHost, RAIL_AND_PADDING, initialAreaWidth, isDocked } from './ProviderDetailHost';

const datadog: Provider = { id: 'datadog', name: 'Datadog', capabilities: ['telemetry'], configSchema: { fields: [] } };
const noop = (): void => undefined;

const render = (docked: boolean) =>
  renderToStaticMarkup(
    <ProviderDetailHost provider={datadog} docked={docked} onClose={noop} use={<div>THE-SWITCH</div>}>
      <div>THE-PANE</div>
    </ProviderDetailHost>,
  );

describe('isDocked', () => {
  it('docks from 1100px, and treats an unmeasured area as wide', () => {
    expect(DOCK_MIN_WIDTH).toBe(1100);
    expect(isDocked(1100)).toBe(true);
    expect(isDocked(1600)).toBe(true);
    expect(isDocked(1099)).toBe(false);
    expect(isDocked(390)).toBe(false);
    expect(isDocked(0)).toBe(true);
  });

  it('docks at 1366px and 1440px windows with the rail expanded, and not at 1280px or 1024px', () => {
    // The area is the window less the expanded rail and the page padding
    // (1196px measured at 1440px; the same 244px less at the other widths). At
    // 1024px the rail is compact and the area measured 916px.
    const RAIL_AND_PADDING = 244;
    expect(isDocked(1440 - RAIL_AND_PADDING)).toBe(true);
    expect(isDocked(1366 - RAIL_AND_PADDING)).toBe(true);
    expect(isDocked(1280 - RAIL_AND_PADDING)).toBe(false);
    expect(isDocked(916)).toBe(false);
  });
});

describe('initialAreaWidth', () => {
  const win = globalThis as unknown as { window: { innerWidth: number } };
  const original = win.window.innerWidth;
  afterEach(() => {
    win.window.innerWidth = original;
  });

  it('starts from the window less the rail, so a phone starts narrow instead of docked for a frame', () => {
    win.window.innerWidth = 390;
    expect(isDocked(initialAreaWidth())).toBe(false);
    win.window.innerWidth = 1440;
    expect(initialAreaWidth()).toBe(1440 - RAIL_AND_PADDING);
    expect(isDocked(initialAreaWidth())).toBe(true);
    win.window.innerWidth = 1280;
    expect(isDocked(initialAreaWidth())).toBe(false);
  });

  it('falls back to the docked width when there is no window to ask', () => {
    win.window.innerWidth = 0;
    expect(initialAreaWidth()).toBe(DOCK_FALLBACK_WIDTH);
    expect(isDocked(DOCK_FALLBACK_WIDTH)).toBe(true);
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

describe('the sheet\'s sticky save bar', () => {
  const css = readFileSync(join(__dirname, 'integrations.css'), 'utf8');

  it('sticks only the detail\'s own footer, not every action row inside the drawer', () => {
    expect(css).toMatch(/\.integ-in-drawer \.integ-actions--footer\s*\{[^}]*position:\s*sticky/);
    expect(css).not.toMatch(/\.integ-in-drawer \.integ-actions\s*\{/);
  });

  it('lets the GitHub rows stack one field per line when their pane is narrow', () => {
    expect(css).toMatch(/@container integ-rows \(max-width: 559\.98px\)\s*\{[^@]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  });
});
