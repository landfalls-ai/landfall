// Trigger normalization (feature 002, T015).
//
// Parses the accepted trigger shapes — a Datadog webhook, a CloudWatch alarm
// (SNS) payload, a Coralogix outbound webhook (story #412, task #413), a Buzz
// workflow `call_webhook` body (20260905-104436-buzz-acp-integration), and a
// manual trigger — into a single {@link NormalizedTrigger}. Automated payloads
// that match no known shape are rejected with 422 (no partial incident is
// created, per trigger-api.yaml).

import { UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { ManualTrigger } from '@landfall/contracts';
import { normalizePagerDuty, type PdWebhookEvent } from '@landfall/triggers';
// 20260906-204144-data-source-sdk: the protocol's own trigger payload schema, so the ingest
// door and the published contract cannot disagree about what a remote source may send.
import { SourceTriggerPayloadSchema, type SourceTriggerPayload } from '@landfall/signals';
import type { GithubTriggerEventType } from './github-webhook.types';
import type {
  NormalizedOpsgenieAction,
  NormalizedTrigger,
} from './triggers.types';

/** Reads a string field from an unknown record, or `undefined`. */
function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' ? v : undefined;
}

/** Narrows an unknown value to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Normalize an automated ingest payload (CloudWatch alarm, Datadog webhook,
 * Coralogix outbound webhook, Sentry issue-alert webhook, or a remote source's
 * `SourceTriggerPayload`). The shape is discriminated structurally; an
 * unrecognized payload throws 422.
 *
 * ORDER IS PART OF THE CONTRACT. The Coralogix branch is checked after the two
 * that existed before it, the Sentry branch after Coralogix, and the remote
 * source branch (20260906-204144-data-source-sdk) LAST of all — each new
 * branch's discriminator is deliberately the narrowest of the ones before it
 * (see {@link isCoralogixWebhook}, {@link isSentryWebhook},
 * {@link isRemoteSourceTrigger}, whose `landfallSource: 'remote'` literal no
 * provider payload carries). Both facts serve the same requirement — that
 * adding a branch cannot change what the earlier ones accept. A looser check
 * placed earlier could swallow a body that happens to carry an overlapping
 * field name, which would be a silent mis-attribution rather than a visible
 * failure: the incident would still open, just stamped with the wrong source
 * and the wrong severity basis.
 */
export function normalizeAutomated(payload: unknown): NormalizedTrigger {
  const body = asRecord(payload);

  if (isCloudWatchAlarm(body)) {
    return normalizeCloudWatch(body);
  }
  if (isDatadogWebhook(body)) {
    return normalizeDatadog(body);
  }
  if (isCoralogixWebhook(body)) {
    return normalizeCoralogix(body);
  }
  if (isSentryWebhook(body)) {
    return normalizeSentry(body);
  }
  if (isRemoteSourceTrigger(body)) {
    return normalizeRemoteSource(body);
  }
  throw new UnprocessableEntityException(
    'Unrecognized trigger payload: expected a Datadog webhook, CloudWatch alarm, Coralogix alert, Sentry issue alert, or a remote source trigger (landfallSource: "remote")',
  );
}

/**
 * A verified PagerDuty Webhooks v3 event → the gateway's {@link
 * NormalizedTrigger} (story #206, task #238).
 *
 * This is the SECOND hop of the mapping and it is deliberately dumb: everything
 * judgemental (which field means severity, what the entity is called) already
 * happened in the pure `@landfall/triggers` normalizer, which is the one that is
 * fixture-tested. All this does is re-express the canonical trigger in the shape
 * `resolveTrigger`/`TriggersService.ingest` already consume, so a PagerDuty page
 * seeds an incident through the SAME path as every other trigger rather than
 * growing a second way to open a room.
 *
 * Note the `entityHints` form: `service:<name>` is exactly what `resolveEntity`
 * already looks for, so no resolution rule had to learn about PagerDuty.
 */
export function normalizePagerDutyTrigger(event: PdWebhookEvent): NormalizedTrigger {
  const canonical = normalizePagerDuty(event, new Date().toISOString());
  const { data } = event;
  const service = data.serviceSummary ?? data.serviceId;
  return {
    source: 'pagerduty',
    title: canonical.title,
    occurredAt: event.occurredAt || new Date().toISOString(),
    entityHints: service ? [`service:${service}`] : [],
    severityHints: {
      ...(data.priority ? { priority: data.priority } : {}),
      ...(data.urgency ? { state: data.urgency } : {}),
    },
    rawSummary: data.escalationPolicySummary
      ? `${canonical.title} (escalation policy: ${data.escalationPolicySummary})`
      : canonical.title,
    rawPayload: canonical.raw,
  };
}

// --- GitHub (feature 20260818, US6) ------------------------------------------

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
 * function stays free of, matching every other normalizer in this file being
 * pure. `entityHints: ['service:<name>']` is exactly what `resolveEntity`
 * already looks for (the same convention `normalizePagerDutyTrigger` uses), so
 * no resolution rule had to learn about GitHub. Absent a mapping, the raw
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

// --- Opsgenie ---------------------------------------------------------------

/**
 * An Opsgenie action webhook payload → {@link NormalizedOpsgenieAction}
 * (story #207, task #383).
 *
 * "MAP, NEVER INTERPRET" — the same convention the normalizers in
 * `@landfall/triggers` follow, and here it is load-bearing rather than stylistic.
 * This function sits directly behind a PUBLIC endpoint, so its input is fully
 * attacker-controlled: every field is read defensively, nothing is trusted to be
 * present or to be the type Opsgenie documents, and NOTHING THROWS. A throw here
 * would turn a malformed body into a 5xx, which both hands Opsgenie a reason to
 * retry the delivery forever and tells an unauthenticated prober that they found
 * an edge the parser dislikes. Missing fields degrade to placeholders instead —
 * a policy the other normalizers in this file already set.
 *
 * It is deliberately NOT reachable from `normalizeAutomated`'s structural
 * discrimination or from feature 011's `normalizeTrigger(source, …)` preview
 * dispatcher (research.md Decision 6 leaves the latter untouched): the Opsgenie
 * controller calls it directly, having already authenticated the delivery and
 * resolved the tenant from the presented secret.
 */
export function normalizeOpsgenie(
  payload: Record<string, unknown>,
  receivedAt: string,
): NormalizedOpsgenieAction {
  const p = payload ?? {};
  const alert = asRecord(p['alert']);
  const source = str(alert, 'source');
  const opsgenieTime = opsgenieActionAt(alert, p);

  return {
    // Verbatim — see the field docs on NormalizedOpsgenieAction for why this
    // function does not get to decide which action values are "recognized".
    action: str(p, 'action') ?? '',
    opsgenieAlertId: str(alert, 'alertId') ?? '',
    title: str(alert, 'message') ?? 'Opsgenie alert',
    entity: firstTag(alert) ?? source ?? 'unknown',
    severity: opsgenieSeverity(str(alert, 'priority')),
    signal: source ?? 'opsgenie-alert',
    receivedAt,
    actionAt: opsgenieTime ?? receivedAt,
    actionAtSource: opsgenieTime ? 'opsgenie' : 'receipt',
    // The SAME object, not a copy or a subset: a later reader (the timeline's
    // provenance, a postmortem, a human debugging a mis-mapping) must be able to
    // see exactly what Opsgenie sent, including the fields mapped above and the
    // many that are not.
    raw: p,
  };
}

/**
 * Opsgenie's own timestamp for this action as an ISO-8601 string, or
 * `undefined` when the payload carries nothing usable.
 *
 * ── WHY A CHAIN AND NOT ONE FIELD ────────────────────────────────────────────
 * Opsgenie's action-webhook payload is Opsgenie's, and its shape has varied:
 * the alert object commonly carries `updatedAt` (when this action changed the
 * alert) and `createdAt` (when the alert first fired), and some payload
 * versions repeat them at the top level. `updatedAt` is preferred because THIS
 * action is what last updated the alert; `createdAt` is the honest second
 * choice, since for a `Create` they coincide and for an Ack/Close it is at
 * least a stable alert-scoped value rather than a moving one.
 *
 * ── WHY THE UNIT IS DETECTED AND NOT ASSUMED ─────────────────────────────────
 * This is the part that was worth not guessing. Opsgenie's widely-documented
 * payload uses epoch MICROSECONDS (e.g. 1499783377974000); other versions and
 * other tools emit seconds, milliseconds, or ISO-8601 strings. Picking one and
 * hard-coding a divisor would stamp every acknowledgement with a timestamp
 * wrong by three or six orders of magnitude — 1970, or the year 49000 — and
 * nothing downstream would notice, because a wrong timestamp is still a valid
 * string.
 *
 * Magnitude decides instead, which needs no guess at all: for any instant
 * between 1973 and 2286 the four encodings occupy four disjoint ranges, so the
 * size of the number IS its unit. A 2026 date is ~1.8e9 seconds, ~1.8e12
 * milliseconds, ~1.8e15 microseconds, ~1.8e18 nanoseconds. The thresholds below
 * sit in the gaps.
 *
 * Anything that does not resolve to a finite, real date returns `undefined`
 * rather than a placeholder — the caller's fallback is receipt time, and it
 * marks that it fell back, so a bad value never masquerades as Opsgenie's.
 */
function opsgenieActionAt(
  alert: Record<string, unknown>,
  payload: Record<string, unknown>,
): string | undefined {
  // Preference order, most-specific first. `alert.*` before the top-level
  // repeats, because the nested pair is the one every documented payload has.
  const candidates = [
    alert['updatedAt'],
    alert['createdAt'],
    payload['updatedAt'],
    payload['createdAt'],
  ];

  for (const candidate of candidates) {
    const iso = toIsoInstant(candidate);
    if (iso !== undefined) return iso;
  }
  return undefined;
}

/** Epoch-unit boundaries. See {@link opsgenieActionAt} for why these work. */
const EPOCH_SECONDS_MAX = 1e11;
const EPOCH_MILLIS_MAX = 1e14;
const EPOCH_MICROS_MAX = 1e17;

/**
 * One timestamp value — number, numeric string, or ISO string — as an ISO-8601
 * instant, or `undefined` if it is not one.
 */
function toIsoInstant(value: unknown): string | undefined {
  if (typeof value === 'number') return fromEpoch(value);

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;

    // A numeric string is an epoch value that survived JSON as text — same
    // magnitude rules apply. Checked before `Date.parse`, which would read
    // "1499783377974000" as a year rather than an instant.
    if (/^-?\d+$/.test(trimmed)) return fromEpoch(Number(trimmed));

    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
  }

  return undefined;
}

/** An epoch number in whichever unit its magnitude implies. */
function fromEpoch(value: number): string | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;

  const millis =
    value < EPOCH_SECONDS_MAX
      ? value * 1000
      : value < EPOCH_MILLIS_MAX
        ? value
        : value < EPOCH_MICROS_MAX
          ? value / 1000
          : value / 1_000_000;

  const date = new Date(Math.round(millis));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * First usable entity hint from `alert.tags`.
 *
 * Mirrors `normalizeDatadog`'s `scope || host || aggregation_key` fallback
 * chain in `@landfall/triggers`: take the first thing present, do not try to
 * rank them. Opsgenie tags are free-form strings, so the caller's `service:x`
 * convention survives to entity resolution while a bare `prod` simply does not
 * resolve — which is the honest outcome, not a reason to guess.
 */
function firstTag(alert: Record<string, unknown>): string | undefined {
  const tags = Array.isArray(alert['tags']) ? (alert['tags'] as unknown[]) : [];
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.trim().length > 0) {
      return tag.trim();
    }
  }
  return undefined;
}

/**
 * Opsgenie priority (`P1`..`P5`) → severity bucket.
 *
 * `P1→SEV-1, P2→SEV-2, P3/P4/P5→SEV-3` per data-model.md, matching the
 * three-bucket convention the Datadog/Coralogix normalizers already use. Note
 * the floor: an absent, unparseable or out-of-range priority becomes `SEV-3`,
 * never nothing. A delivery that reaches this function has already proved it
 * holds the tenant's webhook secret, so "Opsgenie paged someone about this" is
 * established even when the priority field is not — and `SEV-3` is the same
 * default the sibling normalizers give an alert whose priority they cannot read.
 */
function opsgenieSeverity(priority: string | undefined): string {
  switch (priority?.trim().toUpperCase()) {
    case 'P1':
      return 'SEV-1';
    case 'P2':
      return 'SEV-2';
    default:
      // P3/P4/P5, and anything Opsgenie invents or an attacker supplies.
      return 'SEV-3';
  }
}

/** Normalize a manual (session-originated) trigger. */
export function normalizeManual(body: ManualTrigger): NormalizedTrigger {
  return {
    source: 'manual',
    title: body.title,
    occurredAt: new Date().toISOString(),
    entityHints: body.entityHint ? [body.entityHint] : [],
    severityHints: body.severity ? { priority: body.severity } : {},
    rawSummary: body.title,
    rawPayload: { ...body },
  };
}

// --- Alertmanager (20260824-otel-collector, US3) -----------------------------

/**
 * An Alertmanager `webhook_configs` delivery → {@link NormalizedTrigger} (data-model.md's
 * `AlertmanagerWebhookPayload`, schema version `4`).
 *
 * "MAP, NEVER INTERPRET" — the same convention `normalizeOpsgenie` documents above, and for the
 * same reason: this sits directly behind a public endpoint, authenticated by a per-organization
 * shared secret but otherwise fully attacker-controlled once someone holds a valid secret for
 * THEIR OWN organization. Every field is read defensively and NOTHING THROWS — a throw here
 * would turn a malformed-but-authenticated body into a 5xx, which both provokes Alertmanager's own
 * retry-with-backoff and would tell an attacker they found an edge case, rather than degrading to
 * the accepted no-op the controller's `IGNORED` response already covers for an unusable body.
 *
 * `firing`/`resolved` dispatch and the `groupKey` presence check happen in the CONTROLLER, not
 * here — this function only ever produces the trigger shape for a delivery already decided to be
 * worth opening/attaching an incident for.
 */
export function normalizeAlertmanager(body: Record<string, unknown>): NormalizedTrigger {
  const commonLabels = asRecord(body['commonLabels']);
  const groupLabels = asRecord(body['groupLabels']);
  const commonAnnotations = asRecord(body['commonAnnotations']);
  const alerts = Array.isArray(body['alerts']) ? (body['alerts'] as unknown[]) : [];
  const firstAlert = asRecord(alerts[0]);
  const firstAlertLabels = asRecord(firstAlert['labels']);
  const firstAlertAnnotations = asRecord(firstAlert['annotations']);

  const alertname =
    str(commonLabels, 'alertname') ??
    str(groupLabels, 'alertname') ??
    str(firstAlertLabels, 'alertname') ??
    'Alertmanager alert';

  // `service:` is exactly what `resolveEntity` already looks for (the same convention every
  // other normalizer in this file uses) — a Prometheus rule's own `service` label, if the rule
  // author set one, else the `job` label every scrape target carries (e.g. `otel-collector`,
  // `core-api`, matching this feature's own prometheus.yml.tftpl job names).
  const service =
    str(commonLabels, 'service') ??
    str(groupLabels, 'service') ??
    str(commonLabels, 'job') ??
    str(groupLabels, 'job') ??
    str(firstAlertLabels, 'job');

  // RAW provider string under `priority` — the same `severityHints` vocabulary every sibling
  // normalizer uses. Bucketing it is `resolveSeverity`'s job (via `alertmanagerSeverity()`), not
  // this function's.
  const severity = str(commonLabels, 'severity') ?? str(groupLabels, 'severity') ?? str(firstAlertLabels, 'severity');

  const summary =
    str(commonAnnotations, 'summary') ??
    str(firstAlertAnnotations, 'summary') ??
    str(commonAnnotations, 'description') ??
    str(firstAlertAnnotations, 'description');

  // The first alert's own `startsAt` is the closest thing to "when the underlying condition
  // occurred" this payload carries; receipt time is the honest fallback when it is absent or
  // unparseable, matching `normalizeDatadog`'s posture.
  const startsAt = toIsoInstant(firstAlert['startsAt']);

  return {
    source: 'alertmanager',
    title: alertname,
    occurredAt: startsAt ?? new Date().toISOString(),
    entityHints: service ? [`service:${service}`] : [],
    severityHints: severity ? { priority: severity } : {},
    rawSummary: summary ?? alertname,
    rawPayload: body,
  };
}

// --- Buzz (feature 20260905-104436-buzz-acp-integration, US4) ---------------

/**
 * The fields a Buzz workflow `call_webhook` step can carry — exactly the trigger
 * variables Buzz's workflow executor exposes (`trigger.channel_id`,
 * `trigger.message_id`, `trigger.author`, `trigger.text`, `trigger.timestamp`,
 * `trigger.emoji`; research.md R1). There is deliberately NO run id and NO
 * thread-root id: Buzz exposes neither, so nothing here pretends to have them.
 */
export interface BuzzWebhookBody {
  channelId: string;
  messageId: string;
  authorPubkey: string;
  text: string;
  /** Unix seconds, when the runner sent a usable value. */
  timestamp?: number;
  emoji?: string;
  trigger?: string;
  /** The body as received, for provenance. */
  raw: Record<string, unknown>;
}

/**
 * Longest `text` kept on the timeline. A Buzz message is a few hundred bytes;
 * 8 KiB keeps a pasted log excerpt and bounds what an authenticated caller can
 * make the timeline store per delivery.
 */
export const BUZZ_TEXT_MAX_BYTES = 8 * 1024;

/**
 * Read a Buzz `call_webhook` body, whether the runner serialized it as JSON or
 * as a form (every value a string). TOTAL: never throws, never validates the
 * ids beyond "a non-empty string" — the controller decides what an unusable
 * body means (accept and ignore), and the normalizer below does the shaping.
 */
export function readBuzzWebhookBody(payload: unknown): BuzzWebhookBody {
  const body = asRecord(payload);
  const text = str(body, 'text') ?? '';
  const timestampRaw = body['timestamp'];
  const timestamp =
    typeof timestampRaw === 'number' && Number.isFinite(timestampRaw)
      ? timestampRaw
      : typeof timestampRaw === 'string' && /^\d{1,13}$/.test(timestampRaw.trim())
        ? Number(timestampRaw.trim())
        : undefined;
  return {
    channelId: (str(body, 'channel_id') ?? '').trim(),
    messageId: (str(body, 'message_id') ?? '').trim(),
    authorPubkey: (str(body, 'author_pubkey') ?? str(body, 'author') ?? '').trim(),
    text: Buffer.byteLength(text, 'utf8') > BUZZ_TEXT_MAX_BYTES ? truncateUtf8(text, BUZZ_TEXT_MAX_BYTES) : text,
    ...(timestamp !== undefined ? { timestamp } : {}),
    ...(str(body, 'emoji') ? { emoji: str(body, 'emoji') } : {}),
    ...(str(body, 'trigger') ? { trigger: str(body, 'trigger') } : {}),
    raw: body,
  };
}

/** Words in a message that propose `sev2` rather than the `sev3` default. */
const BUZZ_SEV2_KEYWORDS = /\b(p1|sev1|outage|down)\b/i;

/**
 * Normalize a Buzz message into a trigger (contracts/buzz-trigger-webhook.md).
 *
 * `externalRef.id` is the Buzz message's event id — the ATTACH identity: a
 * second `call_webhook` delivery for the same message finds the same room.
 * `deliveryId` is a content hash and `deliveryIdSource` is ALWAYS `'derived'`,
 * because Buzz's workflow runner exposes no per-run id (research.md R6). The
 * consequence is spelled out rather than hidden: a repeat delivery is recorded
 * as a repeat on the open room, never classified as a provider replay.
 *
 * The channel id rides in `externalRef.url` (`buzz://message?channel=…&id=…`)
 * so the Story 3 reactor can find the thread to reply into from the
 * `incident.triggered` payload alone.
 */
export function normalizeBuzz(body: BuzzWebhookBody): NormalizedTrigger {
  const firstLine = (body.text.split(/\r?\n/, 1)[0] ?? '').trim();
  const headline = firstLine.length > 0 ? firstLine : `message ${body.messageId.slice(0, 8)}`;
  const title = `Buzz: ${headline.length > 120 ? `${headline.slice(0, 119)}…` : headline}`;
  const keyword = BUZZ_SEV2_KEYWORDS.exec(body.text)?.[1];
  const occurredAt =
    body.timestamp !== undefined ? (fromEpoch(body.timestamp) ?? new Date().toISOString()) : new Date().toISOString();

  const rawPayload: Record<string, unknown> = { ...body.raw, text: body.text };

  return {
    source: 'buzz',
    title,
    occurredAt,
    entityHints: [`channel:${body.channelId}`],
    severityHints: keyword ? { priority: 'sev2', state: keyword.toLowerCase() } : { priority: 'sev3' },
    rawSummary: body.text.length > 500 ? `${body.text.slice(0, 499)}…` : body.text,
    rawPayload,
    externalRef: {
      system: 'buzz',
      id: body.messageId,
      deliveryId: contentHash(rawPayload),
      url: `buzz://message?channel=${encodeURIComponent(body.channelId)}&id=${encodeURIComponent(body.messageId)}`,
    },
    deliveryIdSource: 'derived',
    kind: 'trigger',
  };
}

/** Cut a string to at most `max` UTF-8 bytes without splitting a code point. */
function truncateUtf8(value: string, max: number): string {
  const buf = Buffer.from(value, 'utf8').subarray(0, max);
  return buf.toString('utf8').replace(/�+$/u, '');
}

// --- CloudWatch -------------------------------------------------------------

/** A CloudWatch alarm (SNS) is recognized by its `AlarmName`/`NewStateValue`. */
function isCloudWatchAlarm(body: Record<string, unknown>): boolean {
  return (
    typeof body['AlarmName'] === 'string' ||
    typeof body['NewStateValue'] === 'string'
  );
}

function normalizeCloudWatch(body: Record<string, unknown>): NormalizedTrigger {
  const trigger = asRecord(body['Trigger']);
  const alarmName = str(body, 'AlarmName') ?? 'CloudWatch alarm';
  const state = str(body, 'NewStateValue');
  const reason = str(body, 'NewStateReason') ?? '';
  const metric = str(trigger, 'MetricName');

  const entityHints: string[] = [];
  const namespace = str(trigger, 'Namespace');
  if (namespace) {
    entityHints.push(`namespace:${namespace}`);
  }
  // Trigger.Dimensions: [{ name, value }] → `name:value` hints.
  const dimensions = Array.isArray(trigger['Dimensions'])
    ? (trigger['Dimensions'] as unknown[])
    : [];
  for (const dim of dimensions) {
    const d = asRecord(dim);
    const name = str(d, 'name') ?? str(d, 'Name');
    const value = str(d, 'value') ?? str(d, 'Value');
    if (name && value) {
      entityHints.push(`${name}:${value}`);
    }
  }

  const thresholdRaw = trigger['Threshold'];
  const threshold =
    typeof thresholdRaw === 'number' ? thresholdRaw : undefined;

  // 20260904-090804 (alert dedup and recovery): the alarm's identity and this
  // state change's identity, read from the alarm JSON the forwarder already
  // sends unchanged (docs: CloudwatchAlerts.tsx). The ARN is the identity;
  // account + region + name is the fallback for a hand-built payload.
  const alarmArn = str(body, 'AlarmArn');
  const account = str(body, 'AWSAccountId');
  const region = str(body, 'Region');
  const stateChangeTime = str(body, 'StateChangeTime');
  const id = alarmArn
    ? `cloudwatch:${alarmArn}`
    : `cloudwatch:${account ?? 'unknown-account'}:${region ?? 'unknown-region'}:${alarmName}`;
  const providerDelivery = stateChangeTime && state ? `${stateChangeTime}|${state}` : undefined;
  const deliveryId = providerDelivery ?? contentHash(body);
  const kind: NormalizedTrigger['kind'] =
    state === 'OK' ? 'recovery' : state === 'INSUFFICIENT_DATA' ? 'no-data' : 'trigger';

  return {
    source: 'cloudwatch',
    title: alarmName,
    occurredAt: stateChangeTime ?? new Date().toISOString(),
    entityHints,
    severityHints: {
      state,
      metric,
      ...(threshold !== undefined ? { threshold } : {}),
    },
    rawSummary: reason || `${alarmName} → ${state ?? 'ALARM'}`,
    rawPayload: body,
    externalRef: { system: 'cloudwatch', id, deliveryId },
    deliveryIdSource: providerDelivery ? 'provider' : 'derived',
    kind,
  };
}

/** Stable SHA-256 over a canonical JSON rendering (sorted keys). */
function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    return `{${Object.keys(rec)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

// --- Datadog ----------------------------------------------------------------

/** A Datadog webhook is recognized by its `alert_type` or `tags` array. */
function isDatadogWebhook(body: Record<string, unknown>): boolean {
  return (
    typeof body['alert_type'] === 'string' || Array.isArray(body['tags'])
  );
}

function normalizeDatadog(body: Record<string, unknown>): NormalizedTrigger {
  const title = str(body, 'title') ?? 'Datadog alert';
  const tags = Array.isArray(body['tags'])
    ? (body['tags'] as unknown[]).filter(
        (t): t is string => typeof t === 'string',
      )
    : [];
  const priority = str(body, 'priority');
  const alertType = str(body, 'alert_type');
  const bodyText = str(body, 'body') ?? '';

  // 20260904-090804 (alert dedup and recovery). Identity: `alert_id`
  // (`$ALERT_ID` in the documented payload) when the webhook carries it, else
  // the monitor title plus its sorted tags — namespaced so the two kinds never
  // collide. Delivery: `event_id` (`$ID`) from the provider, else a content
  // hash that is explicitly NOT a replay key (a re-notify with an unchanged
  // message hashes the same). Kind: `alert_transition` first
  // (`$ALERT_TRANSITION`: Triggered / Re-Triggered / Recovered / No Data /
  // Warn / Re-Warn …), `alert_type` (error / warning / success / info) as the
  // fallback for payloads configured before the transition was documented.
  const alertId = str(body, 'alert_id') ?? str(body, 'alertId');
  const eventId = str(body, 'event_id') ?? str(body, 'id');
  const transition = (str(body, 'alert_transition') ?? '').toLowerCase();
  const id = alertId
    ? `datadog:alert:${alertId}`
    : `datadog:title:${contentHash([title, [...tags].sort()])}`;
  const deliveryId = eventId ?? contentHash([alertType ?? '', transition, title, bodyText, [...tags].sort()]);
  const kind = datadogKind(transition, alertType);
  const link = str(body, 'link');

  return {
    source: 'datadog',
    title,
    occurredAt: new Date().toISOString(),
    entityHints: tags,
    severityHints: { priority, state: alertType },
    rawSummary: bodyText || title,
    rawPayload: body,
    externalRef: { system: 'datadog', id, deliveryId, ...(link ? { url: link } : {}) },
    deliveryIdSource: eventId ? 'provider' : 'derived',
    kind,
  };
}

function datadogKind(transition: string, alertType: string | undefined): NormalizedTrigger['kind'] {
  if (transition) {
    if (transition.includes('recover')) return 'recovery';
    if (transition.includes('no data')) return 'no-data';
    return 'trigger'; // Triggered, Re-Triggered, Warn, Re-Warn, Renotify …
  }
  switch ((alertType ?? '').toLowerCase()) {
    case 'success':
      return 'recovery';
    case 'info':
      return 'no-data';
    default:
      return 'trigger'; // error, warning, or unstated
  }
}

// --- Coralogix --------------------------------------------------------------

/**
 * Field names that mean "this body came from a Coralogix alert webhook".
 *
 * DELIBERATELY THE NARROW SUBSET of the fields {@link normalizeCoralogix}
 * actually reads. Coralogix's outbound webhook body is a CUSTOMER-EDITED
 * template, so the field set varies, and the tempting fix — accept anything
 * carrying `name`, `severity`, `entity`, `query` or `metricName` — is the wrong
 * one. Those five are generic enough to appear in an unrelated system's payload,
 * and this discriminator sits at the end of a chain whose final `else` is a 422.
 * Widening it does not make Landfall accept more Coralogix alerts; it makes
 * Landfall accept NON-Coralogix garbage and stamp `source: 'coralogix'` on it,
 * turning a loud, correct rejection into a quiet, wrong incident.
 *
 * So recognition requires at least one field that is Coralogix-shaped on its own
 * — the alert's own name, its application/subsystem pair, or Coralogix's
 * underscore-cased severity/query spellings. A customer who strips ALL of these
 * from their template gets a 422 telling them the body was not recognized, which
 * is both true and fixable from the documented template (task #416); the
 * alternative failure — a silently mis-attributed incident — is neither.
 */
const CORALOGIX_MARKER_FIELDS = [
  'alertName',
  'alert_severity',
  'applicationName',
  'subsystemName',
  'logQuery',
] as const;

/** A Coralogix alert is recognized by any one of its distinctive field names. */
function isCoralogixWebhook(body: Record<string, unknown>): boolean {
  return CORALOGIX_MARKER_FIELDS.some((field) => {
    const value = body[field];
    return typeof value === 'string' && value.trim().length > 0;
  });
}

/**
 * A Coralogix outbound-webhook body → {@link NormalizedTrigger} (story #412,
 * task #413).
 *
 * The field mapping is PORTED from `@landfall/triggers`' `normalizeCoralogix`
 * (`alertName`/`name` → title, `applicationName`/`subsystemName`/`entity` →
 * entity, `query`/`logQuery`/`metricName` → signal) rather than re-derived, per
 * that story's explicit constraint. Only the OUTPUT SHAPE differs: that function
 * returns feature 011's `CanonicalTrigger` for the session-authenticated preview
 * dispatcher, while `TriggersService.ingestAutomated` — the real, token-
 * authenticated ingest path — consumes this `NormalizedTrigger`. The two are
 * genuinely different types, not two names for one thing.
 *
 * `service:` on the entity hint is what makes the mapping land: `resolveEntity`
 * already looks for that prefix (its `SERVICE_KEYS`), so a Coralogix application
 * name resolves through the SAME rule PagerDuty's service summary does, and no
 * resolution rule had to learn what Coralogix is.
 *
 * `occurredAt` is receipt time, matching `normalizeDatadog` exactly. Coralogix's
 * template CAN carry an alert timestamp, but which placeholder spells it is not
 * settled by story #412's field list, and inventing a field name here would
 * create a template requirement the documented template (task #416) does not
 * state — a mismatch that fails silently, since an absent field just degrades to
 * this same fallback. Receipt time is the honest floor until the template names
 * one.
 */
function normalizeCoralogix(body: Record<string, unknown>): NormalizedTrigger {
  const title = str(body, 'alertName') ?? str(body, 'name') ?? 'Coralogix alert';
  const application = str(body, 'applicationName');
  const subsystem = str(body, 'subsystemName');
  const entity = str(body, 'entity');
  const signal =
    str(body, 'query') ?? str(body, 'logQuery') ?? str(body, 'metricName');
  const severity = str(body, 'severity') ?? str(body, 'alert_severity');

  // Same precedence as the ported mapping: application, else subsystem, else a
  // bare `entity`. Whichever wins becomes the `service:` hint the resolver reads.
  const service = application ?? subsystem ?? entity;

  const entityHints: string[] = [];
  if (service) {
    entityHints.push(`service:${service}`);
  }
  // Carried for provenance when it is not already the service hint — it does not
  // match any resolver key, exactly like most of Datadog's raw tags.
  if (subsystem && subsystem !== service) {
    entityHints.push(`subsystem:${subsystem}`);
  }

  return {
    source: 'coralogix',
    title,
    occurredAt: new Date().toISOString(),
    entityHints,
    // The same `severityHints` vocabulary CloudWatch and Datadog already use —
    // the RAW provider string under `priority`, the metric name under `metric`.
    // Bucketing it is `resolveSeverity`'s job, not this function's.
    severityHints: {
      ...(severity ? { priority: severity } : {}),
      ...(str(body, 'metricName') ? { metric: str(body, 'metricName') } : {}),
    },
    rawSummary: signal ? `${title} (signal: ${signal})` : title,
    rawPayload: body,
  };
}

// --- Sentry -------------------------------------------------------------

/**
 * Field markers recognizing a Sentry issue-alert webhook. TWO shapes are
 * accepted (feature 20260819-121117, research.md Decision 4/12.4):
 *
 * Shape A — the current, documented Sentry Integration Platform issue-alert
 * payload: `{ action, actor, data: { event: { event_id, project (a NUMERIC
 * id), issue_id, issue_url, level, title, ... } }, installation }`.
 *
 * Shape B — Sentry's older, deprecated per-project "WebHooks" plugin: a flat
 * body `{ id, project, project_slug, culprit, level, message, url, event: {
 * event_id, ... } }`. This is the ONLY shape that carries a project SLUG
 * directly (Shape A's `project` field is a bare numeric id) — see
 * `normalizeSentry`'s `entityHints` derivation below.
 *
 * DELIBERATELY REQUIRES TWO co-occurring Sentry-specific fields per shape —
 * stricter than Coralogix's single-marker rule (`isCoralogixWebhook` above),
 * appropriate given this branch is checked LAST, immediately before the 422.
 * A single loose marker here would risk swallowing an unrelated payload that
 * happens to carry one overlapping field name, turning a loud, correct
 * rejection into a quiet, wrong incident — the same reasoning
 * `CORALOGIX_MARKER_FIELDS`'s comment gives.
 */
function isSentryWebhook(body: Record<string, unknown>): boolean {
  const event = asRecord(asRecord(body['data'])['event']);
  const hasIntegrationPlatformShape =
    Boolean(str(event, 'event_id')) && (Boolean(str(event, 'issue_id')) || Boolean(str(event, 'issue_url')));

  const legacyEvent = asRecord(body['event']);
  const hasLegacyShape = Boolean(str(legacyEvent, 'event_id')) && Boolean(str(body, 'project_slug'));

  return hasIntegrationPlatformShape || hasLegacyShape;
}

function normalizeSentry(body: Record<string, unknown>): NormalizedTrigger {
  const event = asRecord(asRecord(body['data'])['event']);
  const legacyEvent = asRecord(body['event']);
  // Legacy Shape B carries its fields at the top level of `body` itself, not
  // inside a nested `event`/`data.event` — read both so either shape's title/
  // level/culprit resolve.
  const title =
    str(event, 'title') ?? str(event, 'message') ?? str(body, 'message') ?? str(event, 'culprit') ?? str(body, 'culprit') ?? 'Sentry issue';

  // `occurredAt`: Sentry's documented `data.event.timestamp` is a float
  // epoch-SECONDS number (e.g. `1566248777.677`), not an ISO string. Reuse
  // this file's own magnitude-detecting `toIsoInstant`/`fromEpoch` (defined
  // above for Opsgenie's epoch-microseconds quirk) rather than re-deriving
  // the conversion — zero refactor. The legacy shape's `event.datetime` is
  // an ISO-8601 string, which `toIsoInstant`'s `Date.parse` branch already
  // handles.
  const occurredAt =
    toIsoInstant(event['timestamp']) ?? toIsoInstant(legacyEvent['timestamp']) ?? toIsoInstant(legacyEvent['datetime']) ?? new Date().toISOString();

  // entityHints: the slug wins whenever the delivered payload carries one
  // (only the legacy shape guarantees this; the current Integration Platform
  // shape's `data.event.project` is a NUMERIC id). A numeric-only project id
  // becomes a non-resolving, provenance-only `project:<n>` hint — it matches
  // no resolver key (`resolveEntity`'s `SERVICE_KEYS` only reads `service:`),
  // so the incident degrades to an unattributed entity rather than a
  // fabricated `service:1`. This mirrors Coralogix's `subsystem:` provenance
  // hint immediately above.
  const slug = str(event, 'project_slug') ?? str(body, 'project_slug') ?? str(legacyEvent, 'project_slug');
  const entityHints: string[] = [];
  if (slug) {
    entityHints.push(`service:${slug}`);
  } else {
    const numericProject = event['project'] ?? body['project'];
    if (typeof numericProject === 'number' || typeof numericProject === 'string') {
      entityHints.push(`project:${numericProject}`);
    }
  }

  const level = str(event, 'level') ?? str(body, 'level');
  const culprit = str(event, 'culprit') ?? str(body, 'culprit');

  return {
    source: 'sentry',
    title,
    occurredAt,
    entityHints,
    // RAW provider string under `priority` — the same `severityHints`
    // vocabulary CloudWatch/Datadog/Coralogix already use. Bucketing it is
    // `resolveSeverity`'s job (via `sentrySeverity()`), not this function's.
    severityHints: {
      ...(level ? { priority: level } : {}),
    },
    rawSummary: culprit ? `${title} (culprit: ${culprit})` : title,
    // Deliberately NOT redacted (spec Assumptions) — unlike GitHub
    // secret-scanning payloads, a Sentry error's detail IS the incident's
    // investigative content, and every other automated trigger source in
    // this codebase already retains its raw payload unredacted.
    rawPayload: body,
  };
}

// --- Remote source (20260906-204144-data-source-sdk, US4) ---------------------

/**
 * A remote source's trigger is recognized by its explicit discriminator
 * (`landfallSource: 'remote'`) plus the two fields nothing can be attributed
 * without: the connection and a title. The narrowest predicate in the chain,
 * checked last (research R7); no provider webhook carries that literal.
 */
export function isRemoteSourceTrigger(body: Record<string, unknown>): boolean {
  return body['landfallSource'] === 'remote' && Boolean(str(body, 'connectionId')) && Boolean(str(body, 'title'));
}

/**
 * A remote source's `SourceTriggerPayload` (contracts/source-protocol.md) → the
 * gateway's {@link NormalizedTrigger}. Validated against the protocol's own
 * schema, so a body that passes the predicate but not the contract (a severity
 * outside sev1..sev4, a malformed timestamp) is a loud 422, never a quiet
 * default.
 *
 * `externalRef.system` is `remote:<connectionId>`, so each connection keeps
 * its own alert identity; `id` is the service's `dedupKey` (the ATTACH key)
 * or, absent one, a content hash. `deliveryIdSource` is `'provider'` only
 * when the service stated a `dedupKey`: a service that names its alerts is
 * trusted to mean the same alert when it repeats the key, so a byte-identical
 * re-send of the same delivery is a replay; without a key every delivery is
 * derived and a repeat is recorded as a repeat. The org-side existence and
 * health of the connection are checked in `TriggersService.ingestAutomated`,
 * because this function is pure and has no tenant.
 */
export function normalizeRemoteSource(body: Record<string, unknown>): NormalizedTrigger {
  const parsed = SourceTriggerPayloadSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new UnprocessableEntityException(
      `Invalid remote source trigger: ${issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'malformed payload'}`,
    );
  }
  const payload: SourceTriggerPayload = parsed.data;
  const kind = payload.kind ?? 'trigger';
  const occurredAt = payload.occurredAt ? new Date(payload.occurredAt).toISOString() : new Date().toISOString();
  const rawPayload: Record<string, unknown> = { ...body };
  const summary = payload.summary ?? '';
  const hash = contentHash(rawPayload);

  return {
    source: 'remote',
    title: payload.title,
    occurredAt,
    entityHints: payload.entityHints ?? [],
    severityHints: { priority: payload.severity, state: kind },
    rawSummary: summary.length > 500 ? `${summary.slice(0, 499)}…` : summary || payload.title,
    rawPayload,
    externalRef: {
      system: `remote:${payload.connectionId}`,
      id: payload.dedupKey ?? hash,
      deliveryId: hash,
      ...(payload.url ? { url: payload.url } : {}),
    },
    deliveryIdSource: payload.dedupKey ? 'provider' : 'derived',
    kind,
  };
}

/** The connection a remote trigger names, read back from its `externalRef.system`. */
export function remoteConnectionIdOf(trigger: NormalizedTrigger): string | undefined {
  const system = trigger.externalRef?.system ?? '';
  return system.startsWith('remote:') && system.length > 'remote:'.length ? system.slice('remote:'.length) : undefined;
}
