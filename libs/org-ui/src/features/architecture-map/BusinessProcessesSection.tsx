// BusinessProcessesSection — the "Business" tab of the Architecture page
// (specs/20261017-business-process-impact). Fetches through useBusinessProcesses and hands the pure
// BusinessProcessesBody what it needs; the technical elements offered for linking come from the same map
// the Map tab shows.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { listSloDefinitions } from '../../api';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useArchitectureMap } from './useArchitectureMap';
import { useBusinessProcesses } from './useBusinessProcesses';
import { BusinessProcessesBody } from './BusinessProcessesBody';

export function BusinessProcessesSection({ slug, isAdmin }: { slug: string; isAdmin: boolean }): React.ReactElement | null {
  const bp = useBusinessProcesses(slug);
  const { map } = useArchitectureMap(slug);
  // The organization's SLOs, for binding (specs/20261017-business-impact-v2 slice 2). Only asked for once the
  // catalog exists, so a deployment with the feature off makes no extra request.
  const slos = useQuery({ queryKey: ['slo-definitions', slug], queryFn: () => listSloDefinitions(slug), enabled: !!bp.processes, retry: 1 });
  if (bp.isLoading) return <SkeletonLines count={3} />;
  if (bp.error) return <ApiErrorNotice error={bp.error} fallback="Could not load business processes." what="business processes" />;
  if (!bp.processes) return null; // feature off

  return (
    <BusinessProcessesBody
      processes={bp.processes}
      technical={map.elements.map((e) => ({ id: e.id, title: e.title })).sort((a, b) => a.title.localeCompare(b.title))}
      slos={(slos.data ?? []).map((d) => ({ id: d.id, name: d.name })).sort((a, b) => a.name.localeCompare(b.name))}
      isAdmin={isAdmin}
      busy={bp.saving}
      handlers={{
        create: bp.create,
        update: bp.update,
        confirm: bp.confirm,
        link: bp.link,
        confirmLink: bp.confirmLink,
        unlink: bp.unlink,
        importAnswers: bp.importAnswers,
        bindSlo: bp.bindSlo,
        unbindSlo: bp.unbindSlo,
      }}
    />
  );
}
