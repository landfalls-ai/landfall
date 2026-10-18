// Tabs, specs/20261018-ui-overhaul (T022). No jsdom in this repo: the key
// contract is pinned through the pure helpers, the structure through string
// rendering.
import { renderToStaticMarkup } from 'react-dom/server';
import { configureWarRoomUi, warRoomHost } from '../host';
import {
  Tabs,
  fitCount,
  isPlainLeftClick,
  linkTabClick,
  nextTabIndex,
  splitTabs,
  tabId,
  tabPanelId,
} from './Tabs';

const noop = (): void => undefined;
const items = [
  { id: 'general', label: 'General' },
  { id: 'members', label: 'Members', badge: 4 },
  { id: 'audit', label: 'Audit log' },
];

describe('nextTabIndex', () => {
  it('ArrowRight and ArrowLeft move one tab and wrap', () => {
    expect(nextTabIndex(0, 'ArrowRight', 3)).toBe(1);
    expect(nextTabIndex(2, 'ArrowRight', 3)).toBe(0);
    expect(nextTabIndex(1, 'ArrowLeft', 3)).toBe(0);
    expect(nextTabIndex(0, 'ArrowLeft', 3)).toBe(2);
  });

  it('Home and End jump to the ends', () => {
    expect(nextTabIndex(1, 'Home', 3)).toBe(0);
    expect(nextTabIndex(1, 'End', 3)).toBe(2);
  });

  it('ignores other keys and an empty row', () => {
    expect(nextTabIndex(1, 'ArrowDown', 3)).toBeNull();
    expect(nextTabIndex(1, 'a', 3)).toBeNull();
    expect(nextTabIndex(0, 'ArrowRight', 0)).toBeNull();
  });

  it('a single tab stays put', () => {
    expect(nextTabIndex(0, 'ArrowRight', 1)).toBe(0);
    expect(nextTabIndex(0, 'ArrowLeft', 1)).toBe(0);
  });
});

describe('isPlainLeftClick', () => {
  const base = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  it('is true for a plain left click only', () => {
    expect(isPlainLeftClick(base)).toBe(true);
    expect(isPlainLeftClick({ ...base, button: 1 })).toBe(false);
    expect(isPlainLeftClick({ ...base, metaKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, ctrlKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, shiftKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, altKey: true })).toBe(false);
  });
});

describe('overflow helpers', () => {
  it('fitCount shows every tab when they all fit', () => {
    expect(fitCount([100, 100, 100], 300, 84)).toBe(3);
  });

  it('fitCount leaves room for the More button when they do not', () => {
    expect(fitCount([100, 100, 100], 290, 84)).toBe(2);
    expect(fitCount([100, 100, 100], 200, 84)).toBe(1);
  });

  it('fitCount keeps at least one tab', () => {
    expect(fitCount([300, 300], 100, 84)).toBe(1);
  });

  it('splitTabs keeps the first n and moves the rest to the menu', () => {
    expect(splitTabs(['a', 'b', 'c', 'd'], 'a', 2)).toEqual({
      visible: ['a', 'b'],
      overflow: ['c', 'd'],
    });
    expect(splitTabs(['a', 'b'], 'a', 5)).toEqual({ visible: ['a', 'b'], overflow: [] });
  });

  it('splitTabs never hides the active tab', () => {
    expect(splitTabs(['a', 'b', 'c', 'd'], 'd', 2)).toEqual({
      visible: ['a', 'd'],
      overflow: ['b', 'c'],
    });
  });
});

describe('Tabs in tab mode', () => {
  it('renders a labelled tablist of role=tab buttons', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="members" onChange={noop} aria-label="Settings sections" />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Settings sections"');
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(html).not.toContain('<nav');
  });

  it('marks the active tab selected and gives only it a tab stop', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="members" onChange={noop} aria-label="Sections" />,
    );
    expect((html.match(/aria-selected="true"/g) ?? []).length).toBe(1);
    expect((html.match(/aria-selected="false"/g) ?? []).length).toBe(2);
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1);
    expect((html.match(/tabindex="-1"/g) ?? []).length).toBe(2);
    expect(html).toMatch(
      /aria-selected="true"[^>]*tabindex="0"|tabindex="0"[^>]*aria-selected="true"/,
    );
  });

  it('falls back to the first tab as the tab stop when the value matches nothing', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="nope" onChange={noop} aria-label="Sections" />,
    );
    expect(html).not.toContain('aria-selected="true"');
    expect(html).toMatch(/<button[^>]*tabindex="0"[^>]*data-tab-index="0"/);
  });

  it('shows a badge as a count pill after the label', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="general" onChange={noop} aria-label="Sections" />,
    );
    expect(html).toContain('<span class="ds-tab-badge">4</span>');
    expect((html.match(/ds-tab-badge/g) ?? []).length).toBe(1);
  });

  it('wires tab and panel ids when given a prefix', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="general" onChange={noop} aria-label="Sections" idPrefix="set" />,
    );
    expect(html).toContain(`id="${tabId('set', 'general')}"`);
    expect(html).toContain(`aria-controls="${tabPanelId('set', 'general')}"`);
    expect(tabId('set', 'general')).toBe('set-tab-general');
    expect(tabPanelId('set', 'general')).toBe('set-panel-general');
  });

  it('line is the default variant and scroll the default overflow', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="general" onChange={noop} aria-label="Sections" />,
    );
    expect(html).toContain('ds-tabs--line');
    expect(html).toContain('ds-tabs--scroll');
  });

  it('renders the segmented variant', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="general" onChange={noop} variant="segmented" aria-label="View" />,
    );
    expect(html).toContain('ds-tabs--segmented');
    expect(html).not.toContain('ds-tabs--line');
    expect(html).toContain('role="tablist"');
  });

  it('more mode shows every tab and no More button without a measured width', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="general" onChange={noop} overflow="more" aria-label="Sections" />,
    );
    expect(html).toContain('ds-tabs--more');
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(html).not.toContain('aria-haspopup');
    expect(html).not.toContain('ds-tabs-probe');
  });
});

describe('Tabs in link mode', () => {
  const links = [
    { id: 'general', label: 'General', href: '/settings/general' },
    { id: 'members', label: 'Members', href: '/settings/members', badge: 4 },
  ];

  it('renders a labelled nav of links', () => {
    const html = renderToStaticMarkup(
      <Tabs items={links} value="members" aria-label="Settings sections" />,
    );
    expect(html).toContain('<nav');
    expect(html).toContain('aria-label="Settings sections"');
    expect(html).toContain('href="/settings/general"');
    expect(html).toContain('href="/settings/members"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('role="tab"');
  });

  it('marks only the active link as the current page', () => {
    const html = renderToStaticMarkup(<Tabs items={links} value="members" aria-label="Sections" />);
    expect((html.match(/aria-current="page"/g) ?? []).length).toBe(1);
    expect(html).toMatch(
      /<a[^>]*href="\/settings\/members"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/settings\/members"/,
    );
  });

  it('a mix of links and plain items is a tablist, not a nav', () => {
    const html = renderToStaticMarkup(
      <Tabs
        items={[links[0], { id: 'x', label: 'X' }]}
        value="general"
        onChange={noop}
        aria-label="Sections"
      />,
    );
    expect(html).toContain('role="tablist"');
  });
});

describe('linkTabClick', () => {
  const click = (
    over: Partial<{
      button: number;
      metaKey: boolean;
      ctrlKey: boolean;
      shiftKey: boolean;
      altKey: boolean;
    }> = {},
  ) =>
    ({
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: jest.fn(),
      ...over,
    }) as unknown as Parameters<typeof linkTabClick>[0];
  const item = { id: 'members', href: '/settings/members' };

  it('with onChange: tells the caller and keeps a plain left click from loading the page', () => {
    const onChange = jest.fn();
    const hostClick = jest.fn();
    const e = click();
    linkTabClick(e, item, onChange, hostClick);
    expect(onChange).toHaveBeenCalledWith('members');
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(hostClick).not.toHaveBeenCalled();
  });

  it('with onChange: leaves a modified or middle click to the browser and does not tell the caller', () => {
    for (const over of [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      const onChange = jest.fn();
      const hostClick = jest.fn();
      const e = click(over);
      linkTabClick(e, item, onChange, hostClick);
      expect(onChange).not.toHaveBeenCalled();
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(hostClick).not.toHaveBeenCalled();
    }
  });

  it('without onChange: hands the click and the address to the host, so it is not a page load', () => {
    const hostClick = jest.fn();
    const e = click();
    linkTabClick(e, item, undefined, hostClick);
    expect(hostClick).toHaveBeenCalledTimes(1);
    expect(hostClick).toHaveBeenCalledWith(e, '/settings/members');
  });

  it('defaults to the configured host handler (handleLinkClick)', () => {
    const base = warRoomHost();
    const hostClick = jest.fn();
    configureWarRoomUi({ ...base, handleLinkClick: hostClick });
    try {
      const e = click();
      linkTabClick(e, item, undefined);
      expect(hostClick).toHaveBeenCalledWith(e, '/settings/members');
    } finally {
      configureWarRoomUi(base);
    }
  });
});

describe('Tabs structure', () => {
  it('the tablist element holds the tabs and the list around it is not the tablist', () => {
    const html = renderToStaticMarkup(
      <Tabs items={items} value="general" onChange={noop} aria-label="Sections" />,
    );
    expect(html).toMatch(/<div class="ds-tabs-list"><div class="ds-tablist" role="tablist"/);
    expect((html.match(/role="tablist"/g) ?? []).length).toBe(1);
  });

  describe('more mode measuring', () => {
    const g = globalThis as { ResizeObserver?: unknown };
    const before = g.ResizeObserver;
    afterEach(() => {
      g.ResizeObserver = before;
    });

    it('hides the row until measured when the browser can measure', () => {
      g.ResizeObserver = class {
        observe(): void {}
        disconnect(): void {}
      };
      const more = renderToStaticMarkup(
        <Tabs
          items={items}
          value="general"
          onChange={noop}
          overflow="more"
          aria-label="Sections"
        />,
      );
      const scroll = renderToStaticMarkup(
        <Tabs items={items} value="general" onChange={noop} aria-label="Sections" />,
      );
      expect(more).toContain('data-measuring="true"');
      expect(scroll).not.toContain('data-measuring');
    });

    it('hides nothing where nothing can be measured (string rendering)', () => {
      g.ResizeObserver = undefined;
      const html = renderToStaticMarkup(
        <Tabs
          items={items}
          value="general"
          onChange={noop}
          overflow="more"
          aria-label="Sections"
        />,
      );
      expect(html).not.toContain('data-measuring');
    });
  });
});
