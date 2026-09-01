// CanvasWall — feature 20260817-095429 (FR-016/FR-017). The widget wall as a
// SORTABLE, per-viewer-arranged flex-wrap: drag a card by its handle (mouse,
// touch, or keyboard: focus the handle, Space, arrows, Space) to reorder;
// drag the corner grip to change its height and width span. Arrangement is
// persisted per viewer per (incident, scope) by `useCanvasLayout`, never sent
// to the server, and new cards append without disturbing it. Drag semantics
// come from @dnd-kit (headless, so the existing `.wr-wall` / `.wg-card` CSS
// stays — research R10); the resize grip is ~30 lines of pointer events.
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
import { useCanvasLayout } from './hooks/useCanvasLayout';
import { CARD_MAX_HEIGHT, CARD_MIN_HEIGHT, type CardSize } from './state/canvasLayout';

export interface WallItem {
  id: string;
  /** Rendered with the drag handle + resize grip injected via `chrome`. */
  render: (chrome: WallChrome) => React.ReactNode;
}

export interface WallChrome {
  /** Props to spread on the drag handle element (a button in the card head). */
  handle: React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> };
  /** Inline style + data attributes for the card root (transform, height, span). */
  card: { style: React.CSSProperties; 'data-span'?: string; 'data-custom-h'?: string; className?: string; ref: (el: HTMLElement | null) => void };
  /** The resize grip element to render inside the card root. */
  grip: React.ReactNode;
}

interface CanvasWallProps {
  slug: string;
  incident: string;
  scope: string;
  items: WallItem[];
  /** Static content rendered BEFORE the sortable cards (vetting panel, empty state). */
  before?: React.ReactNode;
  /** Static children rendered after the sortable cards (hypothesis, trails…). */
  children?: React.ReactNode;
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

export function CanvasWall({ slug, incident, scope, items, before, children }: CanvasWallProps): React.ReactElement {
  const layout = useCanvasLayout(slug, incident, scope);
  const ids = items.map((i) => i.id);
  const ordered = layout.order(ids);
  const byId = new Map(items.map((i) => [i.id, i]));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over || e.active.id === e.over.id) return;
    layout.move(ids, String(e.active.id), String(e.over.id));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ordered} strategy={rectSortingStrategy}>
        <div className="wr-wall">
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
