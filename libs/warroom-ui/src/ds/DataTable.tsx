// DataTable, specs/20261018-ui-overhaul (T025, contracts/ui-components.md). A
// real <table> in its own horizontally scrolling container, for the lists the
// app shows as rows: incidents, members, assistants, audit log, marketplace.
//
// - The first column is the row's name (a row header). With `onRowClick` it
//   renders as a button, so the row is reachable and activatable from the
//   keyboard; clicking anywhere else on the row does the same for a pointer.
// - Columns carry a priority. Under 640px of table width the priority-3 columns
//   hide; under 480px every row stacks into label and value pairs (the cells
//   carry `data-label` from a string header). Both are container queries on
//   `.ds-table-wrap`, so they follow the table's width, not the window's.
// - `rowActions` puts a "..." Menu in a narrow last column. It shows on row
//   hover and focus for fine pointers and always under `pointer: coarse`.
// - The Menu list is placed by `placeMenu` with position: fixed, so the
//   scrolling container never clips it.
import React from 'react';
import { EmptyState } from './EmptyState';
import { Menu, type MenuItemSpec } from './Menu';

export interface DataTableColumn<T> {
  id: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  /** 1 always shows (default), 2 shows from 480px, 3 hides under 640px. */
  priority?: 1 | 2 | 3;
  align?: 'start' | 'end';
  /** A CSS width such as `120px` or `20%`. */
  width?: string;
}

export interface DataTableProps<T> {
  columns: ReadonlyArray<DataTableColumn<T>>;
  rows: readonly T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => MenuItemSpec[];
  /** Shown in place of the table when there are no rows. */
  empty?: React.ReactNode;
  /** The table's accessible name. */
  label: string;
}

/** Plain text of a rendered node, for naming a row's action menu. Empty when it holds none. */
export function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node))
    return textOf(node.props.children);
  return '';
}

/**
 * Put an opened row menu next to its trigger with `position: fixed`, so the
 * scrolling container cannot clip it (a row near the bottom would otherwise
 * open into a scrollbar). Where a fixed box's offsets start depends on the
 * browser's containment rules (the table wrapper is a size container), so the
 * origin is measured, not assumed: park the list at 0,0, read where it landed,
 * and offset from there. Opens upward when there is no room below. The list
 * stays transparent (but focusable) until placed, so it never flashes in the
 * wrong spot.
 */
export function placeMenu(trigger: HTMLElement | null): void {
  if (!trigger || typeof trigger.getBoundingClientRect !== 'function') return;
  const list = trigger.parentElement?.querySelector<HTMLElement>('.ds-menu');
  if (!list) return;
  list.style.position = 'fixed';
  list.style.right = 'auto';
  list.style.top = '0px';
  list.style.left = '0px';
  const origin = list.getBoundingClientRect();
  const t = trigger.getBoundingClientRect();
  const width = list.offsetWidth;
  const height = list.offsetHeight;
  const below = t.bottom + 4;
  const above = t.top - 4 - height;
  const top = below + height > window.innerHeight && above >= 0 ? above : below;
  list.style.top = `${top - origin.top}px`;
  list.style.left = `${Math.max(8, t.right - width) - origin.left}px`;
  list.dataset.placed = '';
}

interface RowMenuProps {
  name: string;
  items: MenuItemSpec[];
}

function RowMenu({ name, items }: RowMenuProps): React.ReactElement {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const label = name ? `Actions for ${name}` : 'Row actions';

  // Place the list once it exists, and keep it with its trigger while anything scrolls or resizes.
  React.useEffect(() => {
    if (!open) return;
    const place = (): void => placeMenu(triggerRef.current);
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  return (
    <Menu
      label={label}
      items={items}
      triggerClassName="ds-menu-trigger ds-table-menu"
      triggerRef={triggerRef}
      onOpenChange={setOpen}
    />
  );
}

/** Targets inside a row that handle their own click. */
const OWN_CLICK = 'button, a, input, select, textarea, label, [role="menu"], [role="menuitem"]';

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowActions,
  empty,
  label,
}: DataTableProps<T>): React.ReactElement {
  if (rows.length === 0) {
    return (
      <div className="ds-table-wrap ds-table-wrap--empty">
        {empty ?? <EmptyState compact title="Nothing to show" />}
      </div>
    );
  }

  const colClass = (c: DataTableColumn<T>): string => {
    const classes = [`ds-col-p${c.priority ?? 1}`];
    if (c.align === 'end') classes.push('ds-col-end');
    return classes.join(' ');
  };

  return (
    <div className="ds-table-wrap">
      <div className="ds-table-scroll" role="region" aria-label={label} tabIndex={0}>
        <table className="ds-table" aria-label={label}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.id}
                  scope="col"
                  className={colClass(c)}
                  style={c.width ? { width: c.width } : undefined}
                >
                  {c.header}
                </th>
              ))}
              {rowActions && (
                <th scope="col" className="ds-col-actions">
                  <span className="ds-table-sr">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const key = rowKey(row);
              const actions = rowActions ? rowActions(row) : [];
              const cells = columns.map((c) => c.cell(row));
              const name = textOf(cells[0]).trim();
              return (
                <tr
                  key={key}
                  className={onRowClick ? 'ds-table-row ds-table-row--clickable' : 'ds-table-row'}
                  onClick={
                    onRowClick
                      ? (e) => {
                          if ((e.target as HTMLElement).closest(OWN_CLICK)) return;
                          onRowClick(row);
                        }
                      : undefined
                  }
                >
                  {columns.map((c, i) => {
                    const content = cells[i];
                    const dataLabel = typeof c.header === 'string' ? c.header : undefined;
                    if (i === 0) {
                      return (
                        <th key={c.id} scope="row" className={`ds-table-name ${colClass(c)}`}>
                          {onRowClick ? (
                            <button
                              type="button"
                              className="ds-table-rowbtn"
                              onClick={() => onRowClick(row)}
                            >
                              {content}
                            </button>
                          ) : (
                            content
                          )}
                        </th>
                      );
                    }
                    return (
                      <td key={c.id} className={colClass(c)} data-label={dataLabel}>
                        {content}
                      </td>
                    );
                  })}
                  {rowActions && (
                    <td className="ds-col-actions" onClick={(e) => e.stopPropagation()}>
                      {actions.length > 0 && <RowMenu name={name} items={actions} />}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
