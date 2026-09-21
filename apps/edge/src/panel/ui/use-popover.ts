// use-popover.ts — the one popover convention the status bar's pills share
// (`GuardrailIndicator`, `CliRoomsIndicator`): open on the trigger, closed by
// the next click anywhere else, the way every native macOS popover behaves.
// Extracted after the second copy (review note on #2260).
import { useEffect, useRef, useState, type RefObject } from 'react';

export interface Popover {
  open: boolean;
  toggle: () => void;
  close: () => void;
  /** Attach to the element that contains both the trigger and the popover. */
  ref: RefObject<HTMLDivElement>;
}

export function usePopover(): Popover {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null) as RefObject<HTMLDivElement>;

  // Click-outside closes the popover: dismissed by the next thing the person
  // does, never left pinned open competing for attention.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  return { open, toggle: () => setOpen((v) => !v), close: () => setOpen(false), ref };
}
