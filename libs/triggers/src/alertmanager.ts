// alertmanager.ts — 20260824-otel-collector (US3). Alertmanager's own `severity` label →
// canonical `SEV-1`..`SEV-3`, the same vocabulary `pdSeverity`/`coralogixSeverity`/
// `githubSeverity`/`sentrySeverity` emit, so `resolve.ts`'s translation arm is identical in shape
// to theirs. Lives here (not inline in `resolve.ts`) for the exact reason `resolve.ts`'s own
// comments give for every sibling mapper: two copies of a severity table drift silently, and both
// keep returning a valid-looking answer.
//
// Prometheus alerting rules attach labels themselves (this feature's own
// `prometheus-rules.yml.tftpl` sets `severity: critical` / `severity: warning` — see FR-007), so
// unlike Sentry's SDK-defined vocabulary this table describes LANDFALL'S OWN convention, not an
// external vendor's. It still floors on an unrecognized/absent value rather than guessing, for the
// same reason every sibling mapper does: an alert that reached this endpoint at all already
// proved it holds this organization's own webhook secret, so "something Prometheus considers
// worth alerting on fired" is established even when the label is missing.

/**
 * Alertmanager's own `severity` label (`critical`/`warning`/`page`/`info`, or anything a rule
 * author invents) → severity bucket.
 *
 * `critical → SEV-1`, `page → SEV-2` (an explicit "wake someone up" signal, matching PagerDuty's
 * own urgency framing), `warning`/anything else (including absent) → `SEV-3` — the same floor
 * `coralogixSeverity`/`githubSeverity`/`sentrySeverity` use.
 */
export function alertmanagerSeverity(nativeSeverity: string | undefined): { severity: string; basis: string } {
  const normalized = (nativeSeverity ?? '').trim().toLowerCase();
  switch (normalized) {
    case 'critical':
      return { severity: 'SEV-1', basis: `alertmanager severity=${normalized}` };
    case 'page':
      return { severity: 'SEV-2', basis: `alertmanager severity=${normalized}` };
    case 'warning':
      return { severity: 'SEV-3', basis: `alertmanager severity=${normalized}` };
    case '':
      // No severity label at all — still a rule-fired signal, same floor as a recognized-but-low
      // value, but the basis says so honestly (matching sentrySeverity's own 'unknown' arm).
      return { severity: 'SEV-3', basis: 'alertmanager severity=unknown' };
    default:
      // info / any future label a rule author invents.
      return { severity: 'SEV-3', basis: `alertmanager severity=${normalized}` };
  }
}
