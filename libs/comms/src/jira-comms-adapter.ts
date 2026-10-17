// jira-comms-adapter.ts: the Jira CommsAdapter (specs/20261017-120818-jira-follow-ups,
// research R4, template `pagerduty-comms-adapter.ts`).
//
// Creating a Jira issue is a comms message like any other: drafted, approved by
// the member who clicked (a REAL per-message human approval; `canSend` refuses a
// rule approval and `CommsService.approve` a standing one, both through
// `isHumanOnlyChannel`), and sent through `CommsService.send`, which dispatches
// here.
//
// REGISTERED UNCONDITIONALLY, as PagerDuty is: it always claims a `jira:`
// channel, so the dry-run simulation adapter never answers one with a
// success-shaped "simulated". Not configured, writes off or the platform switch
// off are each an explicit failure.
//
// Dependency inversion, as every comms adapter: this module never imports
// @landfall/integrations and never sees a credential (senior design review
// finding 10). It receives the tenant's resolved access, which carries a client
// already bound to the token and built on the SSRF-guarded fetch, plus the
// project the organization configured, which it re-checks against the channel.
import { isJiraProjectKey, parseJiraIssueBody, parseJiraTarget } from './jira-target';
import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

export interface JiraCreateIssueRequest {
  projectKey: string;
  summary: string;
  paragraphs: string[];
  link?: { text: string; href: string };
  labels: string[];
}

export type JiraCreateIssueResult = { ok: true; key: string } | { ok: false; error: string };

/** The tenant's Jira write client: SERVER-SIDE ONLY, bound to its credential. */
export interface JiraWriteClient {
  createIssue(req: JiraCreateIssueRequest): Promise<JiraCreateIssueResult>;
}

export type JiraWriteAccess =
  | { ok: true; client: JiraWriteClient; projectKey: string; siteUrl: string }
  | { ok: false; reason: 'not-configured' | 'writes-disabled' | 'push-disabled' };

export type JiraWriteAccessResolver = (tenantId: string) => Promise<JiraWriteAccess>;

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;

const REFUSALS: Record<Exclude<JiraWriteAccess, { ok: true }>['reason'], string> = {
  'not-configured': 'jira not configured for tenant',
  'writes-disabled': 'jira writes not enabled for this tenant',
  'push-disabled': 'jira pushes are switched off for this platform',
};

export class JiraCommsAdapter implements CommsAdapter {
  readonly id = 'jira';

  constructor(private readonly resolveAccess: JiraWriteAccessResolver) {}

  channelKinds(): string[] {
    return ['jira'];
  }

  supports(channel: string): boolean {
    return channel.startsWith('jira:');
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    let target;
    try {
      target = parseJiraTarget(msg.channel);
    } catch (e) {
      return { ok: false, simulated: false, error: (e as Error).message };
    }
    const access = await this.resolveAccess(ctx.tenantId);
    if (!access.ok) return { ok: false, simulated: false, error: REFUSALS[access.reason] };
    // Re-checked here as well as at draft time (review finding 1): the project
    // the organization configured NOW, not whatever the message names.
    if (!isJiraProjectKey(access.projectKey) || target.projectKey !== access.projectKey) {
      return { ok: false, simulated: false, error: 'channel does not address the configured jira project' };
    }
    const content = parseJiraIssueBody(msg.body);
    try {
      const result = await access.client.createIssue({
        projectKey: target.projectKey,
        summary: content.summary,
        paragraphs: content.paragraphs,
        ...(content.link ? { link: content.link } : {}),
        labels: [`landfall-fu-${target.followUpId}`],
      });
      if (!result.ok) return { ok: false, simulated: false, error: result.error.slice(0, 200) || 'jira rejected the issue' };
      if (!ISSUE_KEY_RE.test(result.key)) return { ok: false, simulated: false, error: 'jira returned an unexpected issue key' };
      // The key only: the browse address is always derived from the configured
      // site, never taken from a response (review finding 2).
      return { ok: true, simulated: false, output: JSON.stringify({ key: result.key }) };
    } catch (e) {
      // Never a provider's raw response body in a timeline event.
      return { ok: false, simulated: false, error: `jira error: ${(e as Error).message.slice(0, 200)}` };
    }
  }
}
