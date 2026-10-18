// instructionsModel — the pure helpers behind the organization's instructions document, shared
// by `InstructionsSettings` (the old Investigation tab) and `AgentInstructionsSettings` (the one
// merged section, specs/20261018-ui-overhaul T066). No React and no API calls, so they are unit
// tested without a DOM and survive whichever screen is deleted.
import type { ArchitectureElementView } from '../../api';
import type { InstructionsView } from '../../api/instructions';

export const INSTRUCTIONS_CONFLICT_MESSAGE = 'Someone else saved a newer version. Reload to see it, then reapply your change.';

function when(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** "current: v3 · saved by <actor> · <when>" for the version list's head. */
export function currentVersionLine(view: Pick<InstructionsView, 'version' | 'updatedBy' | 'updatedByName' | 'updatedAt'>): string {
  if (view.version <= 0) return 'No version saved yet';
  const parts = [`current: v${view.version}`];
  // Prefer the person's name; the actor id is the fallback, never the point.
  const who = view.updatedByName?.trim() || view.updatedBy;
  if (who) parts.push(`saved by ${who}`);
  if (view.updatedAt) parts.push(when(view.updatedAt));
  return parts.join(' · ');
}

/** The map elements not yet given a section, for the "add a section" pick-list. */
export function availableComponents(
  elements: readonly ArchitectureElementView[],
  sections: Record<string, string>,
): ArchitectureElementView[] {
  return elements.filter((e) => e.status !== 'deleted' && !(e.id in sections)).sort((a, b) => a.title.localeCompare(b.title));
}

/** Whether the draft differs from what the server holds. */
export function isDirty(draft: { body: string; sections: Record<string, string> }, view: InstructionsView): boolean {
  if (draft.body !== view.body) return true;
  const a = Object.entries(draft.sections).sort();
  const b = Object.entries(view.componentSections).sort();
  return JSON.stringify(a) !== JSON.stringify(b);
}

/** A saved-at stamp for the version list. */
export function whenLabel(iso: string | undefined): string {
  return when(iso);
}

/** The prompt text as a person reads it. The server's default instructions and fixed rules are
 * written with hard line breaks at about 100 columns and an indented continuation line, which
 * `white-space: pre-wrap` keeps and so wraps a second time at the panel's own width (a ragged
 * "may already / have published" look). A newline followed by indentation is a soft wrap, not a
 * break: it joins its line. Items, bullets and blank lines start at the left edge and stay as they
 * are. Display only: what an agent receives is untouched. */
export function unwrapProse(text: string): string {
  return text.replace(/\n[ \t]+(?=\S)/g, ' ');
}
