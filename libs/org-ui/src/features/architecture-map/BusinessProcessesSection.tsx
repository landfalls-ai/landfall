// BusinessProcessesSection — the "Business" tab of the Architecture page
// (specs/20261017-business-process-impact). Fetches through useBusinessProcesses and hands the pure
// BusinessProcessesBody what it needs; the technical elements offered for linking come from the same map
// the Map tab shows.
import React from 'react';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useArchitectureMap } from './useArchitectureMap';
import { useBusinessProcesses } from './useBusinessProcesses';
import { BusinessProcessesBody } from './BusinessProcessesBody';

export function BusinessProcessesSection({ slug, isAdmin }: { slug: string; isAdmin: boolean }): React.ReactElement | null {
  const bp = useBusinessProcesses(slug);
  const { map } = useArchitectureMap(slug);
  if (bp.isLoading) return <SkeletonLines count={3} />;
  if (bp.error) return <ApiErrorNotice error={bp.error} fallback="Could not load business processes." what="business processes" />;
  if (!bp.processes) return null; // feature off

  return (
    <BusinessProcessesBody
      processes={bp.processes}
      technical={map.elements.map((e) => ({ id: e.id, title: e.title })).sort((a, b) => a.title.localeCompare(b.title))}
      isAdmin={isAdmin}
      busy={bp.saving}
      handlers={{ create: bp.create, update: bp.update, confirm: bp.confirm, link: bp.link, confirmLink: bp.confirmLink, unlink: bp.unlink, importAnswers: bp.importAnswers }}
    />
  );
}
