// catch-up-text.ts — render a CatchUpView as the plain text of a handoff brief
// or a resolve summary (specs/20261017-103618-handoff-brief, contracts/
// catch-up-view.md rule 7). PURE: no I/O, no clock, so the same view always
// renders the same string.
//
// SAFETY: every piece of text that came from the room (title, item text,
// author names, the resolution note) is untrusted and goes through
// `escapeUntrusted`, exactly as the paging notice does. The room link is a
// Landfall-built URL and is interpolated verbatim. The view carries no raw ids
// (the label is "{organization} {number}"), so none reaches the message.
import type { CatchUpItem, CatchUpSection, CatchUpView } from '@landfall/context-frame';
import { escapeUntrusted } from './paging';

export interface RenderCatchUpOptions {
  /** `handoff` (default) greets the incoming responder; `resolve` reports a close
   * and names the Pending section "Still open at resolution". */
  heading?: 'handoff' | 'resolve';
  /** Who resolved it and what they wrote, for the `resolve` heading. Untrusted. */
  resolution?: { by?: string; note?: string };
}

function renderItem(item: CatchUpItem): string {
  const by = item.by ? ` (${escapeUntrusted(item.by, 80)})` : '';
  const unconfirmed = item.kind === 'unconfirmed' ? ' (unconfirmed)' : '';
  return `- ${escapeUntrusted(item.text, 240)}${unconfirmed}${by}`;
}

function renderSection(name: string, section: CatchUpSection): string[] {
  const lines = [name];
  if (section.items.length === 0 && section.more === 0) {
    lines.push('Nothing recorded yet.');
  } else {
    lines.push(...section.items.map(renderItem));
    if (section.more > 0) lines.push(`and ${section.more} more in the room`);
  }
  return lines;
}

export function renderCatchUpText(view: CatchUpView, roomLink: string, opts: RenderCatchUpOptions = {}): string {
  const resolve = opts.heading === 'resolve';
  const subject = [view.incidentLabel, view.title].filter((p): p is string => !!p && p.trim().length > 0).map((p) => escapeUntrusted(p, 160));
  const head = `${resolve ? 'Resolved' : 'Handoff brief'}${subject.length ? `: ${subject.join(', ')}` : ''}`;

  const resolvedBy = opts.resolution?.by ? escapeUntrusted(opts.resolution.by, 80) : '';
  const note = opts.resolution?.note ? escapeUntrusted(opts.resolution.note, 500) : '';
  const resolutionLines = resolve && (resolvedBy || note)
    ? [`${resolvedBy ? `Resolved by ${resolvedBy}.` : 'Resolved.'}${note ? ` ${note}` : ''}`]
    : [];

  return [
    head,
    ...resolutionLines,
    `As of ${escapeUntrusted(view.asOf, 40)}.`,
    '',
    ...renderSection('Known', view.known),
    '',
    ...renderSection('Tried', view.tried),
    '',
    ...renderSection(resolve ? 'Still open at resolution' : 'Pending', view.pending),
    '',
    `Open the room: ${roomLink}`,
  ].join('\n');
}
