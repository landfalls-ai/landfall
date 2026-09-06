// Entity + proposed-severity resolution (feature 002, T016).
//
// Deterministic rules that turn a {@link NormalizedTrigger} into the entity the
// incident is about and a proposed severity. The canonical Phase-0 story is a
// CloudFront 5xx: a distribution resolves to its origin ALB target group and the
// backing service (best-effort from the payload hints). Severity is derived from
// the source's priority/state/threshold. Pure + deterministic — no I/O.

import { alertmanagerSeverity, coralogixSeverity, githubSeverity, pdSeverity, sentrySeverity } from '@landfall/triggers';
import type {
  NormalizedTrigger,
  ResolvedEntity,
  TriggerResolution,
} from './triggers.types';

/** Parsed `key:value` hint. */
interface Hint {
  key: string;
  value: string;
}

/** CloudFront distribution hint keys (case-insensitive). */
const DISTRIBUTION_KEYS = ['distributionid', 'distribution_id', 'distribution'];
/** ALB / target-group hint keys. */
const ALB_KEYS = ['targetgroup', 'target_group', 'alb', 'loadbalancer'];
/** Service hint keys. */
const SERVICE_KEYS = ['service', 'servicename', 'ecs_service'];

function parseHints(entityHints: string[]): Hint[] {
  const hints: Hint[] = [];
  for (const raw of entityHints) {
    const idx = raw.indexOf(':');
    if (idx === -1) {
      continue;
    }
    const key = raw.slice(0, idx).trim().toLowerCase();
    const value = raw.slice(idx + 1).trim();
    if (key && value) {
      hints.push({ key, value });
    }
  }
  return hints;
}

/** First hint value whose key matches one of `keys`, or `undefined`. */
function findHint(hints: Hint[], keys: string[]): string | undefined {
  return hints.find((h) => keys.includes(h.key))?.value;
}

/**
 * Resolve the entity the incident is about. Prefers a CloudFront distribution
 * (attaching the origin ALB → service chain when present), then an ALB target
 * group, then a service, and finally an `unknown` entity keyed off the title.
 */
function resolveEntity(trigger: NormalizedTrigger): ResolvedEntity {
  const hints = parseHints(trigger.entityHints);

  const distribution = findHint(hints, DISTRIBUTION_KEYS);
  const alb = findHint(hints, ALB_KEYS);
  const service = findHint(hints, SERVICE_KEYS);

  if (distribution) {
    const relations: Array<{ kind: string; id: string }> = [];
    if (alb) {
      relations.push({ kind: 'alb_target_group', id: alb });
    }
    if (service) {
      relations.push({ kind: 'service', id: service });
    }
    return {
      kind: 'cloudfront_distribution',
      id: distribution,
      ...(relations.length > 0 ? { relations } : {}),
    };
  }

  if (alb) {
    return {
      kind: 'alb_target_group',
      id: alb,
      ...(service ? { relations: [{ kind: 'service', id: service }] } : {}),
    };
  }

  if (service) {
    return { kind: 'service', id: service };
  }

  return { kind: 'unknown', id: trigger.title };
}

/** Maps a Datadog priority (`P1`..`P5`) to a severity, or `undefined`. */
function severityFromDatadogPriority(
  priority: string | undefined,
): string | undefined {
  switch (priority?.trim().toUpperCase()) {
    case 'P1':
      return 'sev1';
    case 'P2':
      return 'sev2';
    case 'P3':
      return 'sev3';
    case 'P4':
    case 'P5':
      return 'sev4';
    default:
      return undefined;
  }
}

/** Whether a metric name indicates a 5xx / error-rate signal. */
function is5xxMetric(metric: string | undefined): boolean {
  if (!metric) {
    return false;
  }
  const m = metric.toLowerCase();
  return m.includes('5xx') || m.includes('error');
}

/**
 * Propose a severity + its provenance basis from the trigger's severity hints,
 * per source. Deterministic; defaults to `sev3` when nothing more specific
 * applies.
 */
function resolveSeverity(trigger: NormalizedTrigger): {
  severity: string;
  basis: string;
} {
  const { priority, state, metric, threshold } = trigger.severityHints;

  if (trigger.source === 'manual') {
    if (priority && /^sev[1-4]$/.test(priority)) {
      return { severity: priority, basis: `manual severity=${priority}` };
    }
    return { severity: 'sev3', basis: 'manual default' };
  }

  // Story #192, task #235. A declared local investigation is the weakest signal
  // that reaches this function: nobody has said anything is broken, only that a
  // person reached for production. `sev4` is the honest floor, and it is also
  // the SAFE one — a provisional incident that opened itself at `sev3` would sit
  // in the incident list looking exactly like a real one that a human triaged.
  //
  // This branch exists mainly so the fallthrough cannot claim otherwise: before
  // it, an `edge-investigation` trigger fell into the cloudwatch arm below and
  // was stamped `basis: "cloudwatch state=ALARM"` — a provenance string that is
  // simply false, on a timeline whose whole contract is that nothing is
  // unsourced (constitution IV).
  if (trigger.source === 'edge-investigation') {
    return {
      severity: 'sev4',
      basis: `edge-investigation declared (provisional, unconfirmed)`,
    };
  }

  // Story #206 / task #238. The mapping itself lives in `@landfall/triggers`
  // (`pdSeverity`) so the pure fixture tests and this resolution path can never
  // disagree about what a `P2` means; only the vocabulary differs — the canonical
  // trigger says `SEV-2`, the timeline says `sev2`.
  if (trigger.source === 'pagerduty') {
    const mapped = pdSeverity({
      id: '',
      ...(priority ? { priority } : {}),
      ...(state ? { urgency: state } : {}),
    });
    return {
      severity: mapped.severity.toLowerCase().replace('-', ''),
      basis: mapped.basis,
    };
  }

  // Story #207 / task #390. `normalizeOpsgenie` has ALREADY bucketed
  // `alert.priority` (`P1`..`P5`) into `SEV-1`..`SEV-3`, and that function is
  // the single home of that table — re-deriving it from the raw priority here
  // would be a second copy free to drift from the first. So this arm only
  // translates vocabularies (`SEV-2` → `sev2`), which is exactly what the
  // `pagerduty` arm above does with `pdSeverity`'s output.
  //
  // Without this arm an Opsgenie trigger fell through to the `cloudwatch`
  // default below and was stamped `basis: "cloudwatch state=ALARM"` — the same
  // false-provenance bug the `edge-investigation` note above records.
  if (trigger.source === 'opsgenie') {
    // `[1-3]`, not `[1-4]`: `normalizeOpsgenie` buckets P1..P5 into SEV-1..SEV-3
    // and emits nothing else, so a fourth alternative would only ever be a dead
    // branch pretending this arm knows a vocabulary the normalizer never speaks.
    const bucket = /^sev-([1-3])$/i.exec((priority ?? '').trim());
    if (bucket) {
      return {
        severity: `sev${bucket[1]}`,
        basis: `opsgenie priority=${priority}`,
      };
    }
    // Unreachable while `normalizeOpsgenie` owns the mapping (it always returns
    // one of the three buckets), and deliberately still here: an unmapped value
    // must degrade to the same `sev3` floor the normalizer uses, never inherit
    // another source's basis string.
    return { severity: 'sev3', basis: 'opsgenie default (unmapped priority)' };
  }

  // Story #412 / task #413. The mapping table lives in `@landfall/triggers`
  // (`coralogixSeverity`) for the same reason `pdSeverity` does: the pure
  // fixture-tested normalizer and this resolution path must never disagree about
  // what `critical` means, and two copies of that table would be free to drift
  // silently — both would keep returning a valid-looking severity.
  //
  // This arm is not optional polish. Without it a Coralogix trigger falls
  // through to the `cloudwatch` default at the bottom of this function and is
  // stamped `basis: "cloudwatch state=ALARM"` — a provenance string that is
  // simply false, on a timeline whose whole contract is that nothing is
  // unsourced (constitution IV). That is the exact defect the
  // `edge-investigation` and `opsgenie` notes above record having already been
  // fixed twice; adding a fourth source without its arm would be the third.
  if (trigger.source === 'coralogix') {
    const mapped = coralogixSeverity(priority);
    return {
      // Vocabulary translation only (`SEV-2` → `sev2`), identical to what the
      // `pagerduty` arm does with `pdSeverity`'s output.
      severity: mapped.severity.toLowerCase().replace('-', ''),
      basis: mapped.basis,
    };
  }

  // Feature 20260818 (GitHub source-control integration, US6). The mapping
  // table lives in `@landfall/triggers` (`githubSeverity`) for the same reason
  // `pdSeverity`/`coralogixSeverity` do — the pure fixture-tested normalizer
  // and this resolution path must never disagree about what a GitHub
  // `critical` alert means. This arm is not optional polish, per the exact
  // pattern the `edge-investigation`/`opsgenie`/`coralogix` notes above
  // record having already been a real, live bug three times: without it a
  // GitHub trigger falls through to the `cloudwatch` default below and is
  // stamped `basis: "cloudwatch state=ALARM"` — false provenance, on a
  // timeline whose whole contract is that nothing is unsourced (Constitution IV).
  if (trigger.source === 'github') {
    const mapped = githubSeverity(priority);
    return {
      severity: mapped.severity.toLowerCase().replace('-', ''),
      basis: mapped.basis,
    };
  }

  // Feature 20260819-121117 (Sentry integration). The mapping table lives in
  // `@landfall/triggers` (`sentrySeverity`) for the same reason
  // `pdSeverity`/`coralogixSeverity`/`githubSeverity` do — the pure,
  // fixture-tested normalizer and this resolution path must never disagree
  // about what a Sentry `fatal`/`error` level means. This arm is NOT optional
  // polish: per the exact pattern the `edge-investigation`/`opsgenie`/
  // `coralogix`/`github` notes above record as a real, live bug already
  // caught FOUR separate times, omitting it would fall a Sentry trigger
  // through to the `cloudwatch` default below and stamp it with the false
  // `basis: "cloudwatch state=ALARM"` — provenance that is simply wrong, on a
  // timeline whose whole contract is that nothing is unsourced
  // (Constitution IV). Sentry would be the fifth.
  if (trigger.source === 'sentry') {
    const mapped = sentrySeverity(priority);
    return {
      severity: mapped.severity.toLowerCase().replace('-', ''),
      basis: mapped.basis,
    };
  }

  // 20260824-otel-collector (US3). The mapping table lives in `@landfall/triggers`
  // (`alertmanagerSeverity`) for the exact reason every sibling arm above gives — the pure,
  // fixture-tested mapper and this resolution path must never disagree about what
  // `severity=critical` means. NOT optional polish: per the pattern the
  // `edge-investigation`/`opsgenie`/`coralogix`/`github`/`sentry` notes above record as a real,
  // live bug already caught FIVE separate times, omitting it would fall an Alertmanager trigger
  // through to the `cloudwatch` default below and stamp it with the false
  // `basis: "cloudwatch state=ALARM"` — provenance that is simply wrong, on a timeline whose
  // whole contract is that nothing is unsourced (Constitution IV). Alertmanager would be the sixth.
  if (trigger.source === 'alertmanager') {
    const mapped = alertmanagerSeverity(priority);
    return {
      severity: mapped.severity.toLowerCase().replace('-', ''),
      basis: mapped.basis,
    };
  }

  // Feature 20260905-104436-buzz-acp-integration (US4). `normalizeBuzz` has
  // already decided `sev2` (a P1/SEV1/outage/down keyword in the message, kept
  // in `state`) or the `sev3` default; this arm only carries that decision and
  // its provenance through. NOT optional polish — per the pattern every arm
  // above records, omitting it would fall a Buzz trigger through to the
  // `cloudwatch` default below and stamp it `basis: "cloudwatch state=ALARM"`,
  // provenance that is simply false (Constitution IV). Buzz would be the
  // seventh.
  if (trigger.source === 'buzz') {
    if (priority === 'sev2') {
      return { severity: 'sev2', basis: `buzz keyword=${state ?? 'matched'}` };
    }
    return { severity: 'sev3', basis: 'buzz default' };
  }

  // 20260906-204144-data-source-sdk (US4, research R7). A remote source states
  // its severity in the timeline's own vocabulary (`sev1`..`sev4`, validated by
  // the protocol schema in `normalizeRemoteSource`), so this arm carries it
  // through verbatim with the connection in the basis. NOT optional polish,
  // per the pattern every arm above records: without it a remote trigger would
  // fall through to the `cloudwatch` default below and be stamped
  // `basis: "cloudwatch state=ALARM"`, provenance that is simply false
  // (Constitution IV). The remote source would be the eighth.
  if (trigger.source === 'remote') {
    const connection = (trigger.externalRef?.system ?? '').replace(/^remote:/, '') || 'unknown';
    if (priority && /^sev[1-4]$/.test(priority)) {
      return { severity: priority, basis: `remote connection=${connection} severity=${priority}` };
    }
    return { severity: 'sev3', basis: 'remote default' };
  }

  if (trigger.source === 'datadog') {
    const fromPriority = severityFromDatadogPriority(priority);
    if (fromPriority) {
      return { severity: fromPriority, basis: `datadog priority=${priority}` };
    }
    if (state === 'error') {
      return { severity: 'sev2', basis: 'datadog alert_type=error' };
    }
    if (state === 'warning') {
      return { severity: 'sev3', basis: 'datadog alert_type=warning' };
    }
    return { severity: 'sev3', basis: 'datadog default' };
  }

  // cloudwatch
  // 20260904-090804: an OK transition is recorded on the open room (or
  // ignored) and no longer opens an incident, so this branch is reached only
  // when severity is resolved for something other than an open (kept for the
  // rare hand-built payload and for old timelines that were opened this way).
  if (state === 'OK') {
    return { severity: 'sev4', basis: 'cloudwatch state=OK (recovered)' };
  }
  if (is5xxMetric(metric)) {
    const basis =
      threshold !== undefined
        ? `cloudwatch state=ALARM metric=${metric} threshold=${threshold}`
        : `cloudwatch state=ALARM metric=${metric}`;
    return { severity: 'sev2', basis };
  }
  return {
    severity: 'sev3',
    basis: `cloudwatch state=${state ?? 'ALARM'}`,
  };
}

/** Deterministically resolve a normalized trigger into entity + severity. */
export function resolveTrigger(trigger: NormalizedTrigger): TriggerResolution {
  const entity = resolveEntity(trigger);
  const { severity, basis } = resolveSeverity(trigger);
  return { entity, proposedSeverity: severity, severityBasis: basis };
}
