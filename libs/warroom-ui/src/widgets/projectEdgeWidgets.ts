// projectEdgeWidgets — fold `edge.widget` contributions (feature 022) into the
// same WidgetVM the wall already renders. Edge widgets are DATA-ONLY: the
// payload carries a closed {widgetType,title,data} validated server-side
// (libs/edge-consolidation), so they render immediately (`rendered`) with the
// contributor as provenance. Each participant's widgets form their
// sub-investigation dashboard.
//
// Feature 20260817-095429 (war-room review fixes):
//   - FR-001: provenance is the contributor's NAME via the shared attribution
//     helper — this file used to print `humanActorId` (a UUID) into the card
//     footer although every edge payload already carries `displayName`.
//   - FR-019: widgets sharing contributor + title SUPERSEDE: the latest is the
//     card, earlier ones ride along as `versions` (newest first) so a refreshed
//     widget no longer duplicates. Identity = `humanActorId::title`.
//   - `sourceSeq` (the edge.widget event's seq) is carried so a pin
//     (`widget.pinned {sourceSeq}`) can name the widget it refers to.
import type { WidgetVM } from './types';
import { attributionFromPayload, attributionLabel } from '../lib/attribution';
import { readEntity } from './projectWidgets';

interface EdgeWidgetEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

function toVm(e: EdgeWidgetEvent): WidgetVM & { humanActorId: string } {
  const p = e.payload;
  const data = (p.data && typeof p.data === 'object' ? p.data : {}) as Record<string, unknown>;
  const who = attributionFromPayload(p);
  const label = attributionLabel(who);
  return {
    id: `edge-widget-${e.seq ?? ''}`,
    type: String(p.widgetType ?? 'stat'),
    title: String(p.title ?? 'Untitled widget'),
    status: Object.keys(data).length ? 'rendered' : 'no-data',
    data,
    resource: `shared by ${label}`,
    // 20260904-130050: data-only, so a snapshot — badged with its capture time.
    refresh: 'snapshot',
    capturedAt: typeof p.capturedAt === 'string' ? p.capturedAt : e.occurredAt,
    sourceSeq: typeof e.seq === 'number' ? e.seq : undefined,
    // 20260921-112107: a contributor may name the entity; absent otherwise.
    ...(readEntity(p.entity) ? { entity: readEntity(p.entity) } : {}),
    humanActorId: String(p.humanActorId ?? ''),
    attribution: {
      displayName: who.displayName ?? undefined,
      edgeAgentLabel: who.edgeAgentLabel ?? undefined,
      kind: who.kind ?? undefined,
    },
  };
}

/**
 * All edge widgets, optionally narrowed to one member's sub-investigation.
 * Same contributor + same title ⇒ one card (latest), earlier as `versions`.
 * Order: by the LATEST version's seq (a refresh moves the card to where its
 * newest data landed, matching how the chat narrates it).
 */
export function projectEdgeWidgets(
  events: EdgeWidgetEvent[],
  humanActorId?: string,
): WidgetVM[] {
  const groups = new Map<string, Array<WidgetVM & { humanActorId: string }>>();
  for (const e of events) {
    if (e.type !== 'edge.widget') continue;
    if (humanActorId && String(e.payload.humanActorId ?? '') !== humanActorId) continue;
    const vm = toVm(e);
    const key = `${vm.humanActorId}::${vm.title}`;
    const list = groups.get(key) ?? [];
    list.push(vm);
    groups.set(key, list);
  }
  return [...groups.values()]
    .map((list) => {
      const latest = list[list.length - 1];
      const older = list.slice(0, -1).reverse();
      return older.length ? { ...latest, versions: older } : latest;
    })
    .sort((a, b) => (a.sourceSeq ?? 0) - (b.sourceSeq ?? 0));
}

/**
 * The card an `edge.widget` seq currently resolves to, after supersession
 * (a pin on an older version follows the widget's identity, not the seq).
 */
export function findEdgeWidgetBySeq(widgets: readonly WidgetVM[], seq: number): WidgetVM | undefined {
  return widgets.find((w) => w.sourceSeq === seq || w.versions?.some((v) => v.sourceSeq === seq));
}
