// followUps.ts — feature 20261017-120818-jira-follow-ups (contracts/http.md).
// Browser-side mirror of the server's FollowUpView, candidate and list shapes
// (this lib cannot import `@landfall/contracts`). `ownerUserId` is sent to
// pick an owner and is never rendered; people see `ownerName`.
import { fetchJson, fetchVoid, incidentPath, orgPath } from '@landfall/warroom-ui';

export type FollowUpStatus = 'open' | 'in-progress' | 'done' | 'dropped';
export type FollowUpSourceKind = 'manual' | 'suggestion' | 'improvement';

export interface FollowUpView {
  followUpId: string;
  description: string;
  ownerName?: string;
  ownerUserId?: string;
  status: FollowUpStatus;
  source: { kind: FollowUpSourceKind; ref?: string };
  createdAt: string;
  createdBy: string;
  link?: { system: 'jira'; issueKey: string; issueUrl: string; linkedBy: string };
  external?: {
    statusName: string;
    statusCategory: 'new' | 'indeterminate' | 'done';
    checkedAt: string;
    unavailable?: 'not-found' | 'forbidden' | 'unauthorized';
  };
  history: Array<{ seq: number; at: string; by: string; change: string }>;
}

export interface FollowUpCandidate {
  candidateKey: string;
  text: string;
  source: { kind: 'suggestion' | 'improvement'; ref: string };
}

export type PushBlockedReason = 'not-connected' | 'write-disabled' | 'practice-room';

export interface FollowUpsList {
  followUps: FollowUpView[];
  candidates: FollowUpCandidate[];
  jira: { connected: boolean; writeEnabled: boolean; projectKey?: string };
  pushAllowed: boolean;
  pushBlockedReason?: PushBlockedReason;
}

export interface CreateFollowUpInput {
  description: string;
  ownerUserId?: string;
  source?: { kind: FollowUpSourceKind; ref?: string };
}

export interface UpdateFollowUpInput {
  description?: string;
  ownerUserId?: string;
  status?: FollowUpStatus;
}

export type PushToJiraResult = { status: 'linked'; issueKey: string; issueUrl: string } | { status: 'in-progress' };

export interface OrgMember {
  userId: string;
  displayName: string;
  role: string;
}

const base = (slug: string, incident: string): string => `${incidentPath(slug, incident)}/follow-ups`;

export async function listFollowUps(slug: string, incident: string): Promise<FollowUpsList> {
  return fetchJson(base(slug, incident));
}

export async function createFollowUp(slug: string, incident: string, input: CreateFollowUpInput): Promise<FollowUpView> {
  return fetchJson(base(slug, incident), { method: 'POST', body: input });
}

export async function updateFollowUp(
  slug: string,
  incident: string,
  followUpId: string,
  patch: UpdateFollowUpInput,
): Promise<FollowUpView> {
  return fetchJson(`${base(slug, incident)}/${encodeURIComponent(followUpId)}`, { method: 'PATCH', body: patch });
}

export async function dismissCandidate(slug: string, incident: string, candidateKey: string): Promise<void> {
  return fetchVoid(`${base(slug, incident)}/candidates/${encodeURIComponent(candidateKey)}/dismiss`, { method: 'POST' });
}

export async function pushToJira(slug: string, incident: string, followUpId: string): Promise<PushToJiraResult> {
  return fetchJson(`${base(slug, incident)}/${encodeURIComponent(followUpId)}/jira`, { method: 'POST' });
}

export async function listMembers(slug: string): Promise<OrgMember[]> {
  const res = await fetchJson<{ items: OrgMember[] }>(`${orgPath(slug)}/members`);
  return res.items;
}
