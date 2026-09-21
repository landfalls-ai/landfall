// CanvasWall — feature 20260817-095429 (FR-016/FR-017). The widget wall as a
// SORTABLE, per-viewer-arranged flex-wrap: drag a card by its handle (mouse,
// touch, or keyboard: focus the handle, Space, arrows, Space) to reorder;
// drag the corner grip to change its height and width span. Arrangement is
// persisted per viewer per (incident, scope) by the caller's `useCanvasLayout`,
// passed in as one `layout` object so nobody else can hold a stale copy; never sent
// to the server, and new cards append without disturbing it. Drag semantics
// come from @dnd-kit (headless, so the existing `.wr-wall` / `.wg-card` CSS
// stays — research R10); the resize grip is ~30 lines of pointer events.
//
// Protected lane — feature 20260903-101046 (US1, research R6, data-model §10).
// A `WallItem` marked `protected: true` is rendered FIRST, in a full-width lane
// above the sortable wall, outside `SortableContext` and outside `SortableCard`,
// with `NO_OP_CHROME` (no drag handle, no resize grip). The lane's contract: a
// protected item is present in every viewer's canvas, is never reorderable,
// never resizable and never removable from the wall, and ignores the viewer's
// saved `CanvasLayout` entirely — protected ids are excluded from
// `layout.order(ids)` and from `onDragEnd`, so a saved order that names one
// cannot move it, and two protected items keep the order they were given in.
import React from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CanvasLayoutApi } from './hooks/useCanvasLayout';
import { CARD_MAX_HEIGHT, CARD_MIN_HEIGHT, type CardSize } from './state/canvasLayout';

export interface WallItem {
  id: string;
  /** Rendered with the drag handle + resize grip injected via `chrome`. */
  render: (chrome: WallChrome) => React.ReactNode;
  /**
   * Protected lane (feature 20260903-101046, R6): rendered first, outside the
   * sortable wall, with `NO_OP_CHROME`; ignores the saved layout. See the file
   * header for the full contract.
   */
  protected?: true;
}

export interface WallChrome {
  /**
   * Props to spread on the drag handle element (a button in the card head).
   * Absent for a protected item: `WidgetCard`/`ArtifactCard` render the handle
   * only when it is present, which is what "no drag handle" means in the DOM.
   */
  handle?: React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> };
  /** Inline style + data attributes for the card root (transform, height, span). */
  card: { style: React.CSSProperties; 'data-span'?: string; 'data-custom-h'?: string; className?: string; ref: (el: HTMLElement | null) => void };
  /** The resize grip element to render inside the card root. */
  grip: React.ReactNode;
}

/**
 * The chrome a protected item is rendered with: no handle (the card renders
 * none), a card with no transform/size/span and an inert ref, and no grip.
 */
export const NO_OP_CHROME: WallChrome = Object.freeze({
  card: { style: {}, ref: () => undefined },
  grip: null,
}) as WallChrome;

/**
 * Pure split of the wall's items into the protected lane and the sortable
 * wall, both in the order given. Exported so the structural test can assert
 * that a protected id never reaches the sortable list (and therefore never
 * reaches `applyLayout`).
 */
export function splitWallItems(items: readonly WallItem[]): { protected: WallItem[]; sortable: WallItem[] } {
  const protectedItems: WallItem[] = [];
  const sortable: WallItem[] = [];
  for (const item of items) (item.protected ? protectedItems : sortable).push(item);
  return { protected: protectedItems, sortable };
}

interface CanvasWallProps {
  /**
   * The viewer's arrangement, owned by the CALLER.
   *
   * This used to be three props (slug, incident, scope) and a `useCanvasLayout`
   * call right here. `CanvasPanel` then grew a second call to the same hook, to
   * read a card's size when deciding whether compact mode may shrink it — and
   * `useCanvasLayout` seeds from localStorage once per mount, so the panel's copy
   * was frozen the moment the wall's grip wrote a new size. Dragging a card
   * taller did not stop compact mode from shrinking its body, because the two
   * components were looking at different objects. One instance, passed down.
   */
  layout: CanvasLayoutApi;
  items: WallItem[];
  /** Static content rendered BEFORE the sortable cards (vetting panel, empty state). */
  before?: React.ReactNode;
  /** Static children rendered after the sortable cards (hypothesis, trails…). */
  children?: React.ReactNode;
  /** 20260921-180000: how tightly this viewer likes the wall packed. */
  density?: 'comfortable' | 'compact';
}

function SortableCard({
  item,
  size,
  onResize,
}: {
  item: WallItem;
  size: CardSize;
  onResize: (s: CardSize) => void;
}): React.ReactElement {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    ...(size.h ? { height: size.h } : {}),
  };
  const startH = React.useRef(0);
  const startY = React.useRef(0);
  const startX = React.useRef(0);
  const el = React.useRef<HTMLElement | null>(null);
  const grip = (
    <span
      className="wg-resize"
      role="separator"
      aria-label="Resize card"
      title="Drag to resize"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        startH.current = el.current?.getBoundingClientRect().height ?? size.h ?? 320;
        startY.current = e.clientY;
        startX.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (!(e.buttons & 1)) return;
        const h = Math.min(CARD_MAX_HEIGHT, Math.max(CARD_MIN_HEIGHT, startH.current + (e.clientY - startY.current)));
        const dx = e.clientX - startX.current;
        const span: 1 | 2 | 3 = dx > 260 ? 3 : dx > 120 ? 2 : dx < -120 ? 1 : (size.span ?? 1);
        onResize({ h, span });
      }}
      onPointerUp={(e) => (e.target as HTMLElement).releasePointerCapture?.(e.pointerId)}
    />
  );
  const chrome: WallChrome = {
    handle: {
      ...attributes,
      ...listeners,
      ref: setActivatorNodeRef as unknown as React.Ref<HTMLElement>,
      className: 'wg-drag',
      title: 'Drag to reorder (keyboard: Space, arrows, Space)',
      'aria-label': 'Drag to reorder',
    } as WallChrome['handle'],
    card: {
      style,
      ...(size.span && size.span > 1 ? { 'data-span': String(size.span) } : {}),
      ...(size.h ? { 'data-custom-h': '1' } : {}),
      className: isDragging ? 'wg-card--dragging' : undefined,
      ref: (node) => {
        setNodeRef(node);
        el.current = node;
      },
    },
    grip,
  };
  return <>{item.render(chrome)}</>;
}

export function CanvasWall({ layout, items, before, children, density }: CanvasWallProps): React.ReactElement {
  const { protected: protectedItems, sortable } = splitWallItems(items);
  // Only sortable ids ever reach the layout: a saved order naming a protected
  // id is inert because that id is never in `ids`.
  const ids = sortable.map((i) => i.id);
  const ordered = layout.order(ids);
  const byId = new Map(sortable.map((i) => [i.id, i]));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = String(e.active.id);
    const to = String(e.over.id);
    // A protected item is never a sortable, so it can be neither end of a drag.
    if (!byId.has(from) || !byId.has(to)) return;
    layout.move(ids, from, to);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ordered} strategy={rectSortingStrategy}>
        <div className="wr-wall" data-density={density}>
          {protectedItems.length > 0 && (
            <div className="wr-wall-protected" data-testid="wall-protected" style={{ flexBasis: '100%' }}>
              {protectedItems.map((item) => (
                <React.Fragment key={item.id}>{item.render(NO_OP_CHROME)}</React.Fragment>
              ))}
            </div>
          )}
          {before}
          {ordered.map((id) => {
            const item = byId.get(id);
            if (!item) return null;
            return <SortableCard key={id} item={item} size={layout.sizeOf(id)} onResize={(s) => layout.resize(id, s)} />;
          })}
          {children}
        </div>
      </SortableContext>
    </DndContext>
  );
}
