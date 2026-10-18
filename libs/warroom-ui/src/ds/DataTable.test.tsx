// DataTable, specs/20261018-ui-overhaul (T025).
import { renderToStaticMarkup } from 'react-dom/server';
import { DataTable, textOf, type DataTableColumn } from './DataTable';
import { EmptyState } from './EmptyState';

interface Row {
  id: string;
  name: string;
  owner: string;
  count: number;
  note: string;
}

const rows: Row[] = [
  { id: 'a', name: 'Checkout latency', owner: 'Dana', count: 12, note: 'Paged at 09:14' },
  { id: 'b', name: 'Orders replica lag', owner: 'Lee', count: 3, note: 'Resolved' },
];

const columns: Array<DataTableColumn<Row>> = [
  { id: 'name', header: 'Incident', cell: (r) => r.name },
  { id: 'owner', header: 'Owner', cell: (r) => r.owner, priority: 2 },
  { id: 'count', header: 'Events', cell: (r) => r.count, priority: 1, align: 'end', width: '96px' },
  { id: 'note', header: 'Note', cell: (r) => r.note, priority: 3 },
];

const render = (props: Partial<React.ComponentProps<typeof DataTable<Row>>> = {}): string =>
  renderToStaticMarkup(
    <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} label="Incidents" {...props} />,
  );

describe('DataTable', () => {
  it('renders a real table inside its own scroll container, with a name', () => {
    const html = render();
    expect(html).toContain('<table');
    expect(html).toContain('aria-label="Incidents"');
    expect(html).toContain('ds-table-scroll');
    expect(html).toContain('ds-table-wrap');
    expect(html).toContain('<thead>');
    expect(html).toContain('<tbody>');
  });

  it('renders every header and every cell', () => {
    const html = render();
    for (const h of ['Incident', 'Owner', 'Events', 'Note']) expect(html).toContain(`>${h}</th>`);
    for (const c of [
      'Checkout latency',
      'Orders replica lag',
      'Dana',
      'Lee',
      '12',
      'Paged at 09:14',
      'Resolved',
    ])
      expect(html).toContain(c);
    expect((html.match(/<tr/g) ?? []).length).toBe(3);
  });

  it('makes the first column the row header', () => {
    const html = render();
    expect(html).toMatch(/<th scope="row"[^>]*>Checkout latency<\/th>/);
    expect((html.match(/scope="row"/g) ?? []).length).toBe(2);
    expect((html.match(/scope="col"/g) ?? []).length).toBe(4);
  });

  it('tags headers and cells with their priority class', () => {
    const html = render();
    expect(html).toContain('ds-col-p1');
    expect(html).toContain('ds-col-p2');
    expect(html).toContain('ds-col-p3');
    expect((html.match(/ds-col-p3/g) ?? []).length).toBe(3); // one header, two cells
  });

  it('end-aligns a column and applies its width', () => {
    const html = render();
    expect(html).toContain('ds-col-end');
    expect(html).toContain('style="width:96px"');
  });

  it('gives cells a data-label from a string header, for the stacked layout', () => {
    const html = render();
    expect(html).toContain('data-label="Owner"');
    expect(html).toContain('data-label="Events"');
    expect(html).not.toContain('data-label="Incident"'); // the name is the title of the stack
  });

  it('shows the empty node when there are no rows', () => {
    const html = render({
      rows: [],
      empty: <EmptyState title="No incidents" hint="They show up here." />,
    });
    expect(html).toContain('No incidents');
    expect(html).toContain('They show up here.');
    expect(html).not.toContain('<table');
  });

  it('has a default empty state', () => {
    const html = render({ rows: [] });
    expect(html).toContain('ds-empty');
    expect(html).not.toContain('<table');
  });

  it('adds no actions column or menu without rowActions', () => {
    const html = render();
    expect(html).not.toContain('ds-col-actions');
    expect(html).not.toContain('aria-haspopup');
  });

  it('puts a row menu in the last column with an accessible name per row', () => {
    const html = render({
      rowActions: (r) => [
        { id: 'open', label: 'Open', onSelect: () => undefined },
        { id: 'x', label: r.name, onSelect: () => undefined },
      ],
    });
    expect((html.match(/aria-haspopup="menu"/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-label="Actions for Checkout latency"');
    expect(html).toContain('aria-label="Actions for Orders replica lag"');
    expect(html).toContain('ds-col-actions');
    // header cell for the column has an accessible name too
    expect(html).toMatch(
      /<th scope="col" class="ds-col-actions"><span class="ds-table-sr">Actions<\/span><\/th>/,
    );
    // the actions cell is the last one in its row
    expect(html).toMatch(/<td class="ds-col-actions">.*<\/td><\/tr>/);
  });

  it('renders no menu for a row with no actions', () => {
    const html = render({
      rowActions: (r) =>
        r.id === 'a' ? [{ id: 'open', label: 'Open', onSelect: () => undefined }] : [],
    });
    expect((html.match(/aria-haspopup="menu"/g) ?? []).length).toBe(1);
  });

  it('a clickable table renders the name as a button and marks the rows', () => {
    const html = render({ onRowClick: () => undefined });
    expect(html).toContain('ds-table-row--clickable');
    expect(html).toMatch(
      /<th scope="row"[^>]*><button type="button" class="ds-table-rowbtn">Checkout latency<\/button><\/th>/,
    );
  });

  it('a table without onRowClick has no row buttons', () => {
    const html = render();
    expect(html).not.toContain('ds-table-rowbtn');
    expect(html).not.toContain('ds-table-row--clickable');
  });
});

describe('textOf', () => {
  it('reads text out of strings, numbers and nested elements', () => {
    expect(textOf('a')).toBe('a');
    expect(textOf(3)).toBe('3');
    expect(
      textOf(
        <b>
          Hello <i>there</i>
        </b>,
      ),
    ).toBe('Hello there');
    expect(textOf(['a', <span key="x">b</span>, null, false])).toBe('ab');
    expect(textOf(null)).toBe('');
  });
});
