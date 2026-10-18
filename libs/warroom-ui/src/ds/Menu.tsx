// Menu — feature 20260921-092354 (research R1). The design system's first
// menu-button primitive: a trigger with `aria-haspopup="menu"` and a
// `role="menu"` list positioned under the trigger's right edge, following the
// WAI-ARIA menu-button pattern. Hand-rolled on purpose: no portal root exists
// in the war room, the Edge panel composes the same components, and a
// 120-line list does not warrant a floating-ui dependency.
//
// Keyboard contract (tested through the pure `nextIndex` helper, since this
// repo has no jsdom): Enter / Space / ArrowDown open with focus on the first
// item; ArrowUp opens on the last; ArrowUp/Down wrap; Home/End; Escape closes
// and returns focus to the trigger; Tab closes; Enter / Space activate and
// close; a pointerdown outside closes.
import React from 'react';

export interface MenuItemSpec {
  id: string;
  label: React.ReactNode;
  onSelect: () => void;
  /** Rendered as a `role="separator"` before this item. */
  separatorBefore?: boolean;
  disabled?: boolean;
}

interface MenuProps {
  /** Accessible label of the menu list. */
  label: string;
  items: MenuItemSpec[];
  /** The trigger's own accessible name (defaults to `label`). */
  triggerLabel?: string;
  triggerClassName?: string;
  /** Trigger content; defaults to the ⋯ glyph. */
  children?: React.ReactNode;
  /** Called with the open state so a parent can raise its z-index. */
  onOpenChange?: (open: boolean) => void;
  /** Test hook / styling hook for the trigger element, and `aria-current` for a trigger that marks the open page (the rail's account button). */
  triggerAttrs?: Record<`data-${string}`, string> & { 'aria-current'?: 'page' };
  /** The trigger element, for a caller that must return focus to it later. */
  triggerRef?: React.Ref<HTMLButtonElement>;
}

/** Pure keyboard step: which item receives focus after `key` at `current` (`-1` = none). */
export function nextIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return current < 0 ? 0 : (current + 1) % count;
    case 'ArrowUp':
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

export function Menu({ label, items, triggerLabel, triggerClassName, children, onOpenChange, triggerAttrs, triggerRef: externalRef }: MenuProps): React.ReactElement {
  const id = React.useId().replace(/:/g, '');
  const [open, setOpenState] = React.useState(false);
  const [focusIdx, setFocusIdx] = React.useState<number>(0);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const setTriggerRef = React.useCallback(
    (el: HTMLButtonElement | null) => {
      (triggerRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
      if (typeof externalRef === 'function') externalRef(el);
      else if (externalRef) (externalRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    },
    [externalRef],
  );
  const listRef = React.useRef<HTMLUListElement>(null);
  const rootRef = React.useRef<HTMLSpanElement>(null);
  const enabled = items.filter((i) => !i.disabled);

  const setOpen = (next: boolean, focusAt = 0): void => {
    setOpenState(next);
    setFocusIdx(focusAt);
    onOpenChange?.(next);
    if (!next) triggerRef.current?.focus();
  };

  // Focus follows `focusIdx` while open (roving tabindex).
  React.useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[focusIdx];
    el?.focus();
  }, [open, focusIdx]);

  // Outside pointerdown closes without stealing the click.
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenState(false);
        onOpenChange?.(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, onOpenChange]);

  const onTriggerKey = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen(true, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true, Math.max(0, enabled.length - 1));
    }
  };

  const onListKey = (e: React.KeyboardEvent<HTMLUListElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key === 'Tab') {
      setOpenState(false);
      onOpenChange?.(false);
      return;
    }
    const n = nextIndex(e.key, focusIdx, enabled.length);
    if (n !== null) {
      e.preventDefault();
      setFocusIdx(n);
    }
  };

  const activate = (item: MenuItemSpec): void => {
    setOpen(false);
    item.onSelect();
  };

  return (
    <span className="ds-menu-root" ref={rootRef}>
      <button
        ref={setTriggerRef}
        type="button"
        className={triggerClassName ?? 'ds-menu-trigger'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `menu-${id}` : undefined}
        aria-label={triggerLabel ?? label}
        title={triggerLabel ?? label}
        onClick={() => (open ? setOpen(false) : setOpen(true, 0))}
        onKeyDown={onTriggerKey}
        onPointerDown={(e) => e.stopPropagation()}
        {...triggerAttrs}
      >
        {children ?? '⋯'}
      </button>
      {open && (
        <ul ref={listRef} id={`menu-${id}`} className="ds-menu" role="menu" aria-label={label} onKeyDown={onListKey}>
          {enabled.map((item, i) => (
            <React.Fragment key={item.id}>
              {item.separatorBefore && <li role="separator" className="ds-menu-sep" />}
              <li
                role="menuitem"
                tabIndex={i === focusIdx ? 0 : -1}
                className="ds-menu-item"
                data-menu-item={item.id}
                onClick={() => activate(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    activate(item);
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {item.label}
              </li>
            </React.Fragment>
          ))}
        </ul>
      )}
    </span>
  );
}
