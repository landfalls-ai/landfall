// sentry.ts — feature 20260819-121117. Sentry issue `level` → canonical
// `SEV-1`..`SEV-3`, the same vocabulary `pdSeverity`/`coralogixSeverity`/
// `githubSeverity` emit, so `resolve.ts`'s translation arm is identical in
// shape to theirs. Lives here (not inline in `resolve.ts`) for the exact
// reason `resolve.ts`'s own comments give for `coralogixSeverity`/
// `githubSeverity`: two copies of a severity table drift silently, and both
// keep returning a valid-looking answer.
//
// `level` values are Sentry's documented issue-alert webhook field
// (`data.event.level`, verified `"error"` in Sentry's own payload example —
// research.md 12.4); the full enumeration beyond `"error"` is Sentry
// SDK-level knowledge (fatal/error/warning/info/debug), so this table
// deliberately floors on an unrecognized or absent value rather than
// guessing at one it hasn't verified.

/**
 * Sentry's `level` (`fatal`/`error`/`warning`/`info`/`debug`, or anything
 * else Sentry emits/an attacker supplies) → severity bucket.
 *
 * `fatal → SEV-1`, `error → SEV-2`, everything else (including absent or
 * unrecognized) floors at `SEV-3` — the same floor `coralogixSeverity`/
 * `githubSeverity` use, and for the same reasoning: a Sentry alert RULE
 * fired, meaning a human configured this to be worth knowing about, so
 * `SEV-4` ("recovered"/"provisional, unconfirmed" elsewhere in this
 * codebase) would understate it.
 */
export function sentrySeverity(nativeLevel: string | undefined): { severity: string; basis: string } {
  const normalized = (nativeLevel ?? '').trim().toLowerCase();
  switch (normalized) {
    case 'fatal':
      return { severity: 'SEV-1', basis: `sentry level=${normalized}` };
    case 'error':
      return { severity: 'SEV-2', basis: `sentry level=${normalized}` };
    case 'warning':
      return { severity: 'SEV-3', basis: `sentry level=${normalized}` };
    case '':
      // No level at all — still an alert-rule-fired signal, same floor as a
      // recognized-but-low value, but the basis says so honestly.
      return { severity: 'SEV-3', basis: 'sentry level=unknown' };
    default:
      // info / debug / sample / any future Sentry value this table doesn't
      // know yet.
      return { severity: 'SEV-3', basis: `sentry level=${normalized}` };
  }
}
