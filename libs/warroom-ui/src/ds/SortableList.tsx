// SortableList, specs/20261018-ui-overhaul (T070, research R13). A short ordered
// list a person re-orders with a visible grip: drag it with a mouse or finger,
// or focus it and press Space, the arrow keys, then Space again (dnd-kit's
// KeyboardSensor with `sortableKeyboardCoordinates`; Esc cancels). It replaces
// the pair of Up and Down buttons per row that Contact used for its method
// order, three of which were always disabled.
//
// Why it lives here and not in org-ui: `@dnd-kit/*` is a dependency of
// `@landfall/warroom-ui` (the canvas wall) and `apps/web`, not of
// `@landfall/org-ui`, and a package may only import what it declares. org-ui
// already depends on warroom-ui, so the Contact form takes this component.
//
// Every row's grip is a button named "Move <label>", so a screen reader and a
// voice-control user can reach it; the announcements name rows by their label
// too ("Picked up Email. Position 2 of 3."), not by an internal id. The reorder
// itself is the pure `reorderIds`, tested without a DOM. Rendered in place and
// without a portal (dnd-kit's drag overlay is not used), so a string render
// shows the rows and their grips.
//
// The keyboard way is said once, in a visible line under a list of two or more rows
// (`SORTABLE_HINT`): a `title` on the grip is hover-only, and dnd-kit's own
// instructions are read by a screen reader but never seen. One row has nothing to
// re-order, so it gets no line.
//
// Motion: dnd-kit slides the other rows with an inline 200 ms transform transition, which a
// stylesheet cannot switch off without `!important` and which knows nothing of the person's
// "reduce motion" setting. The list reads that setting (`prefersReducedMotion`) and hands
// `useSortable` a null transition, so the rows jump instead of sliding; `sortable.css` repeats
// the rule for the frame before a change of the setting is seen.
import React from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

/** Whether the person asked for less motion. A missing `matchMedia` (string rendering, a test host) reads as no. */
export function prefersReducedMotion(): boolean {
  return hasMatchMedia() && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => undefined;
  const mql = window.matchMedia(REDUCED_MOTION_QUERY);
  mql.addEventListener?.('change', onChange);
  return () => mql.removeEventListener?.('change', onChange);
}

/** dnd-kit's own default slide (`useSortable` without a `transition`), spelled out so the rule below can be tested. */
export const SORTABLE_TRANSITION = { duration: 200, easing: 'ease' } as const;

/** What `useSortable` is given as `transition`: the slide, or `null` (no animation) when motion is reduced. */
export function sortableTransition(reduceMotion: boolean): typeof SORTABLE_TRANSITION | null {
  return reduceMotion ? null : SORTABLE_TRANSITION;
}

/** The visible line under a list of two or more rows. */
export const SORTABLE_HINT = 'Drag a row, or focus its grip, press Space, then use the arrow keys.';

export interface SortableListItem {
  id: string;
  /** The row's name: shown, and used for the grip's accessible name "Move <label>". */
  label: string;
  /** Extra content after the label (a badge, a hint). */
  trailing?: React.ReactNode;
}

export interface SortableListProps {
  items: readonly SortableListItem[];
  /** Called with the new order of ids after a drop. Not called when nothing moved. */
  onReorder: (ids: string[]) => void;
  /** Accessible name of the list. */
  label: string;
  disabled?: boolean;
}

/** The ids after moving `activeId` to where `overId` is. Unknown ids, or the same id twice, change nothing. */
export function reorderIds(ids: readonly string[], activeId: string, overId: string): string[] {
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return [...ids];
  return arrayMove([...ids], from, to);
}

/** The spoken line for a drag step, naming rows by label. Pure. */
export function sortableAnnouncement(
  kind: 'start' | 'over' | 'end' | 'cancel',
  items: readonly SortableListItem[],
  activeId: string,
  overId?: string,
): string {
  const labelOf = (id: string): string => items.find((i) => i.id === id)?.label ?? 'item';
  const position = (id: string): number => items.findIndex((i) => i.id === id) + 1;
  const active = labelOf(activeId);
  switch (kind) {
    case 'start':
      return `Picked up ${active}. Position ${position(activeId)} of ${items.length}.`;
    case 'over':
      return overId ? `${active} is now over position ${position(overId)} of ${items.length}.` : `${active} is not over a position.`;
    case 'end':
      return overId ? `${active} dropped at position ${position(overId)} of ${items.length}.` : `${active} dropped where it was.`;
    case 'cancel':
      return `Move cancelled. ${active} is back at position ${position(activeId)}.`;
  }
}

function Row({
  item,
  index,
  disabled,
  slide,
}: {
  item: SortableListItem;
  index: number;
  disabled?: boolean;
  slide: typeof SORTABLE_TRANSITION | null;
}): React.ReactElement {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled,
    transition: slide,
  });
  const style: React.CSSProperties = { transform: CSS.Transform.toString(transform), transition };
  return (
    <li ref={setNodeRef} style={style} className={`ds-sortable-row${isDragging ? ' ds-sortable-row--dragging' : ''}`}>
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="ds-sortable-grip"
        {...attributes}
        {...listeners}
        aria-label={`Move ${item.label}`}
        disabled={disabled}
      >
        <svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true" focusable="false">
          <g fill="currentColor">
            <circle cx="2.5" cy="3" r="1.3" />
            <circle cx="7.5" cy="3" r="1.3" />
            <circle cx="2.5" cy="8" r="1.3" />
            <circle cx="7.5" cy="8" r="1.3" />
            <circle cx="2.5" cy="13" r="1.3" />
            <circle cx="7.5" cy="13" r="1.3" />
          </g>
        </svg>
      </button>
      <span className="ds-sortable-rank" aria-hidden="true">
        {index + 1}.
      </span>
      <span className="ds-sortable-label">{item.label}</span>
      {item.trailing}
    </li>
  );
}

export function SortableList({ items, onReorder, label, disabled }: SortableListProps): React.ReactElement {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const reduceMotion = React.useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
  const slide = sortableTransition(reduceMotion);
  const ids = items.map((i) => i.id);
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over) return;
    const next = reorderIds(ids, String(e.active.id), String(e.over.id));
    if (next.some((id, i) => id !== ids[i])) onReorder(next);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => sortableAnnouncement('start', items, String(active.id)),
    onDragOver: ({ active, over }) => sortableAnnouncement('over', items, String(active.id), over ? String(over.id) : undefined),
    onDragEnd: ({ active, over }) => sortableAnnouncement('end', items, String(active.id), over ? String(over.id) : undefined),
    onDragCancel: ({ active }) => sortableAnnouncement('cancel', items, String(active.id)),
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: 'To pick up a row, press Space. Use the arrow keys to move it, then press Space to drop it. Press Escape to cancel.',
        },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="ds-sortable" aria-label={label}>
          {items.map((item, i) => (
            <Row key={item.id} item={item} index={i} disabled={disabled} slide={slide} />
          ))}
        </ol>
        {items.length >= 2 && <p className="ds-sortable-hint">{SORTABLE_HINT}</p>}
      </SortableContext>
    </DndContext>
  );
}
