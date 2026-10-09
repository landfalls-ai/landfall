// widgetBuild.ts — the chat's ONE widget-build indicator, derived from the
// timeline (feature 20260903-223324, user story 2). Per-widget "building …" and
// "✦ Added …" rows used to be chat items; a normal investigation produced a dozen
// of them. This folds the same events into counts. It is a projection, never an
// event, so historical rooms fold the same way (FR-017).
//
// Latest state PER WIDGET ID, because the status and remediation widgets are
// re-upserted on every status change (each refresh appends a fresh
// requested + executed pair for the same id): a refreshed widget must not read
// as "building 1 more…" and must not keep becoming "newest".
import type { IncidentEvent } from '../api/incidents';

export interface WidgetBuild {
  /** Widgets whose latest event is `requested` (a skeleton is on the canvas). */
  building: number;
  /** Widgets whose latest event is `executed` (rendered or no-data). */
  added: number;
  /** Widgets whose latest event is `failed`. */
  failed: number;
  /** The widget whose FIRST `executed` landed last — what "show" points at. */
  newest: string | null;
}

export const EMPTY_WIDGET_BUILD: WidgetBuild = { building: 0, added: 0, failed: 0, newest: null };

type Latest = 'requested' | 'executed' | 'failed';

/**
 * @param subTab `'all'` folds every agent widget (`agent.widget.*`) plus every
 *   edge companion widget (`edge.widget`); a member's sub-tab folds only that
 *   member's `edge.widget` events (the only widget events carrying
 *   `payload.humanActorId`), so a sub-investigation reports its own widgets.
 */
export function deriveWidgetBuild(events: readonly IncidentEvent[], subTab: string): WidgetBuild {
  const latest = new Map<string, Latest>();
  const firstExecutedSeq = new Map<string, number>();
  const ordered = [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const all = subTab === 'all';

  for (const e of ordered) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type === 'edge.widget') {
      if (!all && String(p.humanActorId ?? '') !== subTab) continue;
      const id = String(p.widgetId ?? `edge-widget-${e.seq ?? 0}`);
      latest.set(id, 'executed');
      if (!firstExecutedSeq.has(id)) firstExecutedSeq.set(id, e.seq ?? 0);
      continue;
    }
    if (!all || !e.type.startsWith('agent.widget.')) continue;
    const id = String(p.widgetId ?? '');
    if (!id) continue;
    switch (e.type) {
      case 'agent.widget.requested':
        latest.set(id, 'requested');
        break;
      case 'agent.widget.executed':
        latest.set(id, 'executed');
        if (!firstExecutedSeq.has(id)) firstExecutedSeq.set(id, e.seq ?? 0);
        break;
      case 'agent.widget.failed':
        latest.set(id, 'failed');
        break;
      default:
        break; // codegen / validated / signed / rendered / refreshed keep prior state
    }
  }

  let building = 0;
  let added = 0;
  let failed = 0;
  let newest: string | null = null;
  let newestSeq = -1;
  for (const [id, state] of latest) {
    if (state === 'requested') building += 1;
    else if (state === 'failed') failed += 1;
    else {
      added += 1;
      const seq = firstExecutedSeq.get(id) ?? 0;
      if (seq > newestSeq) {
        newestSeq = seq;
        newest = id;
      }
    }
  }
  return { building, added, failed, newest };
}

/** The indicator's wording (contracts/chat-feed.md). `null` when there is nothing to say. */
export function widgetBuildText(b: WidgetBuild, agentName: string): { text: string; showable: boolean } | null {
  if (b.building === 0 && b.added === 0 && b.failed === 0) return null;
  const widgets = (n: number) => `${n} widget${n === 1 ? '' : 's'}`;
  const parts: string[] = [];
  let showable = false;
  if (b.building > 0 && b.added === 0) {
    parts.push(`${agentName} is building ${widgets(b.building)}…`);
  } else if (b.added > 0) {
    parts.push(`${widgets(b.added)} added to the canvas`);
    if (b.building > 0) parts.push(`building ${b.building} more…`);
    else showable = true;
  }
  if (b.failed > 0) parts.push(`${b.failed} failed`);
  return { text: parts.join(' · '), showable };
}
