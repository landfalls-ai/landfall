// PracticeDemoButton: the Demo sandbox's one entry point, on the Incidents
// page (specs/20261002-124029-practice-rooms, FR-001/FR-006; operator
// revision 4: "it should be somewhere in the incident tab, the ability to
// click on demo"). The side menu has no Demo destination.
//
// It asks `status` once per page view. When the feature is off for this
// organization, or the call fails, it renders nothing at all, so an
// organization without the demo sees no trace of it (FR-030). `status` is a
// 200 either way, so the question itself is quiet (review finding 12).
//
// A viewer is offered neither answer: starting a run is a write the server
// refuses for them, so the status is not even read (landfalls-ai/landfall#2408).
//
// The Incidents page asks for this twice: for its header (`placement:
// 'header'`, the quiet "Demo" button, which also owns the catalog dialog) and
// for its empty state (`placement: 'empty'`, a sentence that points at the
// same catalog). Both share one status read and one open/closed state.
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, StatusDot } from '@landfall/warroom-ui';
import { useMyRole } from '../../app/useMyRole';
import { getPracticeStatus, type PracticeStatus, type RunView } from './api';
import { orgIncidentsKey, practiceStatusKey } from './keys';
import { PracticeCatalogDialog } from './PracticeCatalogDialog';
import { useDemoParam } from './useDemoParam';
import './practice.css';

export function PracticeDemoButton({
  slug,
  placement = 'header',
}: {
  slug: string;
  placement?: 'header' | 'empty';
}): React.ReactElement | null {
  const queryClient = useQueryClient();
  const role = useMyRole(slug);
  const statusQuery = useQuery({
    queryKey: practiceStatusKey(slug),
    queryFn: () => getPracticeStatus(slug),
    enabled: !role.isReadOnly,
    // Once per page view: no polling, no retry, no refetch on focus.
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const demo = useDemoParam();

  const status = statusQuery.data;
  if (role.isReadOnly || !status || !status.enabled) return null;
  const current = status.current;

  const onRunChange = (run: RunView | null): void => {
    const next: PracticeStatus = { enabled: true, current: run };
    queryClient.setQueryData(practiceStatusKey(slug), next);
    if (run === null) void queryClient.invalidateQueries({ queryKey: orgIncidentsKey(slug) });
  };

  if (placement === 'empty') {
    return (
      <div className="pr-empty" data-testid="practice-empty-prompt">
        <p>
          New here? Run a demo: a simulated incident on a sandbox that belongs to your team, in a real room, with
          colleagues. Nothing real can break.
        </p>
        <Button variant="outline" onClick={demo.show} aria-haspopup="dialog">
          See the demo scenarios
        </Button>
      </div>
    );
  }

  return (
    <>
      <Button
        variant="outline"
        onClick={demo.show}
        aria-haspopup="dialog"
        data-testid="practice-demo-button"
        title={current ? 'A demo is in progress in your organization' : 'Try Landfall on a simulated incident'}
      >
        {current ? (
          <>
            <StatusDot tone="success" pulse />
            Demo in progress
          </>
        ) : (
          'Demo'
        )}
      </Button>
      {demo.open && (
        <PracticeCatalogDialog slug={slug} current={current} onClose={demo.hide} onRunChange={onRunChange} />
      )}
    </>
  );
}
