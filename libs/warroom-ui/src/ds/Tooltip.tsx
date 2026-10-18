// Tooltip. specs/20261018-ui-overhaul (research R1 and R12, senior review 1 and 2).
//
// A name for an icon-only control or for truncated text, on Radix Tooltip. Three
// rules shape this file:
//
//  1. Content renders IN PLACE, never through `Tooltip.Portal`. The portal
//     renders nothing until a layout effect runs, and layout effects do not run
//     under `react-dom/server`, which is how every test in this repo renders. A
//     `defaultOpen` string render therefore shows the content. Radix positions
//     popper content with a fixed strategy, so in-place content is not clipped
//     by an `overflow: hidden` ancestor either.
//  2. Radix `Tooltip` throws when no provider is mounted, and over a hundred
//     suites render components standalone. `Tooltip` checks a context flag set by
//     `TooltipRoot` and wraps itself in its own provider when the flag is absent,
//     so a standalone render never throws. The apps mount `TooltipRoot` once so
//     the skip-delay (instant for a neighbour once one is open) is shared.
//  3. A tooltip is never the only place information lives. Touch does not open
//     it. Anything a person must read goes in a `Notice` or an `InfoTip`.
import React from 'react';
import * as RadixTooltip from '@radix-ui/react-tooltip';

/** Wait before a hover opens a tooltip, in ms. */
export const TOOLTIP_DELAY_MS = 500;
/** Window in which moving to a neighbouring trigger opens its tooltip at once, in ms. */
export const TOOLTIP_SKIP_DELAY_MS = 300;

const TooltipRootContext = React.createContext(false);

/** The shared provider. Mount once around an app; `Tooltip` provides for itself when this is absent. */
export function TooltipRoot({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <TooltipRootContext.Provider value={true}>
      <RadixTooltip.Provider delayDuration={TOOLTIP_DELAY_MS} skipDelayDuration={TOOLTIP_SKIP_DELAY_MS}>
        {children}
      </RadixTooltip.Provider>
    </TooltipRootContext.Provider>
  );
}

export interface TooltipProps {
  /** Text only, one line. */
  content: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** The trigger. It must accept a ref and DOM props (`Button`, `IconButton` and plain elements do). */
  children: React.ReactElement;
  /** Open on first render. For tests and screenshots; leave unset in the product. */
  defaultOpen?: boolean;
}

export function Tooltip({ content, side = 'top', children, defaultOpen }: TooltipProps): React.ReactElement {
  const hasRoot = React.useContext(TooltipRootContext);
  const tooltip = (
    <RadixTooltip.Root defaultOpen={defaultOpen}>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Content className="ds-tooltip" side={side} sideOffset={6} collisionPadding={8}>
        {content}
      </RadixTooltip.Content>
    </RadixTooltip.Root>
  );
  return hasRoot ? tooltip : <TooltipRoot>{tooltip}</TooltipRoot>;
}
