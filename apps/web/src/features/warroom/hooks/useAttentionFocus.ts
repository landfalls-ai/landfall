// useAttentionFocus (task #251) — the receiving half of the header's "votes
// needed (n)" badge: reveal the panel that holds the thing waiting on you.
//
// WHAT "OPENS THE PANEL" MEANS HERE. The ticket says clicking the badge opens
// the panel. The vetting and staging panels are not modals and, apart from the
// staging area's own `open` toggle, are not collapsible — they are cards inside
// the canvas column, which can be scrolled out of sight or pushed below a tall
// widget. So "open" is implemented as REVEAL: scroll the card into view and
// flash it, plus (for staging) expand its own disclosure. Adding a
// collapse/expand shell to both panels purely so the badge would have something
// to un-collapse would be new chrome in a war room whose whole design direction
// (feature 031, then 048) has been to remove it.
//
// The nonce in `attentionFocus` is what makes a second click work: clicking the
// badge twice sets the same target twice, which React would coalesce into no
// state change and no effect run.
import React from 'react';
import { useWarroomStore } from '../state/warroomStore';

/** How long the highlight lingers. Long enough to catch the eye after a smooth
 * scroll, short enough not to become part of the furniture. */
const FLASH_MS = 1600;

export interface AttentionFocus {
  /** Attach to the panel's outermost element. */
  ref: React.RefObject<HTMLDivElement>;
  /** True while the panel is being highlighted. */
  flash: boolean;
  /** True on the render where focus was just requested — panels with their own
   * disclosure state use this to expand themselves. */
  requested: boolean;
}

export function useAttentionFocus(target: 'staging' | 'vetting'): AttentionFocus {
  const attentionFocus = useWarroomStore((s) => s.attentionFocus);
  const clearAttentionFocus = useWarroomStore((s) => s.clearAttentionFocus);
  const ref = React.useRef<HTMLDivElement>(null);
  const [flash, setFlash] = React.useState(false);

  const requested = attentionFocus?.target === target;
  const nonce = requested ? attentionFocus?.nonce : undefined;

  React.useEffect(() => {
    if (nonce === undefined) return undefined;
    // `scrollIntoView` is absent in jsdom-less test environments and in some
    // older embedded webviews; its absence must not take the room down.
    const node = ref.current;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setFlash(true);
    const timer = setTimeout(() => {
      setFlash(false);
      clearAttentionFocus();
    }, FLASH_MS);
    return () => clearTimeout(timer);
  }, [nonce, clearAttentionFocus]);

  return { ref, flash, requested };
}
