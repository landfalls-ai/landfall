// useVetting (feature 029) — the room's shared vetting state + mutations. Polls
// the vetting projection + path confidence at the app's 1s cadence so a
// quarantine/restore reaches every viewer within the realtime window (SC-002/007);
// mutations invalidate both the vetting caches and the incident-events cache (so
// the feed re-projects). A vote only changes visibility/ingestion — never trust.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  flagContext,
  getPathConfidence,
  getVetting,
  overrideContext,
  restoreContext,
  voteContext,
  votePath,
  type OverrideDecision,
  type PathConfidence,
  type VettingProjection,
  type VoteStance,
} from '../../../api';
import { eventsKey } from './useIncidentEvents';

export const vettingKey = (slug: string, incident: string): [string, string, string] => ['vetting', slug, incident];
export const pathsKey = (slug: string, incident: string): [string, string, string] => ['vetting-paths', slug, incident];

export interface UseVetting {
  vetting: VettingProjection;
  paths: PathConfidence[];
  quarantinedSeqs: Set<number>;
  flag: (targetSeq: number, targetKind: 'chat.message' | 'finding', reason: string) => void;
  vote: (targetSeq: number, stance: VoteStance) => void;
  restore: (targetSeq: number, reason?: string) => void;
  override: (targetSeq: number, decision: OverrideDecision, reason?: string) => void;
  votePathConfidence: (pathId: string, label: string, confidence: number) => void;
}

const EMPTY: VettingProjection = { items: [], quarantinedSeqs: [], incidentOpen: true };

export function useVetting(slug: string, incident: string): UseVetting {
  const qc = useQueryClient();
  const invalidate = (): void => {
    void qc.invalidateQueries({ queryKey: vettingKey(slug, incident) });
    void qc.invalidateQueries({ queryKey: pathsKey(slug, incident) });
    void qc.invalidateQueries({ queryKey: eventsKey(slug, incident) });
  };

  const { data: vetting } = useQuery({
    queryKey: vettingKey(slug, incident),
    queryFn: () => getVetting(slug, incident),
    refetchInterval: 1000,
    refetchIntervalInBackground: true,
  });
  const { data: paths } = useQuery({
    queryKey: pathsKey(slug, incident),
    queryFn: () => getPathConfidence(slug, incident),
    refetchInterval: 1000,
    refetchIntervalInBackground: true,
  });

  const flagM = useMutation({
    mutationFn: (v: { targetSeq: number; targetKind: 'chat.message' | 'finding'; reason: string }) => flagContext(slug, incident, v),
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
