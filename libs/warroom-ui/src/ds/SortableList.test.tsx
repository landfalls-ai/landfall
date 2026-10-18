// SortableList, specs/20261018-ui-overhaul (T070, research R13). No DOM: the
// reorder and the spoken lines are pure and tested as plain functions; the
// string render shows the rows, their numbers and one named grip per row.
import { renderToStaticMarkup } from 'react-dom/server';
import { SortableList, reorderIds, sortableAnnouncement, type SortableListItem } from './SortableList';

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
