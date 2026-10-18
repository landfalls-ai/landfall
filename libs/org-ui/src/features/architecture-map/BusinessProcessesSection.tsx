// BusinessProcessesSection — the "Business" tab of the Architecture page
// (specs/20261017-business-process-impact). Fetches through useBusinessProcesses and hands the pure
// BusinessProcessesBody what it needs; the technical elements offered for linking come from the same map
// the Map tab shows.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getBusinessStatus, getProcessCalibration, listSloDefinitions } from '../../api';
import { handleLinkClick, href } from '../../host';
import { BusinessStatusPanel } from './BusinessStatusPanel';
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
  // How predictions held up across recent closed incidents (slice 3); slow-changing, so cached for five minutes.
  // Every process affected or at risk across the open incidents right now (slice 5). Polled slowly while open.
  const status = useQuery({ queryKey: ['business-status', slug], queryFn: () => getBusinessStatus(slug), enabled: !!bp.processes, retry: 1, refetchInterval: 60_000 });
  const calibration = useQuery({ queryKey: ['process-calibration', slug], queryFn: () => getProcessCalibration(slug), enabled: !!bp.processes, retry: 1, staleTime: 5 * 60_000 });
  if (bp.isLoading) return <SkeletonLines count={3} />;
  if (bp.error) return <ApiErrorNotice error={bp.error} fallback="Could not load business processes." what="business processes" />;
  if (!bp.processes) return null; // feature off

  return (
    <div className="am-biz">
      {status.data && <BusinessStatusPanel status={status.data} linkFor={(id) => href.warroom(slug, id)} onLink={(e, to) => handleLinkClick(e, to)} />}
      <BusinessProcessesBody
      processes={bp.processes}
      technical={map.elements.map((e) => ({ id: e.id, title: e.title })).sort((a, b) => a.title.localeCompare(b.title))}
      slos={(slos.data ?? []).map((d) => ({ id: d.id, name: d.name })).sort((a, b) => a.name.localeCompare(b.name))}
      calibration={calibration.data ?? null}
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
        subscribe: bp.subscribe,
        unsubscribe: bp.unsubscribe,
      }}
      />
    </div>
  );
}
