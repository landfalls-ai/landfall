// useLiveMetrics — feature 022. Polls the backend live-metrics endpoint every
// few seconds; the backend reads LocalStack (CloudWatch via the signals plugin)
// on each call, so these widgets move as the traffic simulator feeds data. This
// is the "live widgets poll backend → LocalStack" path, distinct from the
// agent-authored canvas widgets.
import { useQuery } from '@tanstack/react-query';
import { getLiveMetrics } from '../../api/warroom';
import type { WidgetVM } from '../../widgets';

export function useLiveMetrics(slug: string, incident: string): WidgetVM[] {
  // Scenario profile comes from the URL (?profile=payments) so one war-room view
  // can front whichever incident's live telemetry; defaults to cloudfront.
  const profile =
    new URLSearchParams(window.location.search).get('profile') ?? undefined;
  const { data } = useQuery({
    queryKey: ['live-metrics', slug, incident, profile ?? 'cloudfront'],
    queryFn: () => getLiveMetrics(slug, incident, profile),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
  });
  return (data?.widgets ?? []) as WidgetVM[];
}
