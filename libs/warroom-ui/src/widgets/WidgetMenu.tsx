// WidgetMenu — feature 20260921-092354 (US1, contracts/ui-surfaces.md). The one
// ⋯ menu on a widget card. Items appear only when they apply: Refresh needs a
// query-backed widget and a handler, Pin/Unpin an edge widget with handlers,
// Copy link a host that can mint a web URL, Hide a widget that is not the
// status or remediation card. Nothing here writes to the incident record.
import React from 'react';
import { Menu, type MenuItemSpec } from '../ds';
import { warRoomHost } from '../host';
import type { WidgetVM } from './types';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { NEVER_HIDDEN } from '../warroom/state/canvasHidden';

export interface WidgetMenuProps {
  widget: WidgetVM;
  slug: string;
  incident: string;
  onInfo: (returnFocus: HTMLElement | null) => void;
  /** Present only for query-backed widgets (moduleId) — the caller decides. */
  onRefresh?: () => void;
  onExpand: () => void;
  pin?: { pinned: boolean; onPin?: () => void; onUnpin?: () => void };
  onHide?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** 20260921-102919: shown only while `widget.override` is set. */
  onZoomOut?: () => void;
  onApplyRange?: () => void;
}

/** The reference "Ask Beacon" places in the composer: the title for people, the id for agents. */
export function widgetReference(w: Pick<WidgetVM, 'id' | 'title'>): string {
  return `about widget "${w.title}" [${w.id}]: `;
}

/**
 * The whole "Ask Beacon about this widget" action: open the room if this viewer has
 * it collapsed, then put the reference in the composer WITHOUT sending it.
 *
 * One function because there are two callers — the card menu here and the empty-state
 * offer on the card itself — and the "open the room first" half is the easy one to
 * forget, which would leave somebody with a prefilled composer they cannot see.
 */
export function askBeaconAbout(w: Pick<WidgetVM, 'id' | 'title'>): void {
  const { roomCollapsed, toggleRoom, prefillComposer } = useWarroomStore.getState();
  if (roomCollapsed) toggleRoom();
  prefillComposer(widgetReference(w));
}

/** The link "Copy link" mints, or undefined when the host has no web origin.
 * 20260921-102919: carries the widget's own window when zoomed. */
export function widgetLink(slug: string, incident: string, widgetId: string, range?: { from: string; to: string }): string | undefined {
  const host = warRoomHost();
  const base = host.webBase?.();
  if (!base) return undefined;
  const path = host.href.warroom(slug, incident);
  const sep = path.includes('?') ? '&' : '?';
  const span = range ? `&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}` : '';
  return `${base.replace(/\/+$/, '')}${path}${sep}widget=${encodeURIComponent(widgetId)}${span}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function WidgetMenu({ widget, slug, incident, onInfo, onRefresh, onExpand, pin, onHide, onOpenChange, onZoomOut, onApplyRange }: WidgetMenuProps): React.ReactElement {
  const [copied, setCopied] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const link = widgetLink(slug, incident, widget.id, widget.override);

  const items: MenuItemSpec[] = [{ id: 'info', label: 'Info', onSelect: () => onInfo(triggerRef.current) }];
  if (widget.override) {
    if (onZoomOut) items.push({ id: 'zoom-out', label: 'Zoom out', onSelect: onZoomOut });
    if (onApplyRange) items.push({ id: 'apply-range', label: 'Apply this range to canvas', onSelect: onApplyRange });
  }
  if (onRefresh && widget.moduleId) items.push({ id: 'refresh', label: 'Refresh', onSelect: onRefresh });
  items.push({ id: 'expand', label: 'Expand', onSelect: onExpand });
  if (pin) {
    if (pin.pinned && pin.onUnpin) items.push({ id: 'unpin', label: 'Unpin from canvas', onSelect: pin.onUnpin });
    if (!pin.pinned && pin.onPin) items.push({ id: 'pin', label: 'Pin to canvas', onSelect: pin.onPin });
  }
  if (link) {
    items.push({
      id: 'copy-link',
      label: 'Copy link',
      onSelect: () => {
        void copyText(link).then((ok) => {
          if (!ok) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      },
    });
  }
  items.push({
    id: 'ask',
    label: 'Ask Beacon about this widget',
    onSelect: () => askBeaconAbout(widget),
  });
  if (onHide && !NEVER_HIDDEN.includes(widget.id)) {
    items.push({ id: 'hide', label: 'Hide', separatorBefore: true, onSelect: onHide });
  }

  return (
    <span className="wg-menu-holder">
      {copied && (
        <span className="wg-copied" role="status" aria-live="polite">
          Link copied
        </span>
      )}
      <Menu
        label="Widget actions"
        triggerLabel={`Actions for ${widget.title}`}
        triggerClassName="wg-menu"
        triggerAttrs={{ 'data-widget-menu': widget.id }}
        triggerRef={triggerRef}
        items={items}
        onOpenChange={onOpenChange}
      />
    </span>
  );
}
