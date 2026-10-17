// jira-target.ts: the comms channel that selects JiraCommsAdapter and carries the
// write VERB, the project and the follow-up (specs/20261017-120818-jira-follow-ups,
// research R4). Modelled on `paging-target.ts`: the channel is part of
// `versionOf(channel, body, actions)`'s hash and of every drafted/sent payload,
// so a member's approval binds the verb, the project AND the follow-up it was
// given for, with no change to `OutboundEnvelope`.
//
//   jira:create:<PROJECTKEY>:<followUpId>
//
// `create` is the only verb. Landfall never changes an issue after creating it
// (FR-014): no comment, transition or edit verb exists here, so no message can
// ever ask for one.
//
// Also here: the issue body format. The member approves one plain-text body;
// the adapter reads the summary, the description paragraphs and the incident
// link back out of exactly what was approved.

export interface JiraTarget {
  action: 'create';
  projectKey: string;
  followUpId: string;
}

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const FOLLOW_UP_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNEL_RE = /^jira:([a-z]+):([^:]+):([^:]+)$/;

/** Is this channel addressed at Jira at all (well-formed or not)? */
export function isJiraChannel(channel: string): boolean {
  return channel.startsWith('jira:');
}

export function isJiraProjectKey(key: string): boolean {
  return PROJECT_KEY_RE.test(key);
}

export function encodeJiraTarget(target: JiraTarget): string {
  assertValid(target.action, target.projectKey, target.followUpId);
  return `jira:${target.action}:${target.projectKey}:${target.followUpId}`;
}

export function parseJiraTarget(channel: string): JiraTarget {
  const m = CHANNEL_RE.exec(channel);
  if (!m) throw new Error(`jira-target: not a valid jira channel: ${channel}`);
  const [, action, projectKey, followUpId] = m;
  assertValid(action, projectKey, followUpId);
  return { action: 'create', projectKey, followUpId };
}

function assertValid(action: string, projectKey: string, followUpId: string): void {
  if (action !== 'create') throw new Error(`jira-target: "${action}" is not a jira verb (only create)`);
  if (!PROJECT_KEY_RE.test(projectKey)) throw new Error('jira-target: project key must be upper-case letters, digits or _');
  if (!FOLLOW_UP_ID_RE.test(followUpId)) throw new Error('jira-target: follow-up id must be a uuid');
}

/** The longest summary Jira accepts. */
export const JIRA_SUMMARY_MAX = 255;

export interface JiraIssueBodyInput {
  description: string;
  ownerName?: string;
  incidentLabel: string;
  incidentUrl: string;
}

export interface JiraIssueContent {
  summary: string;
  paragraphs: string[];
  link?: { text: string; href: string };
}

/**
 * The plain-text body of a `jira:create` message: line 1 is the summary (the
 * description's first line, at most 255 characters), then the full description,
 * the owner line, and the incident line followed by its address on the last
 * line. No internal identifier appears except inside that address (FR-010).
 */
export function formatJiraIssueBody(input: JiraIssueBodyInput): string {
  const firstLine = input.description.split('\n')[0].trim();
  const summary = firstLine.length > JIRA_SUMMARY_MAX ? `${firstLine.slice(0, JIRA_SUMMARY_MAX - 3)}...` : firstLine;
  const lines = [summary, '', input.description];
  if (input.ownerName) lines.push('', `Owner: ${input.ownerName}`);
  lines.push('', `Incident: ${input.incidentLabel}`, input.incidentUrl);
  return lines.join('\n');
}

/** Read a body back into its parts. Tolerant: a body that is not in the
 * format still yields a summary (line 1) and paragraphs. */
export function parseJiraIssueBody(body: string): JiraIssueContent {
  const lines = body.split('\n');
  const summary = (lines[0] ?? '').trim().slice(0, JIRA_SUMMARY_MAX) || 'Follow-up';
  let rest = lines.slice(1);
  let link: JiraIssueContent['link'];
  const last = rest[rest.length - 1]?.trim() ?? '';
  const beforeLast = rest[rest.length - 2]?.trim() ?? '';
  if (/^https?:\/\/\S+$/.test(last) && beforeLast.startsWith('Incident: ')) {
    link = { text: beforeLast, href: last };
    rest = rest.slice(0, -2);
  }
  const paragraphs = rest
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return { summary, paragraphs, ...(link ? { link } : {}) };
}
