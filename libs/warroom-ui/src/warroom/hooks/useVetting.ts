// useVetting (feature 029) — the room's shared vetting state + mutations.
// Mutations invalidate both the vetting caches and the incident-events cache (so
// the feed re-projects). A vote only changes visibility/ingestion — never trust.
//
// Task #251 removed the unconditional `refetchInterval: 1000` these two queries
// used to carry. `context.*` and `path.confidence.*` were already fanned out
// over the socket `useLiveRoom` subscribes to; that push now invalidates these
// caches directly, so a quarantine/restore reaches every viewer within ONE
// socket event of the append rather than within one poll tick — comfortably
// inside SC-002/007, and without four requests a second per open room.
//
// The interval is retained, conditionally, for the case the socket is down (see
// `vettingRefetchInterval`). That is the difference between a room that
// degrades and a room that freezes without saying so.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { flagContext, getPathConfidence, getVetting, overrideContext, restoreContext, voteContext, votePath, type ContextItemKind, type OverrideDecision, type PathConfidence, type VettingProjection, type VoteStance } from '../../api/vetting';
import { eventsKey } from './useIncidentEvents';
import { vettingRefetchInterval, VETTING_STALE_MS } from '../vettingRealtime';
import { useWarroomStore } from '../state/warroomStore';

export const vettingKey = (slug: string, incident: string): [string, string, string] => ['vetting', slug, incident];
export const pathsKey = (slug: string, incident: string): [string, string, string] => ['vetting-paths', slug, incident];

export interface UseVetting {
  vetting: VettingProjection;
  paths: PathConfidence[];
  quarantinedSeqs: Set<number>;
  flag: (targetSeq: number, targetKind: ContextItemKind, reason: string) => void;
  vote: (targetSeq: number, stance: VoteStance) => void;
  restore: (targetSeq: number, reason?: string) => void;
  override: (targetSeq: number, decision: OverrideDecision, reason?: string) => void;
  votePathConfidence: (pathId: string, label: string, confidence: number) => void;
}

const EMPTY: VettingProjection = { items: [], quarantinedSeqs: [], incidentOpen: true };

export function useVetting(slug: string, incident: string): UseVetting {
  const qc = useQueryClient();
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);
  const invalidate = (): void => {
    void qc.invalidateQueries({ queryKey: vettingKey(slug, incident) });
    void qc.invalidateQueries({ queryKey: pathsKey(slug, incident) });
    void qc.invalidateQueries({ queryKey: eventsKey(slug, incident) });
  };

  const { data: vetting } = useQuery({
    queryKey: vettingKey(slug, incident),
    queryFn: () => getVetting(slug, incident),
    // Realtime pushes invalidate this; a fresh mount within a few seconds
    // (a second subscriber, a tab switch) reuses the cached answer instead of
    // adding to the room-open fan-out (2026-09-03 error sweep).
    staleTime: VETTING_STALE_MS,
    refetchInterval: vettingRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: true,
  });
  const { data: paths } = useQuery({
    queryKey: pathsKey(slug, incident),
    queryFn: () => getPathConfidence(slug, incident),
    // Realtime pushes invalidate this; a fresh mount within a few seconds
    // (a second subscriber, a tab switch) reuses the cached answer instead of
    // adding to the room-open fan-out (2026-09-03 error sweep).
    staleTime: VETTING_STALE_MS,
    refetchInterval: vettingRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: true,
  });

  const flagM = useMutation({
    mutationFn: (v: { targetSeq: number; targetKind: ContextItemKind; reason: string }) => flagContext(slug, incident, v),
    onSettled: invalidate,
  });
  const voteM = useMutation({
    mutationFn: (v: { targetSeq: number; stance: VoteStance }) => voteContext(slug, incident, v),
    onSettled: invalidate,
  });
  const restoreM = useMutation({
    mutationFn: (v: { targetSeq: number; reason?: string }) => restoreContext(slug, incident, v),
    onSettled: invalidate,
  });
  const overrideM = useMutation({
    mutationFn: (v: { targetSeq: number; decision: OverrideDecision; reason?: string }) => overrideContext(slug, incident, v),
    onSettled: invalidate,
  });
  const pathM = useMutation({
    mutationFn: (v: { pathId: string; label: string; confidence: number }) => votePath(slug, incident, v),
    onSettled: invalidate,
  });

  const projection = vetting ?? EMPTY;
  return {
    vetting: projection,
    paths: paths ?? [],
    quarantinedSeqs: new Set(projection.quarantinedSeqs),
    flag: (targetSeq, targetKind, reason) => flagM.mutate({ targetSeq, targetKind, reason }),
    vote: (targetSeq, stance) => voteM.mutate({ targetSeq, stance }),
    restore: (targetSeq, reason) => restoreM.mutate({ targetSeq, reason }),
    override: (targetSeq, decision, reason) => overrideM.mutate({ targetSeq, decision, reason }),
    votePathConfidence: (pathId, label, confidence) => pathM.mutate({ pathId, label, confidence }),
  };
}
