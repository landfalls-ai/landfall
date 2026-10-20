// useOnCallSchedule (story #212/#213, epic #193 P0-3) — the room's on-call
// schedule + live handoff-warning data. On mount, triggers a live PagerDuty
// resolve (best-effort — a failed/no-coverage resolve is itself an honest
// result, never thrown at the caller) so the room shows current data rather than
// whatever a previous visit last recorded, then reads the merged
// resolution+handoffWarning view the same way `useAdmission` reads its own
// projection.
import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getOnCallScheduleResolution, resolveOnCallSchedule, type OnCallScheduleView } from '../../api/oncall';

export const onCallScheduleKey = (slug: string, incident: string): [string, string, string] => ['oncall-schedule', slug, incident];

export interface UseOnCallSchedule {
  view: OnCallScheduleView | undefined;
  isLoading: boolean;
}

export interface UseOnCallScheduleOptions {
  /**
   * A viewer who may not write (landfalls-ai/landfall#2408). The live resolve below is a POST the server
   * refuses for them, so it is not sent; the schedule is still read, from what the timeline already holds.
   * Flipping to false (the role finished loading and it is a member) sends it then.
   */
  readOnly?: boolean;
}

export function useOnCallSchedule(slug: string, incident: string, { readOnly = false }: UseOnCallScheduleOptions = {}): UseOnCallSchedule {
  const qc = useQueryClient();
  const key = onCallScheduleKey(slug, incident);

  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => getOnCallScheduleResolution(slug, incident),
  });

  const resolveM = useMutation({
    mutationFn: () => resolveOnCallSchedule(slug, incident),
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });

  useEffect(() => {
    if (readOnly) return;
    // Best-effort — a resolve failure still leaves the GET read (above) able to
    // show whatever the timeline already has, or an honest empty state.
    resolveM.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, incident, readOnly]);

  return { view: data, isLoading };
}
