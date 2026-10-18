// PageHeader v2 (specs/20261018-ui-overhaul, T028). No jsdom: string rendering
// pins the structure, and the phone arrangement is tested through the pure
// `pageHeaderMenuItems` helper because string rendering never reports a phone.
import { renderToStaticMarkup } from 'react-dom/server';
import { PageHeader, pageHeaderMenuItems, type ActionSpec } from './PageHeader';

const noop = (): void => undefined;
const count = (html: string, needle: string): number => html.split(needle).length - 1;

describe('PageHeader v2', () => {
  it('renders exactly one h1 holding the title', () => {
    const html = renderToStaticMarkup(<PageHeader title="Incidents" />);
    expect(count(html, '<h1')).toBe(1);
    expect(html).toContain('<h1 class="ds-page-title">Incidents</h1>');
    expect(html).not.toContain('<h2');
  });

  it('renders info right after the title, before the meta line and the actions', () => {
    const html = renderToStaticMarkup(
      <PageHeader
        title="On-call"
        info={<span data-testid="tip">tip</span>}
        meta="Acme"
        metaTestId="meta"
        primary={{ label: 'Add schedule', onClick: noop }}
      />,
    );
    const title = html.indexOf('</h1>');
    const info = html.indexOf('data-testid="tip"');
    const meta = html.indexOf('data-testid="meta"');
    const actions = html.indexOf('ds-page-actions');
    expect(title).toBeGreaterThan(-1);
    expect(info).toBeGreaterThan(title);
    expect(meta).toBeGreaterThan(info);
    expect(actions).toBeGreaterThan(meta);
    // outside the h1, so the title's ellipsis cannot clip it
    expect(html.slice(0, title)).not.toContain('data-testid="tip"');
  });

  it('renders the primary as the one filled button, and a link when it has an href', () => {
    const button = renderToStaticMarkup(
      <PageHeader title="T" primary={{ label: 'Declare incident', onClick: noop, testId: 'declare' }} />,
    );
    expect(button).toContain('ds-btn--primary');
    expect(button).toContain('data-testid="declare"');
    expect(button).toContain('>Declare incident<');
    expect(count(button, 'ds-btn--primary')).toBe(1);

    const link = renderToStaticMarkup(<PageHeader title="T" primary={{ label: 'Open docs', href: '/docs' }} />);
    expect(link).toContain('<a ');
    expect(link).toContain('href="/docs"');
    expect(link).toContain('ds-btn--primary');
  });

  it('disables a disabled primary instead of linking it', () => {
    const html = renderToStaticMarkup(
      <PageHeader title="T" primary={{ label: 'Save', href: '/x', disabled: true }} />,
    );
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('<a ');
  });

  it('renders up to two outline secondaries and skips empty slots', () => {
    const two = renderToStaticMarkup(
      <PageHeader title="T" secondary={[{ label: 'Export', onClick: noop }, { label: 'Share', onClick: noop }]} />,
    );
    expect(count(two, 'ds-btn--outline')).toBe(2);
    expect(two).toContain('>Export<');
    expect(two).toContain('>Share<');

    const sparse = renderToStaticMarkup(<PageHeader title="T" secondary={[undefined, { label: 'Share', onClick: noop }]} />);
    expect(count(sparse, 'ds-btn--outline')).toBe(1);
  });

  it('puts overflow entries behind a "More actions" menu button, closed by default', () => {
    const html = renderToStaticMarkup(
      <PageHeader title="T" overflow={[{ id: 'archive', label: 'Archive', onSelect: noop }]} />,
    );
    expect(html).toContain('aria-label="More actions"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).not.toContain('role="menu"');
  });

  it('renders no menu when there is nothing to put in it', () => {
    const html = renderToStaticMarkup(<PageHeader title="T" primary={{ label: 'Go', onClick: noop }} overflow={[]} />);
    expect(html).not.toContain('More actions');
    expect(html).not.toContain('aria-haspopup');
  });

  it('renders nothing for the actions group when there are no actions', () => {
    const html = renderToStaticMarkup(<PageHeader title="T" />);
    expect(html).not.toContain('ds-page-actions');
  });

  it('keeps the legacy actions prop working, ahead of the new actions', () => {
    const html = renderToStaticMarkup(
      <PageHeader
        title="Dashboard"
        actions={<button type="button">Legacy</button>}
        primary={{ label: 'New', onClick: noop }}
      />,
    );
    expect(html).toContain('>Legacy<');
    expect(html.indexOf('>Legacy<')).toBeLessThan(html.indexOf('>New<'));
  });

  it('keeps the meta line and its test id', () => {
    const html = renderToStaticMarkup(<PageHeader title="Your settings" meta="Ada · Acme" metaTestId="role" />);
    expect(html).toContain('class="ds-page-meta"');
    expect(html).toContain('data-testid="role"');
  });
});

describe('pageHeaderMenuItems', () => {
  const secondary: ActionSpec[] = [
    { label: 'Export', onClick: noop },
    { label: 'Share', onClick: noop },
  ];
  const overflow = [
    { id: 'archive', label: 'Archive', onSelect: noop },
    { id: 'delete', label: 'Delete', onSelect: noop },
  ];

  it('is just the overflow entries on a wide screen', () => {
    expect(pageHeaderMenuItems(secondary, overflow, false).map((i) => i.id)).toEqual(['archive', 'delete']);
  });

  it('moves the secondaries in ahead of the overflow entries on a phone, with a rule between', () => {
    const items = pageHeaderMenuItems(secondary, overflow, true);
    expect(items.map((i) => i.id)).toEqual(['secondary-0', 'secondary-1', 'archive', 'delete']);
    expect(items.map((i) => i.label)).toEqual(['Export', 'Share', 'Archive', 'Delete']);
    expect(items[2].separatorBefore).toBe(true);
    expect(items[3].separatorBefore).toBeUndefined();
    expect(overflow[0]).not.toHaveProperty('separatorBefore');
  });

  it('keeps slot numbering when the first slot is empty, and runs the action on select', () => {
    const onClick = jest.fn();
    const items = pageHeaderMenuItems([undefined, { label: 'Share', onClick }], [], true);
    expect(items.map((i) => i.id)).toEqual(['secondary-1']);
    items[0].onSelect();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is empty on a phone with nothing to show', () => {
    expect(pageHeaderMenuItems([], [], true)).toEqual([]);
  });
});
