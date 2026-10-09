// seen.ts — the per-viewer "what have I already looked at" marker behind the
// governance widget's notification (operator feedback 2026-09-03: "on a new
// context entering or a new context that needs to be voted, show that there's
// a notification").
//
// PURE AND LOCAL. Nothing here is server state: which items a viewer has
// reviewed is a fact about that browser, kept in localStorage per incident so
// a reload does not re-announce what was already seen, and never sent anywhere.
// The server's own record of who HAS the main context is the pull roster
// (FR-014–FR-016), which is a different question ("does your agent have it")
// and is not touched by this.
import type { ContextItem, GovernanceProjection } from '../api/governance';
import { refKey } from './format';

export interface SeenMarker {
  /** The last main-context change seq the viewer reviewed. */
  changeSeq: number;
  /** `refKey`s of the waiting items the viewer has already seen. */
  waitingKeys: string[];
}

export interface UnseenSummary {
  /** Items that ENTERED the main context after the marker. */
  entered: number;
  /** Items removed after the marker. */
  removed: number;
  /** Waiting items the viewer has not seen yet (need a vote). */
  waiting: number;
  total: number;
}

const KEY_PREFIX = 'landfall:governance-seen:';

export function seenStorageKey(slug: string, incident: string): string {
  return `${KEY_PREFIX}${slug}:${incident}`;
}

/** Read the marker; `null` when the viewer has never reviewed this room here. */
export function loadSeen(
  slug: string,
  incident: string,
  storage: Pick<Storage, 'getItem'> | undefined = safeStorage(),
): SeenMarker | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(seenStorageKey(slug, incident));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SeenMarker>;
    return {
      changeSeq:
        typeof parsed.changeSeq === 'number' && Number.isFinite(parsed.changeSeq)
          ? parsed.changeSeq
          : 0,
      waitingKeys: Array.isArray(parsed.waitingKeys)
        ? parsed.waitingKeys.filter((k): k is string => typeof k === 'string')
        : [],
    };
  } catch {
    return null;
  }
}

export function saveSeen(
  slug: string,
  incident: string,
  marker: SeenMarker,
  storage: Pick<Storage, 'setItem'> | undefined = safeStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(seenStorageKey(slug, incident), JSON.stringify(marker));
  } catch {
    // Quota or a private window: the notification simply reappears next time.
  }
}

/** The marker that means "everything currently in the view has been reviewed". */
export function markerFor(view: Pick<GovernanceProjection, 'status' | 'items'>): SeenMarker {
  return {
    changeSeq: view.status.lastChangeSeq,
    waitingKeys: view.items
      .filter((i) => i.state === 'waiting')
      .map((i) => refKey(i.ref))
      .sort(),
  };
}

/**
 * What changed since the viewer last reviewed. A `null` marker (first visit
 * here) reports nothing: the Context tab's own waiting count is the standing
 * signal; the notification is reserved for change the viewer has NOT seen.
 */
export function unseenSince(
  view: Pick<GovernanceProjection, 'status' | 'items' | 'transitions'>,
  marker: SeenMarker | null,
  options?: {
    /** 2026-09-13: when given, a waiting finding counts as unseen only if the
     * viewer can still act on it (it is in their own attention queue). Their
     * own staged items and ones they already voted on stayed a red dot
     * forever otherwise. Proposals are unaffected: attention does not cover
     * them, so they keep the room-wide rule. */
    actionableFindingSeqs?: ReadonlySet<number>;
  },
): UnseenSummary {
  if (!marker) return { entered: 0, removed: 0, waiting: 0, total: 0 };
  const seenWaiting = new Set(marker.waitingKeys);
  const actionable = options?.actionableFindingSeqs;
  const canAct = (i: ContextItem): boolean =>
    !actionable || i.ref.kind !== 'finding' || actionable.has(i.ref.seq);
  let entered = 0;
  let removed = 0;
  for (const t of view.transitions) {
    if (t.seq <= marker.changeSeq) continue;
    if (t.kind === 'entered' || t.kind === 'restored') entered += 1;
    else if (t.kind === 'removed') removed += 1;
  }
  const waiting = view.items.filter(
    (i: ContextItem) => i.state === 'waiting' && canAct(i) && !seenWaiting.has(refKey(i.ref)),
  ).length;
  return { entered, removed, waiting, total: entered + removed + waiting };
}

/** One short sentence for the banner. */
export function unseenText(u: UnseenSummary): string {
  const parts: string[] = [];
  if (u.waiting)
    parts.push(`${u.waiting} new item${u.waiting === 1 ? '' : 's'} waiting for a vote`);
  if (u.entered) parts.push(`${u.entered} accepted into the shared context`);
  if (u.removed) parts.push(`${u.removed} removed`);
  return parts.join(' · ');
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
