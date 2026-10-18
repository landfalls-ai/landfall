// Drawer — specs/20261018-ui-overhaul (T020, senior review 1).
// Rendered in place, so an `open` drawer is visible to a string render.
import { renderToStaticMarkup } from 'react-dom/server';
import { Drawer, focusTitleInstead } from './Drawer';
import { Button } from './Button';

const noop = (): void => undefined;

describe('Drawer', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <Drawer open={false} onOpenChange={noop} title="New maintenance window">
        body
      </Drawer>,
    );
    expect(html).toBe('');
  });

  it('renders a labelled dialog with its title, body and footer when open', () => {
    const html = renderToStaticMarkup(
      <Drawer
        open
        onOpenChange={noop}
        title="New maintenance window"
        footer={
          <>
            <Button>Cancel</Button>
            <Button variant="primary">Create</Button>
          </>
        }
      >
        <form>the form</form>
      </Drawer>,
    );
    expect(html).toContain('role="dialog"');
    // The title is the element Radix points aria-labelledby at (set from a layout effect, browser only).
    expect(html).toMatch(/<h2 id="[^"]+" class="ds-drawer-title" tabindex="-1">New maintenance window<\/h2>/);
    expect(html).toContain('<form>the form</form>');
    expect(html).toContain('class="ds-drawer-footer"');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('>Create</button>');
    expect(html).toContain('class="ds-drawer-overlay"');
  });

  it('defaults to the md size and takes sm and lg', () => {
    const md = renderToStaticMarkup(<Drawer open onOpenChange={noop} title="T">x</Drawer>);
    const sm = renderToStaticMarkup(<Drawer open onOpenChange={noop} title="T" size="sm">x</Drawer>);
    const lg = renderToStaticMarkup(<Drawer open onOpenChange={noop} title="T" size="lg">x</Drawer>);
    expect(md).toContain('ds-drawer ds-drawer--md');
    expect(sm).toContain('ds-drawer ds-drawer--sm');
    expect(lg).toContain('ds-drawer ds-drawer--lg');
  });

  it('omits the footer when there is none and has a labelled close button', () => {
    const html = renderToStaticMarkup(<Drawer open onOpenChange={noop} title="T">x</Drawer>);
    expect(html).not.toContain('ds-drawer-footer');
    expect(html).toContain('aria-label="Close"');
  });

  it('describes the dialog only when given a description', () => {
    const without = renderToStaticMarkup(<Drawer open onOpenChange={noop} title="T">x</Drawer>);
    const withDesc = renderToStaticMarkup(
      <Drawer open onOpenChange={noop} title="T" description="Silence alerts during planned work.">
        x
      </Drawer>,
    );
    expect(without).not.toContain('ds-drawer-desc');
    expect(without).not.toContain('aria-describedby');
    expect(withDesc).toMatch(/<p id="[^"]+" class="ds-drawer-desc">Silence alerts during planned work\.<\/p>/);
  });
});

describe('Drawer focus on open', () => {
  it('puts the title before the close button and makes it focusable but not a tab stop', () => {
    const html = renderToStaticMarkup(<Drawer open onOpenChange={noop} title="More">x</Drawer>);
    expect(html.indexOf('ds-drawer-title')).toBeGreaterThan(-1);
    expect(html.indexOf('ds-drawer-title')).toBeLessThan(html.indexOf('ds-drawer-close'));
    expect(html).toMatch(/class="ds-drawer-title" tabindex="-1"/);
  });

  it('focusTitleInstead stops Radix focusing the close button and focuses the title', () => {
    const event = { preventDefault: jest.fn() } as unknown as Event;
    const title = { focus: jest.fn() };
    focusTitleInstead(event, title);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(title.focus).toHaveBeenCalledTimes(1);
  });

  it('focusTitleInstead still prevents the default when the title is not mounted', () => {
    const event = { preventDefault: jest.fn() } as unknown as Event;
    expect(() => focusTitleInstead(event, null)).not.toThrow();
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });
});
