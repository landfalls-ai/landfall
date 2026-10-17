// jira-adapter.ts: Jira Cloud (specs/20261017-120818-jira-follow-ups, research R5,
// contracts/jira-mock.md). Capability `ticketing`: a work tracker, not a
// telemetry source, so nothing here reaches the agents' signal catalog.
//
// Two halves:
//  - `JiraIntegrationAdapter`, the connection: `verify` = GET /rest/api/3/myself
//    and the configured project, `validateReferences` = GET /project/{key}.
//  - `createJiraClient`, the client every real call goes through: create an issue
//    (Atlassian Document Format description, the follow-up label), find issues by
//    that label, and read an issue's status. It takes an injected fetch, which in
//    core-api is always the SSRF-guarded fetch (senior design review finding 10),
//    and it is the ONLY place a Jira token is used. Callers receive the client,
//    never the token.
//
// Auth is basic `email:api_token` (tokens are created at id.atlassian.com). The
// site URL must be an origin: no path, query or fragment, so the browse address
// Landfall derives from it (`<site>/browse/<key>`) is exactly the site the admin
// configured.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export interface JiraConnectionConfig {
  siteUrl: string;
  email: string;
  apiToken: string;
  projectKey: string;
  issueType: string;
  writeEnabled: boolean;
}

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;
export const JIRA_DEFAULT_ISSUE_TYPE = 'Task';

/** The site URL as an origin, or a reason it is not one. */
export function normaliseJiraSiteUrl(raw: unknown): { ok: true; siteUrl: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, reason: 'siteUrl required' };
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'siteUrl is not a valid URL' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'siteUrl must be https' };
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash || u.username || u.password) {
    return { ok: false, reason: 'siteUrl must be the site address only, with no path or query' };
  }
  return { ok: true, siteUrl: u.origin };
}

const truthy = (v: unknown): boolean => v === true || v === 'true';

/** Read a stored or submitted config into a typed one, or say what is wrong. */
export function readJiraConfig(config: IntegrationConfigValues): { ok: true; config: JiraConnectionConfig } | { ok: false; reason: string } {
  const site = normaliseJiraSiteUrl(config['siteUrl']);
  if (!site.ok) return site;
  const email = typeof config['email'] === 'string' ? config['email'].trim() : '';
  const apiToken = typeof config['apiToken'] === 'string' ? config['apiToken'] : '';
  const projectKey = typeof config['projectKey'] === 'string' ? config['projectKey'].trim() : '';
  if (!email) return { ok: false, reason: 'email required' };
  if (!apiToken) return { ok: false, reason: 'apiToken required' };
  if (!PROJECT_KEY_RE.test(projectKey)) return { ok: false, reason: 'projectKey must be a Jira project key, such as OPS' };
  const issueType = typeof config['issueType'] === 'string' && config['issueType'].trim() ? config['issueType'].trim() : JIRA_DEFAULT_ISSUE_TYPE;
  return { ok: true, config: { siteUrl: site.siteUrl, email, apiToken, projectKey, issueType, writeEnabled: truthy(config['writeEnabled']) } };
}

export type JiraStatusCategory = 'new' | 'indeterminate' | 'done';

export type JiraIssueStatusResult =
  | { ok: true; statusName: string; statusCategory: JiraStatusCategory }
  | { ok: false; httpStatus?: number; retryAfterSeconds?: number; error: string };

export interface JiraFoundIssue {
  key: string;
  statusName?: string;
  statusCategory?: JiraStatusCategory;
}

export interface JiraClient {
  createIssue(req: {
    projectKey: string;
    summary: string;
    paragraphs: string[];
    link?: { text: string; href: string };
    labels: string[];
  }): Promise<{ ok: true; key: string } | { ok: false; error: string }>;
  searchByLabel(label: string): Promise<{ ok: true; issues: JiraFoundIssue[] } | { ok: false; httpStatus?: number; error: string }>;
  getIssueStatus(issueKey: string): Promise<JiraIssueStatusResult>;
}

/** A minimal ADF document: one paragraph per block of text, the incident link
 * as a text node with a link mark. Plain text only: nothing the member wrote
 * is ever read as markup. */
export function toAdf(paragraphs: string[], link?: { text: string; href: string }): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }));
  if (link) {
    content.push({ type: 'paragraph', content: [{ type: 'text', text: link.text, marks: [{ type: 'link', attrs: { href: link.href } }] }] });
  }
  return { type: 'doc', version: 1, content };
}

const CATEGORIES = new Set<string>(['new', 'indeterminate', 'done']);

function readStatus(fields: unknown): { statusName?: string; statusCategory?: JiraStatusCategory } {
  const status = (fields as { status?: { name?: unknown; statusCategory?: { key?: unknown } } } | undefined)?.status;
  const name = typeof status?.name === 'string' ? status.name : undefined;
  const key = typeof status?.statusCategory?.key === 'string' ? status.statusCategory.key : undefined;
  return { ...(name ? { statusName: name } : {}), ...(key && CATEGORIES.has(key) ? { statusCategory: key as JiraStatusCategory } : {}) };
}

/** A Jira REST v3 client bound to one connection. */
export function createJiraClient(config: Pick<JiraConnectionConfig, 'siteUrl' | 'email' | 'apiToken' | 'issueType'>, fetchImpl: typeof fetch): JiraClient {
  const auth = `Basic ${Buffer.from(`${config.email}:${config.apiToken}`).toString('base64')}`;
  const headers = { authorization: auth, accept: 'application/json' };
  const url = (path: string) => `${config.siteUrl}${path}`;

  return {
    async createIssue(req) {
      try {
        const r = await fetchImpl(url('/rest/api/3/issue'), {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            fields: {
              project: { key: req.projectKey },
              summary: req.summary,
              issuetype: { name: config.issueType },
              description: toAdf(req.paragraphs, req.link),
              labels: req.labels,
            },
          }),
        });
        if (!r.ok) return { ok: false, error: `Jira HTTP ${r.status}` };
        const data = (await r.json().catch(() => ({}))) as { key?: unknown };
        const key = typeof data.key === 'string' ? data.key : '';
        if (!ISSUE_KEY_RE.test(key)) return { ok: false, error: 'Jira returned no issue key' };
        return { ok: true, key };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },

    async searchByLabel(label) {
      try {
        const jql = `labels="${label.replace(/"/g, '')}"`;
        const r = await fetchImpl(url(`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=status`), { headers });
        if (!r.ok) return { ok: false, httpStatus: r.status, error: `Jira HTTP ${r.status}` };
        const data = (await r.json().catch(() => ({}))) as { issues?: Array<{ key?: unknown; fields?: unknown }> };
        const issues = (data.issues ?? [])
          .filter((i) => typeof i.key === 'string' && ISSUE_KEY_RE.test(i.key))
          .map((i) => ({ key: i.key as string, ...readStatus(i.fields) }));
        return { ok: true, issues };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },

    async getIssueStatus(issueKey) {
      if (!ISSUE_KEY_RE.test(issueKey)) return { ok: false, error: 'not a Jira issue key' };
      try {
        const r = await fetchImpl(url(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=status`), { headers });
        if (!r.ok) {
          const retry = Number(r.headers?.get?.('retry-after'));
          return { ok: false, httpStatus: r.status, ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}), error: `Jira HTTP ${r.status}` };
        }
        const data = (await r.json().catch(() => ({}))) as { fields?: unknown };
        const s = readStatus(data.fields);
        if (!s.statusName || !s.statusCategory) return { ok: false, error: 'Jira returned no status' };
        return { ok: true, statusName: s.statusName, statusCategory: s.statusCategory };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
  };
}

export class JiraIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'jira';
  readonly name = 'Jira';
  readonly capabilities = ['ticketing'] as const;
  readonly docsPath = 'integrations/jira';
  readonly configSchema = {
    fields: [
      { key: 'siteUrl', label: 'Site address', type: 'url' as const, required: true, help: 'Your Jira Cloud address, such as https://acme.atlassian.net, with no path' },
      { key: 'email', label: 'Account email', type: 'text' as const, required: true, help: 'The Atlassian account the API token belongs to' },
      { key: 'apiToken', label: 'API token', type: 'secret' as const, required: true, help: 'Create one at id.atlassian.com, under Security, API tokens' },
      { key: 'projectKey', label: 'Project key', type: 'text' as const, required: true, help: 'Where follow-ups are created, such as OPS' },
      { key: 'issueType', label: 'Issue type', type: 'text' as const, required: false, help: 'Defaults to Task' },
      {
        key: 'writeEnabled',
        label: 'Allow creating issues',
        type: 'boolean' as const,
        required: false,
        help: 'Off by default. While off, Landfall only reads the status of issues already linked',
      },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const read = readJiraConfig(config);
    if (!read.ok) return { ok: false, status: 'failed', detail: read.reason };
    const c = read.config;
    const f = ctx.fetchImpl ?? globalThis.fetch;
    const headers = { authorization: `Basic ${Buffer.from(`${c.email}:${c.apiToken}`).toString('base64')}`, accept: 'application/json' };
    try {
      const me = await f(`${c.siteUrl}/rest/api/3/myself`, { headers });
      if (!me.ok) return { ok: false, status: 'failed', detail: `Jira refused the credential (HTTP ${me.status})` };
      const project = await f(`${c.siteUrl}/rest/api/3/project/${encodeURIComponent(c.projectKey)}`, { headers });
      if (project.status === 404) return { ok: false, status: 'failed', detail: `Jira project ${c.projectKey} was not found, or this account cannot see it` };
      if (!project.ok) return { ok: false, status: 'failed', detail: `Jira project check failed (HTTP ${project.status})` };
      return { ok: true, status: 'connected', detail: `connected to Jira, project ${c.projectKey}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  /** A genuine 404 on the project refuses the save; anything else (a network
   * failure, a 5xx) does not block it here, since `verify` runs before save
   * anyway (the `types.ts` contract for this hook). */
  async validateReferences(config: IntegrationConfigValues, ctx: VerifyContext): Promise<string | undefined> {
    const read = readJiraConfig(config);
    if (!read.ok) return read.reason;
    const c = read.config;
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`${c.siteUrl}/rest/api/3/project/${encodeURIComponent(c.projectKey)}`, {
        headers: { authorization: `Basic ${Buffer.from(`${c.email}:${c.apiToken}`).toString('base64')}`, accept: 'application/json' },
      });
      if (r.status === 404) return `Jira project ${c.projectKey} was not found, or this account cannot see it`;
      return undefined;
    } catch {
      return undefined;
    }
  }
}
