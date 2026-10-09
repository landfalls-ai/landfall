// redactors.ts — the detector set (Landfall Edge, FR-009; task T018/T019).
//
// TWO TIERS, IN THIS ORDER, AND THE ORDER IS THE DESIGN.
//
// Tier 1 — the five families PORTED from `external/landfall-cli`'s
// `internal/spool/redact.go` at pin `6d8c3ba`. Ported rather than reimagined:
// they are already tested, already shipped, and already carry two non-obvious
// earned behaviours this module has to preserve (see `redact.ts`). Their
// replacements are shaped to keep the surrounding line legible — `bearer
// [redacted]`, `postgres://user:[redacted]@host` — because a responder reading a
// timeline under time pressure needs to see what KIND of thing was removed.
//
// Tier 2 — the gitleaks corpus, ADOPTED AS DATA (`gitleaks.generated.ts`,
// generated from the vendored `rules/gitleaks.toml`). Principle I: this repo
// does not hand-write more secret regexes.
//
// WHY BOTH, RATHER THAN JUST THE BIGGER ONE. The gitleaks corpus is broader and
// better maintained, and it would be the obvious single answer — except that the
// five ported families are not a subset of it. `redact.go`'s `key=value` family
// deliberately matches on the KEY NAME (`password`, `secret`, `token`, `auth`),
// so it catches a credential with no recognizable shape at all, which is exactly
// the case gitleaks' shape-based rules are structurally unable to see. Dropping
// the ported families for the larger corpus would have been a quiet regression
// against the CLI's existing behaviour, on the same product, for the same users.
//
// WHAT THIS MODULE IS NOT. It is a safety net for the obvious cases, not a DLP
// engine, and `redact.go`'s own header says so in terms worth repeating rather
// than paraphrasing: *"It cannot catch a secret that does not look like one. A
// bare token with no prefix and no assignment is indistinguishable from an id."*
// FR-009's scope is enumerated in the spec for exactly that reason, which is
// what makes SC-007's "zero across a full corpus" falsifiable rather than
// aspirational.
import { GITLEAKS_RULES } from './gitleaks.generated';

/** The marker left in place of a removed value. Public because the responder-
 * facing "your text was altered" check keys on it (see `redact.ts`). */
export const REDACTION_MARKER = '[redacted]';

/** One detector: a pattern and what replaces the thing it matched. */
export interface Redactor {
  /** Stable id, for diagnostics and for the corpus tests. Never logged with a
   * value — see `redact.ts`. */
  readonly id: string;
  readonly pattern: RegExp;
  /** A `String.prototype.replace` replacement template, or a function. */
  readonly replacement: string | ((...args: string[]) => string);
}

/**
 * The five families ported verbatim from `internal/spool/redact.go`.
 *
 * Each pattern is the Go source with two mechanical changes and no semantic
 * ones: `(?i)` becomes the `i` flag and `(?s)` becomes `s`, since JavaScript has
 * no inline flag syntax; and the global `g` flag is added, because Go's
 * `ReplaceAllString` replaces every occurrence while JavaScript's `replace`
 * without `g` replaces only the first. That second one is not cosmetic: without
 * `g`, a line carrying two bearer tokens would publish the second one.
 */
export const PORTED_REDACTORS: readonly Redactor[] = [
  {
    // Bearer tokens in an Authorization header or a curl line.
    id: 'cli:bearer-token',
    pattern: /\b(bearer)\s+[A-Za-z0-9._-]{8,}/gi,
    replacement: `$1 ${REDACTION_MARKER}`,
  },
  {
    // Vendor-prefixed keys, unambiguous enough to match on sight. Kept as a
    // prefix + shape so a rotated key of the same family still hits.
    id: 'cli:vendor-prefixed-key',
    pattern:
      /\b(sk-[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{8,}|gho_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,})/g,
    replacement: REDACTION_MARKER,
  },
  {
    // `key=value` / `key: value` where the KEY names a secret. The value stops
    // at whitespace, quote, comma or semicolon so surrounding prose survives.
    // This is the family gitleaks structurally cannot replace — see the header.
    id: 'cli:secret-assignment',
    pattern:
      /\b(password|passwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|auth)\b(\s*[:=]\s*)(["']?)([^\s"',;]{4,})/gi,
    replacement: `$1$2$3${REDACTION_MARKER}`,
  },
  {
    // A URL with inline credentials — postgres://user:pw@host, https://u:p@h.
    id: 'cli:url-inline-credentials',
    pattern: /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s:/@]+):([^\s@]+)@/g,
    replacement: `$1$2:${REDACTION_MARKER}@`,
  },
  {
    // PEM private-key blocks: replace the body, KEEP the markers so the reader
    // can see that a key was there and has been removed.
    id: 'cli:pem-private-key',
    pattern: /(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g,
    replacement: `$1${REDACTION_MARKER}$2`,
  },
];

/**
 * The adopted gitleaks corpus, compiled once at module load.
 *
 * WHAT GETS REMOVED IS THE WHOLE MATCH, UNLESS THE RULE ITSELF NAMES A SUBSET.
 * A capture group is not a statement about where the secret is — it is whatever
 * the rule's author needed to group, alternate over or repeat. `secretGroup` is
 * the corpus's own explicit statement that the secret is a strict SUBSET of the
 * match, and exactly one rule of the 221 declares it (`sonar-api-token`, whose
 * group 1 is the literal `login|token` and whose group 2 is the credential).
 * Everywhere else the match IS the thing to remove.
 *
 * ⚠️ DO NOT COPY GITLEAKS' OWN `Secret` EXTRACTION HERE — IT IS A REPORTING
 * RULE, NOT A REMOVAL RULE, AND THE DIFFERENCE LEAKS TOKENS. `detect.go` sets
 * `finding.Match` to the whole match and then narrows `finding.Secret` to
 * `groups[SecretGroup]` or, when no secretGroup is declared, to the FIRST
 * NON-EMPTY capture group. That is safe for a scanner, which flags the whole
 * match regardless and only uses `Secret` for entropy scoring and display. It is
 * not safe for a redactor, and two rules in this very corpus prove it:
 *
 *   • `jwt-base64` identifies a base64-WRAPPED JWT by which header field it
 *     carries, through ~33 mutually exclusive named alternation branches. Its
 *     first non-empty group is therefore the ~10-character `alg` marker.
 *     Removing only that leaves 210 characters of a 224-character token in
 *     place — from which the entire inner JWT, signature included, comes back
 *     verbatim by re-aligning the base64 by two characters.
 *   • `microsoft-teams-webhook`'s only capture group is a repeated
 *     `([a-z0-9]{4}-)` fragment of a UUID, so a group-based removal takes five
 *     characters out of the middle of the URL and leaves the incoming-webhook
 *     key intact.
 *
 * Both cases still reported `redacted: true` and a non-zero count, which makes
 * the safety signal itself a false positive — the responder is told the entry
 * was cleaned while the credential ships. That is the failure this module exists
 * to prevent, so the default is the span that can never be too small.
 *
 * THE FAILURE DIRECTION IS THE PORTED ONE. `redact.go`: *"It errs toward
 * redacting. A false positive costs a responder some legibility in one shared
 * line; a false negative puts a live credential in an incident timeline that
 * many people can read and that is retained."* The whole match is never smaller
 * than a group inside it, so this default can over-redact and cannot
 * under-redact. Legibility is not lost where it matters most: the five ported
 * families run FIRST and are shaped to keep their context (`bearer [redacted]`,
 * `user:[redacted]@host`), so the common `key = value` line is already readable
 * before the corpus ever sees it.
 */
export const GITLEAKS_REDACTORS: readonly Redactor[] = GITLEAKS_RULES.map((rule) => {
  const flags = rule.flags.includes('g') ? rule.flags : `${rule.flags}g`;
  const pattern = new RegExp(rule.source, flags);
  const id = `gitleaks:${rule.id}`;
  const secretGroup = rule.secretGroup;

  if (secretGroup === undefined) {
    // The rule makes no claim that the secret is a subset of what it matched,
    // so the match goes. A function rather than the bare string because a
    // string replacement re-interprets `$`, and the marker is a constant this
    // module is allowed to change.
    return { id, pattern, replacement: () => REDACTION_MARKER };
  }

  return {
    id,
    pattern,
    replacement: (...args: string[]) => {
      const whole = args[0];
      // `args` is [match, p1, p2, …, offset, string(, groups)]; the numbered
      // groups come first, so `args[secretGroup]` is the declared group.
      const captured = args[secretGroup];
      // A declared group that did not participate in THIS match (an alternation
      // branch that did not fire) tells us nothing about where the secret is.
      if (typeof captured !== 'string' || captured.length === 0) {
        return REDACTION_MARKER;
      }
      const at = whole.indexOf(captured);
      if (at < 0) return REDACTION_MARKER;
      // ⚠️ ONLY WHEN THE POSITION IS UNAMBIGUOUS. If the captured text occurs
      // more than once inside the match there is no way to tell which
      // occurrence is the credential, and picking one (the previous
      // `lastIndexOf`) can leave the real one in place. Ambiguity means the
      // whole match goes — fail closed, never guess.
      if (whole.indexOf(captured, at + 1) !== -1) return REDACTION_MARKER;
      // Replace ONLY the declared secret, in place, leaving the context.
      return `${whole.slice(0, at)}${REDACTION_MARKER}${whole.slice(at + captured.length)}`;
    },
  };
});

/** Every detector, ported families first. */
export const ALL_REDACTORS: readonly Redactor[] = [
  ...PORTED_REDACTORS,
  ...GITLEAKS_REDACTORS,
];
