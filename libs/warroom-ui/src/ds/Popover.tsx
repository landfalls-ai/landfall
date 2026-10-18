// Popover. specs/20261018-ui-overhaul (research R1, senior review 1 and 14).
//
// A click-to-open panel anchored to its trigger, on Radix Popover: Esc and an
// outside click close it, and focus returns to the trigger. Used for the room's
// state pill, the canvas time chip, filters and legends, and underneath InfoTip.
//
// Content renders IN PLACE, never through `Popover.Portal`: the portal renders
// nothing under `react-dom/server`, which is how every test in this repo renders,
// and Radix positions popper content with a fixed strategy so an
// `overflow: hidden` ancestor does not clip it.
//
// The content carries `data-explains`. The Edge panel's `no-prose.spec.tsx`
// rule allows prose over 140 characters only inside `[data-explains]` or
// `[data-content]`, and a popover is an explanation the person asked for.
import React from 'react';
import * as RadixPopover from '@radix-ui/react-popover';
import { escapeThisLayer } from './layers';

type ContentProps = React.ComponentPropsWithoutRef<typeof RadixPopover.Content>;

export interface PopoverProps {
  /** The element that opens the popover. It must accept a ref and DOM props (`Button`, `IconButton` and plain elements do). */
  trigger: React.ReactElement;
  /** Accessible name of the popover content ("Incident state"). */
  label: string;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  /** Extra class on the content, for a caller that sizes its own panel. */
  className?: string;
  /** The content element, for a caller that needs to know where focus is (InfoTip). */
  contentRef?: React.Ref<HTMLDivElement>;
  /** Pass-through for the Radix content (focus handling, pointer handlers). InfoTip uses it. */
  contentProps?: Omit<ContentProps, 'children' | 'className' | 'aria-label' | 'side' | 'align'>;
  children: React.ReactNode;
}

export function Popover({
  trigger,
  label,
  align = 'start',
  side = 'bottom',
  open,
  onOpenChange,
  defaultOpen,
  className,
  contentRef,
  contentProps,
  children,
}: PopoverProps): React.ReactElement {
  // The content element, so Esc yields only to a hand-rolled layer INSIDE it (layers.ts).
  const layerRef = React.useRef<HTMLDivElement | null>(null);
  const setContent = React.useCallback(
    (node: HTMLDivElement | null) => {
      layerRef.current = node;
      if (typeof contentRef === 'function') contentRef(node);
      else if (contentRef)
        (contentRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
    },
    [contentRef],
  );
  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange} defaultOpen={defaultOpen}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Content
        ref={setContent}
        sideOffset={6}
        collisionPadding={8}
        {...contentProps}
        // A hand-rolled layer inside the popover gets Esc first, and one around it never sees the Esc that closed the popover (layers.ts).
        // The caller's handler runs only when the popover itself closes.
        onEscapeKeyDown={(e) => {
          if (escapeThisLayer(e, layerRef.current)) contentProps?.onEscapeKeyDown?.(e);
        }}
        className={className ? `ds-popover ${className}` : 'ds-popover'}
        aria-label={label}
        data-explains=""
        side={side}
        align={align}
      >
        {children}
      </RadixPopover.Content>
    </RadixPopover.Root>
  );
}
