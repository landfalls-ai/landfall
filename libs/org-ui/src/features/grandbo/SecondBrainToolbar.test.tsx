// SecondBrainToolbar.test.tsx: the one toolbar row of the Company second brain
// (specs/20261018-ui-overhaul, T072, FR-030). String-rendered, so a row is drawn at
// the size class a test hands it; the measuring (`useElementWidth`) is a browser
// matter the Playwright audit covers.
import { renderToStaticMarkup } from 'react-dom/server';
import { COMPACT_BELOW, PHONE_BELOW, SecondBrainToolbar, ToolbarFilter, ToolbarSearch, toolbarSize, type SecondBrainToolbarProps } from './SecondBrainToolbar';

const VIEWS = [
  { id: 'map', label: 'Map', href: '/?view=map' },
  { id: 'list', label: 'List', href: '/?view=list' },
  { id: 'wiki', label: 'Wiki', href: '/?view=wiki' },
  { id: 'improvements', label: 'Improvements', href: '/?view=improvements' },
];
const ELSEWHERE = [
  { id: 'download', label: 'Download for Obsidian', onSelect: () => undefined },
  { id: 'connect', label: 'Connect', onSelect: () => undefined },
];

function row(over: Partial<SecondBrainToolbarProps> = {}): string {
  return renderToStaticMarkup(
    <SecondBrainToolbar
      views={VIEWS}
      view="list"
      onView={() => undefined}
      elsewhere={ELSEWHERE}
      controls={<ToolbarSearch value="" onChange={() => undefined} label="Search the second brain" placeholder="Search thoughts" />}
      {...over}
    />,
  );
}

describe('toolbarSize', () => {
  it('is wide until the row is measured, and by width after', () => {
    expect(toolbarSize(0)).toBe('wide');
    expect(toolbarSize(1100)).toBe('wide');
    expect(toolbarSize(COMPACT_BELOW)).toBe('wide');
    expect(toolbarSize(COMPACT_BELOW - 1)).toBe('compact');
    expect(toolbarSize(PHONE_BELOW)).toBe('compact');
    expect(toolbarSize(PHONE_BELOW - 1)).toBe('phone');
    expect(toolbarSize(358)).toBe('phone');
  });

  it('follows the window too: an icon search under 1024, the phone row under 720, whatever room the row has', () => {
    expect(toolbarSize(1100, 1024)).toBe('wide');
    expect(toolbarSize(1100, 1023)).toBe('compact');
    expect(toolbarSize(920, 1000)).toBe('compact');
    expect(toolbarSize(1100, 719)).toBe('phone');
    expect(toolbarSize(0, 390)).toBe('phone');
    expect(toolbarSize(0, 800)).toBe('compact');
  });
});

describe('<SecondBrainToolbar> wide', () => {
  const html = row({ primary: { label: 'Add context', onClick: () => undefined } });

  it('is one row: the views, the search, Use elsewhere and the primary action', () => {
    expect(html).toContain('sb-toolbar sb-toolbar--wide');
    expect(html).toContain('aria-label="How to show the second brain"');
    const order = ['aria-label="How to show the second brain"', 'class="sb-search"', 'aria-label="Use elsewhere"', '>Add context<'].map((needle) => html.indexOf(needle));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('shows the views as links, the current one marked, in the order given', () => {
    const labels = [...html.matchAll(/<a href="([^"]*)" class="ds-tab( ds-tab--active)?"/g)].map((m) => `${m[1]}${m[2] ? '*' : ''}`);
    expect(labels).toEqual(['/?view=map', '/?view=list*', '/?view=wiki', '/?view=improvements']);
  });

  it('has one field and no more than three buttons beside the views', () => {
    expect((html.match(/<input /g) ?? []).length).toBe(1);
    // Use elsewhere (the menu) and Add context; the search is a field, the views are links.
    expect((html.match(/<button /g) ?? []).length).toBe(2);
    expect((html.match(/ds-btn--primary/g) ?? []).length).toBe(1);
  });

  it('keeps the Use elsewhere menu closed and the primary only for who is given one', () => {
    expect(html).toContain('aria-haspopup="menu" aria-expanded="false" aria-label="Use elsewhere"');
    expect(html).not.toContain('role="menu"');
    expect(row()).not.toContain('Add context');
  });
});

describe('<SecondBrainToolbar> compact', () => {
  it('turns the search into an icon button that opens the field', () => {
    const html = row({ size: 'compact' });
    expect(html).toContain('sb-toolbar--compact');
    expect(html).not.toContain('<input');
    expect(html).toContain('aria-label="Search the second brain"');
    expect(html).toContain('sb-search-open');
  });

  it('keeps the field open when it holds text, so a search is never hidden', () => {
    const html = row({ size: 'compact', controls: <ToolbarSearch value="canary" onChange={() => undefined} label="Search the second brain" /> });
    expect(html).toContain('value="canary"');
    expect((html.match(/<input /g) ?? []).length).toBe(1);
    expect(html).not.toContain('sb-search-open');
  });
});

describe('<SecondBrainToolbar> phone', () => {
  const html = row({ size: 'phone', primary: { label: 'Add context', onClick: () => undefined } });

  it('gives the views a row of their own and puts the actions in one menu', () => {
    expect(html).toContain('sb-toolbar--phone');
    expect(html).toContain('aria-label="How to show the second brain"');
    expect(html).toContain('aria-label="More actions"');
    // Neither the Use elsewhere button nor the primary button is drawn: both are in the menu.
    expect(html).not.toContain('aria-label="Use elsewhere"');
    expect(html).not.toContain('ds-btn--primary');
    expect(html).not.toContain('>Add context<');
  });

  it('still has the search as an icon', () => {
    expect(html).toContain('sb-search-open');
    expect(html).not.toContain('<input');
  });
});

describe('<ToolbarFilter>', () => {
  it('is a Filter button, with how many filters are on, and its chips wait in a popover', () => {
    const off = renderToStaticMarkup(<ToolbarFilter>chips</ToolbarFilter>);
    expect(off).toMatch(/>Filter<\/button>/);
    expect(off).toContain('aria-haspopup="dialog"');
    expect(off).not.toContain('chips');
    const on = renderToStaticMarkup(<ToolbarFilter active={2}>chips</ToolbarFilter>);
    expect(on).toContain('<span class="sb-chip-count">2</span>');
  });

  it('can name its one obvious state', () => {
    expect(renderToStaticMarkup(<ToolbarFilter buttonLabel="Filter: Done">x</ToolbarFilter>)).toMatch(/>Filter: Done<\/button>/);
  });
});
