// ClusterInvolvedCard: specs/20261003-020000-k8s-cluster-agent (task S9). The BODY of a
// `cluster.involved` row: a Kubernetes cluster is part of this investigation, so agents in
// the room can query it (and only it, of the organization's clusters) for this incident.
//
// "Cluster prod-eu is part of this investigation" when a person added it; "may be involved"
// with the matched objects when the cluster's agent matched a hint the server offered
// (milestone 2). A Remove control takes it out (`cluster.uninvolved`, a person's call); once
// a later `cluster.uninvolved` for the same connection exists, the card says it was removed
// and offers nothing. Read-only rooms (no `onRemove`) show the text alone.
import React, { useState } from 'react';
import { Button } from '../../ds/Button';

export interface ClusterInvolvedPayload {
  connectionId?: string;
  /** `mysql` for a MySQL agent's databases; absent for a Kubernetes cluster. */
  integrationId?: string;
  cluster?: string;
  reason?: 'person' | 'match' | 'trigger' | string;
  matches?: Array<{ hint?: { kind?: string; value?: string }; kind?: string; namespace?: string; name?: string }>;
  displayName?: string;
}

export interface ClusterInvolvedCardProps {
  payload: ClusterInvolvedPayload;
  /** Who took it out, when a later `cluster.uninvolved` did. */
  removedBy?: string | null;
  removed?: boolean;
  /** The row around the card already names who added it, so the card does not repeat it. */
  attributed?: boolean;
  /** Absent for a read-only viewer or a closed incident. */
  onRemove?: (connectionId: string, integrationId?: string) => Promise<unknown> | void;
}

/** The card's headline. Exported for the tests. */
export function clusterHeadline(payload: ClusterInvolvedPayload): string {
  const mysql = payload.integrationId === 'mysql';
  const name = payload.cluster || payload.connectionId || (mysql ? 'A MySQL agent' : 'A cluster');
  const what = mysql ? `MySQL ${name}` : `Cluster ${name}`;
  return payload.reason === 'match' ? `${what} may be involved` : `${what} is part of this investigation`;
}

function matchLine(m: NonNullable<ClusterInvolvedPayload['matches']>[number]): string {
  const object = [m.kind, [m.namespace, m.name].filter(Boolean).join('/')].filter(Boolean).join(' ');
  return m.hint?.value ? `${object} matches ${m.hint.value}` : object;
}

export function ClusterInvolvedCard({ payload, removed, removedBy, attributed, onRemove }: ClusterInvolvedCardProps): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = (Array.isArray(payload.matches) ? payload.matches : []).slice(0, 5);
  const why =
    payload.reason === 'person'
      ? attributed
        ? null
        : payload.displayName
        ? `Added by ${payload.displayName}.`
        : 'Added by a person in the room.'
      : payload.reason === 'trigger'
        ? 'The alert that opened this room names it.'
        : null;
  const connectionId = payload.connectionId;
  return (
    <div className="wr-card wr-card--cluster" data-testid="cluster-involved-card">
      <div className="wr-headline">{clusterHeadline(payload)}</div>
      {matches.length > 0 && (
        <ul className="wr-card-cluster-list">
          {matches.map((m, i) => (
            <li key={i}>{matchLine(m)}</li>
          ))}
        </ul>
      )}
      {why && <div className="wr-card-cluster-meta">{why}</div>}
      <div className="wr-card-cluster-meta">
        {payload.integrationId === 'mysql'
          ? 'Agents in this room can read its databases for this incident only, through a fixed list of read-only queries. Never a table row.'
          : 'Agents in this room can read it for this incident only, through a fixed list of read-only queries.'}
      </div>
      {removed ? (
        <div className="wr-card-cluster-meta" data-testid="cluster-involved-removed">
          Removed{removedBy ? ` by ${removedBy}` : ''}. Agents can no longer read {payload.integrationId === 'mysql' ? 'its databases' : 'it'} here.
        </div>
      ) : (
        onRemove &&
        connectionId && (
          <div className="wr-card-cluster-actions">
            <Button
              variant="outline"
              small
              disabled={pending}
              onClick={() => {
                setPending(true);
                setError(null);
                Promise.resolve(onRemove(connectionId, payload.integrationId))
                  .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not remove the cluster'))
                  .finally(() => setPending(false));
              }}
            >
              {pending ? 'Removing…' : 'Remove from investigation'}
            </Button>
            {error && (
              <span className="wr-card-cluster-meta" role="alert">
                {error}
              </span>
            )}
          </div>
        )
      )}
    </div>
  );
}
