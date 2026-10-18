// Tooltip — specs/20261018-ui-overhaul (T017, senior review 1 and 2).
// A Radix Tooltip outside a provider throws, and over a hundred suites render
// components standalone, so a bare `Tooltip` must provide for itself. Content is
// rendered in place (no portal), so a `defaultOpen` render shows it.
import { renderToStaticMarkup } from 'react-dom/server';
import { Tooltip, TooltipRoot, TOOLTIP_DELAY_MS, TOOLTIP_SKIP_DELAY_MS } from './Tooltip';

describe('Tooltip', () => {
  it('renders standalone without a TooltipRoot and without throwing', () => {
    expect(() => renderToStaticMarkup(<Tooltip content="Refresh now"><button type="button">R</button></Tooltip>)).not.toThrow();
  });

  it('renders the trigger and no content while closed', () => {
    const html = renderToStaticMarkup(
      <Tooltip content="Refresh now">
        <button type="button">R</button>
      </Tooltip>,
    );
    expect(html).toContain('<button');
    expect(html).toContain('data-state="closed"');
    expect(html).not.toContain('role="tooltip"');
    expect(html).not.toContain('Refresh now');
  });

  it('renders content with role="tooltip" in place when defaultOpen', () => {
    const html = renderToStaticMarkup(
      <Tooltip content="Refresh now" defaultOpen>
        <button type="button">R</button>
      </Tooltip>,
    );
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('class="ds-tooltip"');
    expect(html).toContain('Refresh now');
    // The trigger is described by the tooltip.
    expect(html).toMatch(/aria-describedby="[^"]+"/);
  });

  it('works under a TooltipRoot, and nested tooltips under one root do not throw', () => {
    const html = renderToStaticMarkup(
      <TooltipRoot>
        <Tooltip content="One" defaultOpen>
          <button type="button">1</button>
        </Tooltip>
        <Tooltip content="Two">
          <button type="button">2</button>
        </Tooltip>
      </TooltipRoot>,
    );
    expect(html).toContain('One');
    expect(html).not.toContain('Two');
  });

  it('uses the shared delays', () => {
    expect(TOOLTIP_DELAY_MS).toBe(500);
    expect(TOOLTIP_SKIP_DELAY_MS).toBe(300);
  });
});
