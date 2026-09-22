// ChangeCard — feature 20260921-101054-war-room-chat-context (FR-030, T053/
// T055). The BODY of a `changes.observed` row: the caller (messageRenderers.tsx)
// wraps it in `AgentRow`, same shared anatomy as MemoryProposalCard/
// RelatedIncidentsCard (FR-032). Lists the window's merged PRs and commits to
// a mapped repository, each linked out; a `pending-confirmation` mapping
// offers "confirm mapping" until a `repo.mapping.confirmed` for the same
// repo/service shows up in the stream. No button for a read-only viewer
// (FR-034); the commit/PR links stay, since they are navigation, not a
// mutation.
import React from 'react';

export interface ChangeCommit {
  sha: string;
  message: string;
  author?: string;
  url: string;
  at?: string;
}

export interface ChangePull {
  number: number;
  title: string;
  author?: string;
  url: string;
  mergedAt?: string;
}

export type MappingStatus = 'confirmed' | 'pending-confirmation' | 'manual' | 'attached';

export interface RepoMappingConfirmedInfo {
  service?: string;
  owner: string;
  repo: string;
  displayName?: string;
}

export interface ConfirmMappingInput {
  /** Required on the wire (`RepoMappingConfirmedPayloadSchema.service`) —
   * a mapping is inherently service → repo. */
  service: string;
  owner: string;
  repo: string;
}

function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

function alreadyConfirmed(
  confirmations: readonly RepoMappingConfirmedInfo[] | undefined,
  owner: string,
  repo: string,
  service: string | undefined,
): RepoMappingConfirmedInfo | undefined {
  return confirmations?.find(
    (c) =>
      c.owner === owner && c.repo === repo && (!service || !c.service || c.service === service),
  );
}

export interface ChangeCardProps {
  owner: string;
  repo: string;
  service?: string;
  commits: ChangeCommit[];
  pulls: ChangePull[];
  mappingStatus: MappingStatus;
  /** Every `repo.mapping.confirmed` seen so far in the room. */
  confirmations?: readonly RepoMappingConfirmedInfo[];
  onConfirmMapping?: (input: ConfirmMappingInput) => void;
  /** FR-034: a read-only viewer sees the card and its links, never the
   * "confirm mapping" control. */
  readOnly?: boolean;
}

export function ChangeCard({
  owner,
  repo,
  service,
  commits,
  pulls,
  mappingStatus,
  confirmations,
  onConfirmMapping,
  readOnly,
}: ChangeCardProps): React.ReactElement {
  const confirmed = alreadyConfirmed(confirmations, owner, repo, service);
  // `RepoMappingConfirmedPayloadSchema.service` is REQUIRED on the wire (a
  // mapping is inherently service → repo) — the reactor that emits
  // `pending-confirmation` always carries a `service` alongside it in
  // practice (`repoRows` in `room-context.service.ts` drops any mapping
  // entry missing one), but this guard means a malformed payload never
  // offers a button that would fail the request rather than not appearing.
  const pending = mappingStatus === 'pending-confirmation' && !!service && !confirmed;
  const n = pulls.length;
  return (
    <div className="wr-card wr-card--change" data-testid="change-card">
      <div className="wr-headline">
        {n} {n === 1 ? 'merge' : 'merges'} to <span className="wr-mono">{owner}/{repo}</span> in
        the window
      </div>
      {pulls.length > 0 ? (
        <ul className="wr-card-change-list" data-testid="change-pulls">
          {pulls.map((pr) => (
            <li key={pr.number} className="wr-card-change-row">
              <a href={pr.url} target="_blank" rel="noopener noreferrer" className="wr-card-change-link">
                #{pr.number} {pr.title}
              </a>
              {pr.author ? <span className="wr-card-change-author"> · {pr.author}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {commits.length > 0 ? (
        <ul className="wr-card-change-list wr-card-change-list--commits" data-testid="change-commits">
          {commits.map((c) => (
            <li key={c.sha} className="wr-card-change-row">
              <a
                href={c.url}
                target="_blank"
                rel="noopener noreferrer"
                className="wr-card-change-link wr-mono"
              >
                {shortSha(c.sha)}
              </a>{' '}
              {c.message}
              {c.author ? <span className="wr-card-change-author"> · {c.author}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {confirmed ? (
        <div className="wr-card-mapping-status" data-testid="mapping-confirmed">
          mapping confirmed
        </div>
      ) : pending && !readOnly && onConfirmMapping && service ? (
        <button
          type="button"
          className="wr-card-btn wr-card-btn--accept"
          onClick={() => onConfirmMapping({ service, owner, repo })}
        >
          confirm mapping
        </button>
      ) : null}
    </div>
  );
}
