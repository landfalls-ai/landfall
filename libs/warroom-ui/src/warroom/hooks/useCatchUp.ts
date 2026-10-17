// useCatchUp: the late-join catch-up view. Keyed on the head seq of the events
// the room already holds so it refreshes as the room moves, but only fetches
// while the card is visible, and is held fresh for 15 s so a burst of events
// does not become a burst of requests (research R7).
import { useQuery } from '@tanstack/react-query';
import { getCatchUp, type CatchUpView } from '../../api/catchUp';

export const catchUpKey = (slug: string, incident: string, headSeq: number): [string, string, string, number] => [
  'catch-up',
  slug,
  incident,
  headSeq,
];

export interface UseCatchUp {
  view: CatchUpView | undefined;
  isError: boolean;
}

export function useCatchUp(slug: string, incident: string, headSeq: number, enabled: boolean): UseCatchUp {
  const { data, isError } = useQuery({
    queryKey: catchUpKey(slug, incident, headSeq),
    queryFn: () => getCatchUp(slug, incident),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
  return { view: data, isError };
}
