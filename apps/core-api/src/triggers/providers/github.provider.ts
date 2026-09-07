// providers/github.provider.ts — the GitHub App webhook `TriggerProvider`
// (pluggable-core US4). `githubAlertSeverity`, `redactSecretScanningPayload`
// and `normalizeGithubTrigger` are moved verbatim out of `../normalize.ts`
// (feature 20260818, US6); the severity arm is the `github` branch of
// `../resolve.ts`'s `resolveSeverity`; the auth shape and cap are
// `../github-webhook-signature.guard.ts`'s and `../github-body-limit.ts`'s.

import { UnprocessableEntityException } from '@nestjs/common';
import {
  GITHUB_SIGNATURE_HEADER,
  githubSeverity,
  type NormalizedTrigger,
  type Severity,
  type TriggerNormalizeContext,
  type TriggerProvider,
} from '@landfall/triggers';
import type { GithubTriggerEventType } from '../github-webhook.types';
import { asRecord, resolveEntityFromHints, str, toTimelineSeverity } from './shared';

/**
 * 1 MB — GitHub webhook payloads run larger than PagerDuty's (a `pull_request`
 * event embeds a full PR body), but the events this feature actually routes
 * (alerts, workflow runs) are small. See `../github-body-limit.ts`.
 */
export const GITHUB_MAX_BODY_BYTES = 1024 * 1024;

/** GitHub's own alert-severity vocabulary lives at different paths per event
 * type — read defensively, nothing is assumed present (this sits behind a
 * public, HMAC-verified-but-otherwise-untrusted-shape endpoint, same posture
 * `normalizeOpsgenie`'s own comment documents). */
function githubAlertSeverity(body: Record<string, unknown>, eventType: GithubTriggerEventType): string | undefined {
  const alert = asRecord(body.alert);
  if (eventType === 'code_scanning_alert') {
    const rule = asRecord(alert.rule);
    return str(rule, 'security_severity_level') ?? str(rule, 'severity');
  }
  if (eventType === 'dependabot_alert') {
    const advisory = asRecord(alert.security_advisory);
    return str(advisory, 'severity');
  }
  // secret_scanning_alert carries no native severity field at all — a leaked
  // secret is inherently high-severity regardless (githubSeverity's fixed
  // floor for workflow_run failures does the same thing for the same reason:
  // some GitHub event shapes just don't carry a graded signal).
  return eventType === 'secret_scanning_alert' ? 'critical' : undefined;
}

/**
 * Redacts a `secret_scanning_alert` payload before it becomes `rawPayload` on
 * `incident.triggered` — which lands on an incident timeline every room
 * participant (including guests) can read (research D6/W1, spec FR-023).
 * Retains the secret TYPE, the repo, and the alert URL (enough for a human to
 * go act on it in GitHub); drops everything that could describe WHERE the
 * secret was found — GitHub's `alert.locations_url` and any location detail
 * a future payload shape might add. Structurally conservative: an allow-list
 * of fields to KEEP, not a deny-list of fields to strip, so a GitHub payload
 * shape neither this function nor its author anticipated is redacted by
 * default rather than accidentally let through.
 */
function redactSecretScanningPayload(body: Record<string, unknown>): Record<string, unknown> {
  const alert = asRecord(body.alert);
  const repository = asRecord(body.repository);
  return {
    action: body.action,
    alert: {
      number: alert.number,
      html_url: alert.html_url,
      state: alert.state,
      secret_type: alert.secret_type,
      secret_type_display_name: alert.secret_type_display_name,
      created_at: alert.created_at,
      updated_at: alert.updated_at,
      // Deliberately NOT included: locations_url, resolution_comment, or any
      // other field that could describe where the secret is or was.
    },
    repository: { full_name: repository.full_name },
  };
}

/**
 * A verified GitHub webhook delivery (one of the four curated trigger event
 * types) → the gateway's {@link NormalizedTrigger} (feature 20260818, US6).
 *
 * Same second-hop shape as `normalizePagerDutyTrigger`: everything judgemental
 * (severity vocabulary translation) lives in `@landfall/triggers`'s
 * `githubSeverity`, fixture-tested there; this only re-expresses the delivery
 * in the shape `resolveTrigger`/`TriggersService.ingest` already consume, so a
 * GitHub-originated incident opens through the SAME path as every other
 * trigger source.
 *
 * `entityService` is resolved by the CALLER (`github-webhook.controller.ts`,
 * from the connection's `repoMappings`) rather than here, because that
 * resolution needs the connection's stored config — an I/O-shaped read this
 * function stays free of, matching every other normalizer being pure.
 * `entityHints: ['service:<name>']` is exactly what `resolveEntity` already
 * looks for (the same convention `normalizePagerDutyTrigger` uses), so no
 * resolution rule had to learn about GitHub. Absent a mapping, the raw
 * `owner/repo` is used instead — still informative, just not pre-linked to a
 * named service.
 */
export function normalizeGithubTrigger(
  eventType: GithubTriggerEventType,
  body: Record<string, unknown>,
  entityService: string | undefined,
): NormalizedTrigger {
  const repository = asRecord(body.repository);
  const repoFullName = str(repository, 'full_name') ?? 'unknown/unknown';
  const now = new Date().toISOString();

  if (eventType === 'workflow_run_failed') {
    const run = asRecord(body.workflow_run);
    const name = str(run, 'name') ?? 'workflow';
    return {
      source: 'github',
      title: `${repoFullName}: deploy-critical workflow "${name}" failed`,
      occurredAt: str(run, 'updated_at') ?? now,
      entityHints: entityService ? [`service:${entityService}`] : [`service:${repoFullName}`],
      severityHints: {}, // githubSeverity's fixed workflow_run floor — no native priority to carry
      rawSummary: `${repoFullName}: "${name}" (${str(run, 'html_url') ?? 'no url'})`,
      rawPayload: body,
    };
  }

  const alert = asRecord(body.alert);
  const severity = githubAlertSeverity(body, eventType);
  const label =
    eventType === 'code_scanning_alert'
      ? 'code scanning alert'
      : eventType === 'secret_scanning_alert'
        ? 'secret scanning alert'
        : 'Dependabot alert';

  return {
    source: 'github',
    title: `${repoFullName}: ${label}${severity ? ` (${severity})` : ''}`,
    occurredAt: str(alert, 'created_at') ?? now,
    entityHints: entityService ? [`service:${entityService}`] : [`service:${repoFullName}`],
    severityHints: severity ? { priority: severity } : {},
    rawSummary: `${repoFullName}: ${label} #${str(alert, 'number') ?? '?'} (${str(alert, 'html_url') ?? 'no url'})`,
    rawPayload: eventType === 'secret_scanning_alert' ? redactSecretScanningPayload(body) : body,
  };
}

const CURATED_EVENT_TYPES: ReadonlySet<string> = new Set<GithubTriggerEventType>([
  'code_scanning_alert',
  'secret_scanning_alert',
  'dependabot_alert',
  'workflow_run_failed',
]);

/**
 * Which curated trigger type a body is, from its SHAPE alone — used only when
 * the caller did not say (the generic route). The controller's own routing
 * (`enabledEventTypes`, deploy-critical workflows, `created`/`reopened` only)
 * is the tenant's curation and stays in `../github-webhook.controller.ts`;
 * this is just "what kind of thing is this body".
 */
export function githubEventTypeFromBody(
  body: Record<string, unknown>,
  context?: TriggerNormalizeContext,
): GithubTriggerEventType | undefined {
  const declared = context?.eventType;
  if (declared && CURATED_EVENT_TYPES.has(declared)) return declared as GithubTriggerEventType;
  if (declared === 'workflow_run') return 'workflow_run_failed';
  const header = context?.headers?.['x-github-event'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  if (fromHeader && CURATED_EVENT_TYPES.has(fromHeader)) return fromHeader as GithubTriggerEventType;
  if (fromHeader === 'workflow_run') return 'workflow_run_failed';

  if (asRecord(body.workflow_run)['id'] !== undefined) return 'workflow_run_failed';
  const alert = asRecord(body.alert);
  if (alert['rule'] !== undefined) return 'code_scanning_alert';
  if (alert['secret_type'] !== undefined) return 'secret_scanning_alert';
  if (alert['security_advisory'] !== undefined) return 'dependabot_alert';
  return undefined;
}

export function githubTriggerSeverity(trigger: NormalizedTrigger): Severity {
  return toTimelineSeverity(githubSeverity(trigger.severityHints.priority));
}

export const githubProvider: TriggerProvider = {
  id: 'github',
  auth: {
    mode: 'hmac-sha256',
    // ONE platform-wide secret: a GitHub App has exactly one webhook URL and
    // one webhook secret (`AppConfigService.githubApp.webhookSecret`). The
    // tenant is discovered from the verified body's `installation.id`.
    secretRef: 'platform:githubApp.webhookSecret',
    signatureHeader: GITHUB_SIGNATURE_HEADER,
    scheme: 'github-sha256',
    tenantFrom: 'github-installation',
  },
  maxBodyBytes: GITHUB_MAX_BODY_BYTES,
  detects: (body) => {
    const record = asRecord(body);
    return typeof asRecord(record.repository)['full_name'] === 'string' && githubEventTypeFromBody(record) !== undefined;
  },
  normalize: (body, _receivedAt, context) => {
    const record = asRecord(body);
    const eventType = githubEventTypeFromBody(record, context);
    if (!eventType) {
      throw new UnprocessableEntityException('Unrecognized GitHub delivery: not one of the curated trigger event types');
    }
    return normalizeGithubTrigger(eventType, record, context?.entityService);
  },
  resolveEntity: resolveEntityFromHints,
  severity: githubTriggerSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: false, formBody: false, urlSlug: false }),
};
