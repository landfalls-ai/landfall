// Button / LinkButton / IconButton — specs/20261018-ui-overhaul (T015, senior review 3).
// No jsdom in this repo: a ref reaching the DOM element cannot be observed, so the
// contract is pinned two ways. The components must be `forwardRef` exotic
// components (React then hands them the ref a Radix `asChild` Slot passes), and
// the markup must carry every prop through to the element.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button, LinkButton, IconButton } from './Button';

const FORWARD_REF = Symbol.for('react.forward_ref');
const isForwardRef = (c: unknown): boolean => (c as { $$typeof?: symbol }).$$typeof === FORWARD_REF;

describe('forwarded refs', () => {
  it('Button, LinkButton and IconButton are forwardRef components', () => {
    expect(isForwardRef(Button)).toBe(true);
    expect(isForwardRef(LinkButton)).toBe(true);
    expect(isForwardRef(IconButton)).toBe(true);
    expect(typeof (Button as unknown as { render: unknown }).render).toBe('function');
  });

  it('hands the ref to the DOM element (render function called with a ref object)', () => {
    // `forwardRef` stores the render function; calling it with a ref shows where the ref lands.
    const ref = React.createRef<HTMLButtonElement>();
    const el = (Button as unknown as { render: (p: object, r: unknown) => React.ReactElement }).render({ children: 'Go' }, ref);
    expect((el as unknown as { ref: unknown }).ref).toBe(ref);
    expect(el.type).toBe('button');

    const aRef = React.createRef<HTMLAnchorElement>();
    const a = (LinkButton as unknown as { render: (p: object, r: unknown) => React.ReactElement }).render({ href: '/x' }, aRef);
    expect((a as unknown as { ref: unknown }).ref).toBe(aRef);
    expect(a.type).toBe('a');
  });
});

describe('Button', () => {
  it('passes props through and keeps the variant classes', () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" small data-x="1" aria-label="Save" disabled>
        Save
      </Button>,
    );
    expect(html).toContain('class="ds-btn ds-btn--primary ds-btn--sm"');
    expect(html).toContain('type="button"');
    expect(html).toContain('data-x="1"');
    expect(html).toContain('aria-label="Save"');
    expect(html).toContain('disabled=""');
  });
});

describe('Button busy', () => {
  it('sets disabled and aria-busy, and keeps the variant class so it keeps its fill', () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" busy>
        Saving…
      </Button>,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('class="ds-btn ds-btn--primary"');
  });

  it('is neither disabled nor busy by default or when false', () => {
    const idle = renderToStaticMarkup(<Button>Save</Button>);
    const off = renderToStaticMarkup(<Button busy={false}>Save</Button>);
    for (const html of [idle, off]) {
      expect(html).not.toContain('disabled');
      expect(html).not.toContain('aria-busy');
    }
  });

  it('plain disabled is unavailable, not busy: no aria-busy', () => {
    const html = renderToStaticMarkup(<Button disabled>Save</Button>);
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('aria-busy');
  });

  it('busy and disabled together stay disabled and busy', () => {
    const html = renderToStaticMarkup(
      <Button busy disabled>
        Save
      </Button>,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
  });
});

describe('LinkButton', () => {
  it('renders an anchor with the href and the button classes', () => {
    const html = renderToStaticMarkup(
      <LinkButton href="/o/acme" variant="outline">
        Open
      </LinkButton>,
    );
    expect(html).toContain('<a ');
    expect(html).toContain('href="/o/acme"');
    expect(html).toContain('class="ds-btn ds-btn--outline"');
  });
});

describe('IconButton', () => {
  it('requires a label that becomes the accessible name', () => {
    const html = renderToStaticMarkup(<IconButton label="Refresh now">R</IconButton>);
    expect(html).toContain('aria-label="Refresh now"');
    expect(html).toContain('class="ds-iconbtn"');
    expect(html).toContain('type="button"');
  });

  it('keeps the danger modifier and passes handlers and attributes through', () => {
    const html = renderToStaticMarkup(
      <IconButton label="Remove" danger data-x="2" className="extra" onClick={() => undefined}>
        x
      </IconButton>,
    );
    expect(html).toContain('class="ds-iconbtn ds-iconbtn--danger extra"');
    expect(html).toContain('data-x="2"');
  });
});
