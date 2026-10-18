// InfoTip. specs/20261018-ui-overhaul (research R12, senior review 20).
//
// The small "i" beside a label that says what the label means. It is a
// TOGGLETIP, not a tooltip: it opens on hover, on keyboard focus and on click, a
// click pins it open, the bubble can be entered with the pointer, and it can hold
// a "Learn more" link. Radix Tooltip has no pin and must not hold interactive
// content, so this is built on `Popover` (click, Esc, outside dismissal, focus
// return) with a small hover-intent layer on top. `Tooltip` stays for naming
// icon-only buttons.
//
// What it is for: one or two sentences of "what is this". What it must never
// hold: an error, a required format, a destructive consequence or a
// nothing-was-sent state. Those live in visible text (`Notice`, `Field` hint),
// because a person on a touch screen or a keyboard may never open this.
//
// Length: the body is at most 40 words (`INFOTIP_MAX_WORDS`). Longer content
// belongs on a page, linked with `learnMore`. A string body over the limit logs a
// warning outside production, so a long paragraph is caught while writing it.
//
// The hover and pin logic is a pure reducer (`infoTipReducer`) so it is unit
// tested without a DOM; the component only wires events to it and runs the one
// timer the reducer asks for.
import React from 'react';
import { Popover } from './Popover';

/** Body length cap, in words. */
export const INFOTIP_MAX_WORDS = 40;
/** Hover time before a mouse opens the bubble, in ms. */
export const INFOTIP_HOVER_OPEN_MS = 300;
/** Grace after the pointer leaves the trigger and the bubble before it closes, in ms. */
export const INFOTIP_HOVER_CLOSE_MS = 150;

export interface InfoTipState {
  open: boolean;
  /** A click pinned it: pointer movement no longer closes it. */
  pinned: boolean;
  /** Keyboard focus is on the trigger or inside the bubble. */
  focused: boolean;
  /** The timer the component should be running, or null when none. */
  pending: 'open' | 'close' | null;
}

export type InfoTipEvent =
  /** A mouse pointer entered the trigger or the bubble. */
  | { type: 'hoverEnter' }
  /** A mouse pointer left the trigger or the bubble. */
  | { type: 'hoverLeave' }
  /** Focus entered the trigger. */
  | { type: 'focus' }
  /** Focus left both the trigger and the bubble. */
  | { type: 'blur' }
  | { type: 'click' }
  /** Esc, an outside click, or any other dismissal by Radix. */
  | { type: 'escape' }
  /** The timer named by `pending` ran out. */
  | { type: 'timerFired' };

export const initialInfoTipState: InfoTipState = { open: false, pinned: false, focused: false, pending: null };

export function infoTipReducer(state: InfoTipState, event: InfoTipEvent): InfoTipState {
  switch (event.type) {
    case 'hoverEnter':
      // Entering while open (the bubble, or back onto the trigger) cancels a pending close.
      return state.open ? { ...state, pending: null } : { ...state, pending: 'open' };
    case 'hoverLeave':
      // A pinned or keyboard-focused tip stays; otherwise give the pointer a moment to reach the bubble.
      if (state.pinned || state.focused) return { ...state, pending: null };
      return state.open ? { ...state, pending: 'close' } : { ...state, pending: null };
    case 'focus':
      return { ...state, open: true, focused: true, pending: null };
    case 'blur':
      return { open: false, pinned: false, focused: false, pending: null };
    case 'click':
      // A click on an open, pinned tip closes it. Otherwise it opens (if needed) and pins.
      return state.pinned ? { ...state, open: false, pinned: false, pending: null } : { ...state, open: true, pinned: true, pending: null };
    case 'escape':
      return { ...state, open: false, pinned: false, pending: null };
    case 'timerFired':
      if (state.pending === 'open') return { ...state, open: true, pending: null };
      if (state.pending === 'close') return { ...state, open: false, pinned: false, pending: null };
      return state;
  }
}

/** Words in a plain string body. */
export function infoTipWordCount(text: string): number {
  const t = text.trim();
  return t === '' ? 0 : t.split(/\s+/).length;
}

export interface InfoTipProps {
  /** Accessible name of the "i" button, e.g. "About the admission gate". */
  label: string;
  /** The explanation: at most 40 words. */
  children: React.ReactNode;
  /** A link to the longer explanation. Opens in a new tab. */
  learnMore?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
}

export function InfoTip({ label, children, learnMore, side = 'top' }: InfoTipProps): React.ReactElement {
  const [state, dispatch] = React.useReducer(infoTipReducer, initialInfoTipState);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);

  if (typeof children === 'string' && typeof process !== 'undefined' && process.env.NODE_ENV !== 'production' && infoTipWordCount(children) > INFOTIP_MAX_WORDS) {
    // eslint-disable-next-line no-console
    console.warn(`InfoTip "${label}": ${infoTipWordCount(children)} words, the limit is ${INFOTIP_MAX_WORDS}. Link the rest with learnMore.`);
  }

  // The one timer the reducer asks for; changing `pending` cancels the old one.
  React.useEffect(() => {
    if (state.pending === null) return undefined;
    const ms = state.pending === 'open' ? INFOTIP_HOVER_OPEN_MS : INFOTIP_HOVER_CLOSE_MS;
    const id = window.setTimeout(() => dispatch({ type: 'timerFired' }), ms);
    return () => window.clearTimeout(id);
  }, [state.pending]);

  // Focus moved: it only counts as leaving when it left the trigger AND the bubble.
  const onFocusLeave = (e: React.FocusEvent): void => {
    const next = e.relatedTarget as Node | null;
    if (next && (triggerRef.current?.contains(next) || contentRef.current?.contains(next))) return;
    dispatch({ type: 'blur' });
  };
  const onMouse = (type: 'hoverEnter' | 'hoverLeave') => (e: React.PointerEvent): void => {
    if (e.pointerType === 'mouse') dispatch({ type });
  };

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className="ds-infotip"
      aria-label={label}
      onPointerEnter={onMouse('hoverEnter')}
      onPointerLeave={onMouse('hoverLeave')}
      onFocus={() => dispatch({ type: 'focus' })}
      onBlur={onFocusLeave}
      onClick={(e) => {
        // Radix would toggle the popover here; a click pins it instead.
        e.preventDefault();
        dispatch({ type: 'click' });
      }}
    >
      <span className="ds-infotip-glyph" aria-hidden="true">
        i
      </span>
    </button>
  );

  return (
    <Popover
      trigger={trigger}
      label={label}
      side={side}
      align="center"
      className="ds-infotip-content"
      open={state.open}
      onOpenChange={(next) => {
        if (!next) dispatch({ type: 'escape' });
      }}
      contentRef={contentRef}
      contentProps={{
        // Opening by hover or focus must not move focus away from the trigger.
        onOpenAutoFocus: (e) => e.preventDefault(),
        // Radix would focus the trigger on every close, which would steal focus after a hover close.
        onCloseAutoFocus: (e) => e.preventDefault(),
        onEscapeKeyDown: () => triggerRef.current?.focus(),
        onPointerEnter: onMouse('hoverEnter'),
        onPointerLeave: onMouse('hoverLeave'),
        onBlur: onFocusLeave,
      }}
    >
      <div className="ds-infotip-body">{children}</div>
      {learnMore && (
        <a className="ds-infotip-more" href={learnMore} target="_blank" rel="noopener noreferrer">
          Learn more
        </a>
      )}
    </Popover>
  );
}
