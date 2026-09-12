// Dashboard.tsx — the org-wide home surface (specs/20260911-153730-org-
// signin-dashboard, T040, User Story 2).
//
// Three independently-stale-marked sub-views (FR-010) — incidents,
// postmortems, team — each with its own honest empty state distinct from a
// stale one (FR-004). Selecting an incident opens it as a live war room via
// `org.openIncident` (FR-005), reusing the org session directly rather than
// a `/j/<code>` ticket — see that verb's own doc comment in `protocol.ts`
// for why.
import { useState, type JSX } from 'react';

import { Card, Chip, SectionLabel, StatusDot, statusTone } from '@landfall/warroom-ui';
import type { DashboardSnapshot, IncidentSummary, MemberSummary, PostmortemSummary } from './daemon';

export interface DashboardProps {
  dashboard: DashboardSnapshot;
  onOpenIncident(incidentId: string): Promise<void>;
}

export function Dashboard({ dashboard, onOpenIncident }: DashboardProps): JSX.Element {
  return (
    <div className="edge-dashboard">
      <IncidentsSection incidents={dashboard.incidents} onOpenIncident={onOpenIncident} />
      <PostmortemsSection postmortems={dashboard.postmortems} />
      <TeamSection members={dashboard.members} />
    </div>
  );
}

function IncidentsSection({
  incidents,
  onOpenIncident,
}: {
  incidents: DashboardSnapshot['incidents'];
  onOpenIncident: (incidentId: string) => Promise<void>;
}): JSX.Element {
  return (
    <section>
      <SectionLabel>
        Incidents
        {incidents.stale ? <StaleChip /> : null}
      </SectionLabel>
      {/* FR-004: an honest empty state, distinct from stale. */}
      {incidents.value.length === 0 ? (
        <p className="edge-empty">
          {incidents.stale ? 'Could not reach your organization.' : 'No open or recent incidents.'}
        </p>
      ) : (
        incidents.value.map((incident) => (
          <IncidentRow key={incident.incidentId} incident={incident} onOpen={onOpenIncident} />
        ))
      )}
    </section>
  );
}

function IncidentRow({
  incident,
  onOpen,
}: {
  incident: IncidentSummary;
  onOpen: (incidentId: string) => Promise<void>;
}): JSX.Element {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const handleOpen = async (): Promise<void> => {
    setOpening(true);
    setError(undefined);
    try {
      await onOpen(incident.incidentId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That incident could not be opened.');
    } finally {
      setOpening(false);
    }
  };

  return (
    <Card>
      <div className="edge-dashboard__row">
        <StatusDot tone={statusTone(incident.status)} />
        <span className="edge-dashboard__title">{incident.title ?? `Incident ${incident.number}`}</span>
        {incident.severity ? <Chip tone="danger">{incident.severity}</Chip> : null}
        <button type="button" disabled={opening} onClick={() => void handleOpen()}>
          {opening ? 'Opening…' : 'Open'}
        </button>
      </div>
      {error ? (
        <p className="edge-org-session__error" role="status">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

function PostmortemsSection({ postmortems }: { postmortems: DashboardSnapshot['postmortems'] }): JSX.Element {
  return (
    <section>
      <SectionLabel>
        Postmortems
        {postmortems.stale ? <StaleChip /> : null}
      </SectionLabel>
      {postmortems.value.length === 0 ? (
        <p className="edge-empty">
          {postmortems.stale ? 'Could not reach your organization.' : 'No postmortems yet.'}
        </p>
      ) : (
        postmortems.value.map((p) => <PostmortemRow key={p.incidentId} postmortem={p} />)
      )}
    </section>
  );
}

function PostmortemRow({ postmortem }: { postmortem: PostmortemSummary }): JSX.Element {
  return (
    <Card>
      <div className="edge-dashboard__row">
        <span className="edge-dashboard__title">{postmortem.title ?? `Incident ${postmortem.number}`}</span>
        <Chip tone="neutral">{postmortem.postmortemStatus}</Chip>
      </div>
    </Card>
  );
}

function TeamSection({ members }: { members: DashboardSnapshot['members'] }): JSX.Element {
  return (
    <section>
      <SectionLabel>
        Team
        {members.stale ? <StaleChip /> : null}
      </SectionLabel>
      {members.value.length === 0 ? (
        <p className="edge-empty">{members.stale ? 'Could not reach your organization.' : 'No members found.'}</p>
      ) : (
        members.value.map((m) => <MemberRow key={m.userId} member={m} />)
      )}
    </section>
  );
}

function MemberRow({ member }: { member: MemberSummary }): JSX.Element {
  return (
    <div className="edge-presence">
      <span>{member.displayName}</span>
      <Chip tone="neutral">{member.role}</Chip>
    </div>
  );
}

/** Same warning tone `StaleBadge` (ConnectionState.tsx) uses — this is the
 * same concept (structurally distinct from empty), just per-section rather
 * than per-mirror-read. */
function StaleChip(): JSX.Element {
  return (
    <Chip tone="warning">
      Stale
    </Chip>
  );
}
