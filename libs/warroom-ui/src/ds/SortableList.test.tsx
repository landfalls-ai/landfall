// SortableList, specs/20261018-ui-overhaul (T070, research R13). No DOM: the
// reorder and the spoken lines are pure and tested as plain functions; the
// string render shows the rows, their numbers and one named grip per row.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SORTABLE_HINT,
  SORTABLE_TRANSITION,
  SortableList,
  prefersReducedMotion,
  reorderIds,
  sortableAnnouncement,
  sortableTransition,
  type SortableListItem,
} from './SortableList';

const ITEMS: SortableListItem[] = [
  { id: 'slack', label: 'Slack message' },
  { id: 'email', label: 'Email' },
  { id: 'phone', label: 'Phone' },
];

describe('reorderIds', () => {
  it('moves the dragged row to where the other one is', () => {
    expect(reorderIds(['slack', 'email', 'phone'], 'phone', 'slack')).toEqual(['phone', 'slack', 'email']);
    expect(reorderIds(['slack', 'email', 'phone'], 'slack', 'phone')).toEqual(['email', 'phone', 'slack']);
    expect(reorderIds(['slack', 'email', 'phone'], 'email', 'phone')).toEqual(['slack', 'phone', 'email']);
  });

  it('changes nothing for the same row or an unknown id, and never mutates its input', () => {
    const ids = ['a', 'b', 'c'];
    expect(reorderIds(ids, 'b', 'b')).toEqual(['a', 'b', 'c']);
    expect(reorderIds(ids, 'x', 'a')).toEqual(['a', 'b', 'c']);
    expect(reorderIds(ids, 'a', 'x')).toEqual(['a', 'b', 'c']);
    expect(reorderIds(ids, 'a', 'c')).toEqual(['b', 'c', 'a']);
    expect(ids).toEqual(['a', 'b', 'c']);
  });
});

describe('sortableAnnouncement', () => {
  it('names rows by label and says where they are', () => {
    expect(sortableAnnouncement('start', ITEMS, 'email')).toBe('Picked up Email. Position 2 of 3.');
    expect(sortableAnnouncement('over', ITEMS, 'email', 'phone')).toBe('Email is now over position 3 of 3.');
    expect(sortableAnnouncement('over', ITEMS, 'email')).toBe('Email is not over a position.');
    expect(sortableAnnouncement('end', ITEMS, 'email', 'slack')).toBe('Email dropped at position 1 of 3.');
    expect(sortableAnnouncement('end', ITEMS, 'email')).toBe('Email dropped where it was.');
    expect(sortableAnnouncement('cancel', ITEMS, 'phone')).toBe('Move cancelled. Phone is back at position 3.');
  });

  it('never shows an internal id', () => {
    expect(sortableAnnouncement('start', ITEMS, 'slack')).not.toContain('slack ');
    expect(sortableAnnouncement('start', ITEMS, 'unknown')).toContain('item');
  });
});

describe('reduced motion', () => {
  const win = (globalThis as unknown as { window: { matchMedia?: unknown } }).window;
  const original = win.matchMedia;
  afterEach(() => {
    win.matchMedia = original;
  });

  it('gives dnd-kit its 200 ms slide, or no transition at all when motion is reduced', () => {
    expect(sortableTransition(false)).toBe(SORTABLE_TRANSITION);
    expect(SORTABLE_TRANSITION).toEqual({ duration: 200, easing: 'ease' });
    expect(sortableTransition(true)).toBeNull();
  });

  it('reads "no preference" when matchMedia is missing, as it is under string rendering', () => {
    win.matchMedia = undefined;
    expect(prefersReducedMotion()).toBe(false);
  });

  it('asks the reduced-motion media query and reports its answer', () => {
    const asked: string[] = [];
    for (const matches of [true, false]) {
      win.matchMedia = (q: string) => {
        asked.push(q);
        return { matches };
      };
      expect(prefersReducedMotion()).toBe(matches);
    }
    expect(asked).toEqual(['(prefers-reduced-motion: reduce)', '(prefers-reduced-motion: reduce)']);
  });

  it('renders the same rows with or without matchMedia (string rendering takes the server snapshot)', () => {
    win.matchMedia = undefined;
    const still = renderToStaticMarkup(<SortableList items={ITEMS} onReorder={() => undefined} label="x" />);
    win.matchMedia = () => ({ matches: true });
    const reduced = renderToStaticMarkup(<SortableList items={ITEMS} onReorder={() => undefined} label="x" />);
    for (const out of [still, reduced]) {
      expect(out.match(/<li /g)).toHaveLength(3);
      expect(out).not.toContain('transition');
    }
  });

  it('also switches the row transition off in its stylesheet', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    const css = fs.readFileSync(path.join(__dirname, 'sortable.css'), 'utf8');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{\s*\.ds-sortable-row\s*\{\s*transition:\s*none\s*!important/);
  });
});

describe('<SortableList>', () => {
  const html = renderToStaticMarkup(<SortableList items={ITEMS} onReorder={() => undefined} label="Contact order" />);

  it('is an ordered list with an accessible name, one numbered row per item', () => {
    expect(html).toContain('<ol class="ds-sortable" aria-label="Contact order">');
    expect(html.match(/<li /g)).toHaveLength(3);
    expect(html).toContain('1.');
    expect(html).toContain('3.');
    expect(html.indexOf('Slack message')).toBeLessThan(html.indexOf('Email'));
    expect(html.indexOf('Email')).toBeLessThan(html.indexOf('Phone'));
  });

  it('gives every row a visible grip named "Move <label>", reachable by keyboard', () => {
    for (const label of ['Slack message', 'Email', 'Phone']) expect(html).toContain(`aria-label="Move ${label}"`);
    expect(html.match(/class="ds-sortable-grip"/g)).toHaveLength(3);
    expect(html).toContain('<svg');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-roledescription="sortable"');
  });

  it('says how to re-order with the keyboard in one visible line, not in a tooltip', () => {
    expect(SORTABLE_HINT).toBe('Drag a row, or focus its grip, press Space, then use the arrow keys.');
    expect(html).toContain(`<p class="ds-sortable-hint">${SORTABLE_HINT}</p>`);
    // The line sits under the list, and nothing is left in a title attribute.
    expect(html.indexOf('</ol>')).toBeLessThan(html.indexOf('ds-sortable-hint'));
    expect(html).not.toContain('title=');
    expect(SORTABLE_HINT.split(' ').length).toBeLessThanOrEqual(20);
  });

  it('shows no line for a list of one row, which has nothing to re-order', () => {
    const one = renderToStaticMarkup(<SortableList items={[ITEMS[0]]} onReorder={() => undefined} label="x" />);
    expect(one).not.toContain('ds-sortable-hint');
    expect(renderToStaticMarkup(<SortableList items={[]} onReorder={() => undefined} label="x" />)).not.toContain('ds-sortable-hint');
  });

  it('keeps dnd-kit\'s screen reader instructions on every grip (the live region itself mounts in a browser)', () => {
    expect(html.match(/aria-describedby="DndDescribedBy-\d+"/g)).toHaveLength(3);
  });

  it('has no Up or Down buttons', () => {
    expect(html).not.toContain('>Up<');
    expect(html).not.toContain('>Down<');
    expect(html).not.toContain('Move up');
    expect(html).not.toContain('Move down');
  });

  it('disables the grips when the list is disabled', () => {
    const off = renderToStaticMarkup(<SortableList items={ITEMS} onReorder={() => undefined} label="Contact order" disabled />);
    expect(off.match(/<button[^>]*disabled/g)).toHaveLength(3);
  });

  it('shows trailing content after a label', () => {
    const out = renderToStaticMarkup(
      <SortableList items={[{ id: 'a', label: 'A', trailing: <span>extra</span> }]} onReorder={() => undefined} label="x" />,
    );
    expect(out).toContain('<span>extra</span>');
  });
});
