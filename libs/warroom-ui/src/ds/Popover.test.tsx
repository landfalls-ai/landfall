// Popover — specs/20261018-ui-overhaul (T018, senior review 1 and 14).
// Content renders in place, so a `defaultOpen` string render shows it. The
// content carries `data-explains` (the Edge no-prose rule) and an accessible name.
import { renderToStaticMarkup } from 'react-dom/server';
import { Popover } from './Popover';
import { Button } from './Button';

describe('Popover', () => {
  it('renders only the trigger while closed, with the popup ARIA attributes', () => {
    const html = renderToStaticMarkup(
      <Popover trigger={<button type="button">State</button>} label="Incident state">
        Body
      </Popover>,
    );
    expect(html).toContain('>State</button>');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Incident state');
    expect(html).not.toContain('ds-popover');
  });

  it('renders the content in place when defaultOpen', () => {
    const html = renderToStaticMarkup(
      <Popover trigger={<button type="button">State</button>} label="Incident state" defaultOpen>
        <p>Investigating</p>
      </Popover>,
    );
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Incident state"');
    expect(html).toContain('class="ds-popover"');
    expect(html).toMatch(/\sdata-explains(=|\s|>)/);
    expect(html).toContain('<p>Investigating</p>');
  });

  it('is controlled by `open`', () => {
    const open = renderToStaticMarkup(
      <Popover trigger={<button type="button">T</button>} label="L" open onOpenChange={() => undefined}>
        in
      </Popover>,
    );
    const closed = renderToStaticMarkup(
      <Popover trigger={<button type="button">T</button>} label="L" open={false} onOpenChange={() => undefined}>
        in
      </Popover>,
    );
    expect(open).toContain('ds-popover');
    expect(closed).not.toContain('ds-popover');
  });

  it('accepts a ds Button as the trigger (it forwards its ref)', () => {
    const html = renderToStaticMarkup(
      <Popover trigger={<Button>Filters</Button>} label="Filters">
        x
      </Popover>,
    );
    expect(html).toContain('class="ds-btn ds-btn--outline"');
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it('adds a caller class next to ds-popover', () => {
    const html = renderToStaticMarkup(
      <Popover trigger={<button type="button">T</button>} label="L" defaultOpen className="wide">
        x
      </Popover>,
    );
    expect(html).toContain('class="ds-popover wide"');
  });
});
