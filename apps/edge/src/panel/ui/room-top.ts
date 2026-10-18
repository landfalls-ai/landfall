// room-top.ts — where the war room's fixed layer starts in the panel.
//
// The shared war room (`libs/warroom-ui`, `warroom.css`'s `.wr-root`) is a
// fixed layer pinned to the top of the window, which is right on the web,
// where nothing sits above it. The panel has a status bar there (connection
// state, the CLI rooms pill and the guardrail indicator), and the room covered
// it: "Reconnecting…" was cut to "Reconne" and the guardrail indicator, which
// `App.tsx` says must not depend on the page, disappeared in every room (found
// live, 2026-10-18, specs/20261018-ui-overhaul/verification-edge-live.md).
//
// The rail already tells the room where to start horizontally (`--rail-width`,
// `NavRail.tsx`); this tells it where to start vertically, from the status
// bar's measured bottom, so a taller banner (daemon absent, socket unusable)
// moves the room down with it.
import { useCallback, useRef } from 'react';

export const ROOM_TOP_VAR = '--edge-room-top';

/** The room's top edge: the status bar's bottom plus the gap the panel puts
 * between the bar and the shell, so the room lines up with the rail. */
export function roomTop(statusBarBottom: number, gap: number): number {
  return Math.max(0, Math.round(statusBarBottom + (Number.isFinite(gap) ? gap : 0)));
}

/** A callback ref for the status bar: while it is mounted, `--edge-room-top`
 * follows its bottom edge; when it unmounts, the variable is removed. */
export function useRoomTopRef(): (el: HTMLElement | null) => void {
  const cleanup = useRef<(() => void) | undefined>(undefined);
  return useCallback((el: HTMLElement | null) => {
    cleanup.current?.();
    cleanup.current = undefined;
    if (!el) return;
    const root = document.documentElement;
    const update = (): void => {
      const parent = el.parentElement;
      const gap = parent ? parseFloat(getComputedStyle(parent).rowGap) : 0;
      // Layout position, not the viewport rect: the panel scrolls on long
      // pages, and a scrolled panel must not move a room opened from one.
      root.style.setProperty(ROOM_TOP_VAR, `${roomTop(el.offsetTop + el.offsetHeight, gap)}px`);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    observer?.observe(el);
    window.addEventListener('resize', update);
    cleanup.current = () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty(ROOM_TOP_VAR);
    };
  }, []);
}
