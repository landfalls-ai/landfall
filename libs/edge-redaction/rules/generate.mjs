// generate.mjs — compile the vendored gitleaks corpus into a TypeScript module.
//
// WHY A GENERATOR AND NOT A RUNTIME PARSE (T019, Principle I).
//
// The corpus is ADOPTED AS DATA: `rules/gitleaks.toml` is gitleaks' own
// published, MIT-licensed configuration, vendored verbatim so that updating the
// corpus is a file swap and a diff rather than a regex-writing exercise. What
// this repo must NOT do is hand-write more secret regexes — that is exactly the
// build the principle forbids, and secret detection is a domain where a
// hand-rolled corpus is worse than a maintained one in a way nobody notices
// until a credential leaks.
//
// But `libs/edge-redaction` is declared PURE TS with no runtime dependencies
// (T018), because it runs in two very different places: inside a notarized
// desktop bundle on a responder's laptop, and server-side for FR-051. A TOML
// parser in that dependency graph would be a third-party package in a signed
// binary for something that can be decided at build time. So the TOML is parsed
// HERE, at generation time, by a dev-only dependency, and the output is a plain
// checked-in TS module.
//
// The generated file is committed, and `test/gitleaks-corpus.spec.ts` re-runs
// this generator and asserts the committed output matches — so an edited TOML
// with a stale generated file fails the suite rather than silently shipping the
// old corpus.
//
// Run: `node libs/edge-redaction/rules/generate.mjs`
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'smol-toml';

const here = dirname(fileURLToPath(import.meta.url));
const TOML_PATH = join(here, 'gitleaks.toml');
const OUT_PATH = join(here, '..', 'src', 'gitleaks.generated.ts');

/**
 * Translate a Go RE2 pattern into a JavaScript RegExp source + flags.
 *
 * gitleaks targets RE2. For nearly everything RE2 accepts, JavaScript's engine
 * accepts the same source unchanged — RE2 is deliberately the smaller language.
 * Three syntactic differences need translating, and the third is the one worth
 * reading carefully:
 *
 *   1. `(?P<name>…)` — Go's named-group spelling; JavaScript spells it
 *      `(?<name>…)`. Purely notational.
 *   2. `\A` / `\z` — Go's start/end-of-text anchors. JavaScript spells them `^`
 *      and `$` (with no `m` flag, which none of these rules set). Left
 *      untranslated they would silently become the LITERAL characters `A` and
 *      `z`, quietly changing what a rule matches — which is why they are
 *      translated rather than left to compile "successfully".
 *   3. INLINE FLAG GROUPS — `(?i)` mid-pattern, `(?i:…)`, `(?-i:…)`. Node 22's
 *      engine supports none of them (verified: all three throw "Invalid
 *      group"), and 37 of gitleaks' 222 rules use one, including
 *      `generic-api-key`, the broadest catch-all in the corpus.
 *
 *      ⚠️ THE TRANSLATION IS DELIBERATELY LOSSY, IN ONE DIRECTION ONLY. Every
 *      inline flag group is dropped and its positive flags are hoisted to the
 *      whole pattern. That makes a case-sensitive sub-expression
 *      case-INsensitive — `(?-i:A)` stops meaning "a capital A here" and starts
 *      meaning "an A of either case". The result therefore matches a SUPERSET
 *      of what gitleaks matches, never a subset.
 *
 *      That direction is the whole justification, and it is this project's own
 *      stated posture rather than a convenience: `internal/spool/redact.go`
 *      records it verbatim — *"It errs toward redacting. A false positive costs
 *      a responder some legibility in one shared line; a false negative puts a
 *      live credential in an incident timeline that many people can read and
 *      that is retained."* A widened rule can only over-redact. The alternative
 *      was dropping 37 rules including the catch-all, which under-redacts, and
 *      that is the failure that is not recoverable.
 *
 * Anything that STILL fails to compile is dropped and named in the generated
 * file's header, never silently coerced further: a regex patched until it
 * compiles is a regex that no longer means what gitleaks published.
 */
function toJsRegex(goSource) {
  let source = goSource;
  const flagSet = new Set();

  const addFlags = (chars) => {
    for (const c of chars) if ('ims'.includes(c)) flagSet.add(c);
  };

  // Leading inline flags, e.g. `(?i)` or `(?is)`.
  const leading = /^\(\?([ims]+)\)/.exec(source);
  if (leading) {
    source = source.slice(leading[0].length);
    addFlags(leading[1]);
  }

  // Any remaining inline flag GROUP or mid-pattern flag SETTING. Positive flags
  // hoist to the whole pattern; a negation is simply dropped (see above).
  source = source.replace(/\(\?(-?)([ims]+)\)/g, (_m, negated, chars) => {
    if (!negated) addFlags(chars);
    return '';
  });
  source = source.replace(/\(\?(-?)([ims]+):/g, (_m, negated, chars) => {
    if (!negated) addFlags(chars);
    return '(?:';
  });

  source = source.replace(/\(\?P</g, '(?<');
  source = source.replace(/\\A/g, '^').replace(/\\z/g, '$');

  const flags = [...flagSet].sort().join('');
  // Compile once here so a broken rule is a generation-time failure.
  new RegExp(source, flags);
  return { source, flags };
}

const config = parse(readFileSync(TOML_PATH, 'utf8'));
const rules = Array.isArray(config.rules) ? config.rules : [];

const compiled = [];
const dropped = [];
// gitleaks rules that match on a FILE PATH rather than on content (e.g.
// `pkcs12-file`). Landfall Edge redacts text, not a filesystem, so these have
// nothing to apply to. Named rather than silently skipped, so "221 of 222" is
// an accounted number instead of an unexplained gap.
const pathOnly = [];

for (const rule of rules) {
  if (typeof rule?.id !== 'string') continue;
  if (typeof rule.regex !== 'string') {
    if (typeof rule.path === 'string') pathOnly.push(rule.id);
    continue;
  }
  try {
    const { source, flags } = toJsRegex(rule.regex);
    compiled.push({
      id: rule.id,
      source,
      flags,
      // gitleaks sets this ONLY where the secret is a strict SUBSET of what the
      // pattern matched — one rule in the whole corpus does. Carried through
      // verbatim because it is the corpus's own statement about itself;
      // `src/redactors.ts` decides what that means for removal, and the short
      // version is that without this field the WHOLE match goes, because a
      // capture group is not a claim about where the secret is.
      secretGroup: typeof rule.secretGroup === 'number' ? rule.secretGroup : undefined,
    });
  } catch (error) {
    dropped.push({ id: rule.id, reason: error instanceof Error ? error.message : String(error) });
  }
}

compiled.sort((a, b) => a.id.localeCompare(b.id));
dropped.sort((a, b) => a.id.localeCompare(b.id));

const banner = `// GENERATED FILE — DO NOT EDIT BY HAND.
//
// Source of record: \`libs/edge-redaction/rules/gitleaks.toml\`, gitleaks' own
// published configuration, vendored verbatim under its MIT license (see
// \`rules/GITLEAKS-LICENSE\`). Regenerate with:
//
//     node libs/edge-redaction/rules/generate.mjs
//
// \`test/gitleaks-corpus.spec.ts\` re-runs the generator and asserts this file
// matches, so an updated corpus with a stale generated module fails the suite
// instead of silently shipping the old rules.
//
// Adopted, not written (T019, Principle I). trufflehog was DISQUALIFIED for
// this role: it is AGPL, and its distinguishing feature makes live network
// calls USING the discovered secret — unacceptable on a responder's laptop
// during an incident.
//
// Rules compiled: ${compiled.length} of ${rules.length}.
// Path-only rules, not applicable to text redaction: ${
  pathOnly.length ? pathOnly.join(', ') : 'none'
}.${
  dropped.length
    ? `\n// Rules dropped (did not compile as a JavaScript RegExp): ${dropped
        .map((d) => d.id)
        .join(', ')}.`
    : '\n// Rules dropped: none.'
}
`;

const body = `
/** One adopted detector. \`secretGroup\`, when present, is the capture group
 * holding the secret itself — the rest of the match is surrounding context that
 * stays readable. */
export interface GitleaksRule {
  readonly id: string;
  readonly source: string;
  readonly flags: string;
  readonly secretGroup?: number;
}

export const GITLEAKS_RULES: readonly GitleaksRule[] = ${JSON.stringify(
  compiled.map((r) =>
    r.secretGroup === undefined
      ? { id: r.id, source: r.source, flags: r.flags }
      : { id: r.id, source: r.source, flags: r.flags, secretGroup: r.secretGroup },
  ),
  null,
  2,
)} as const;
`;

writeFileSync(OUT_PATH, `${banner}${body}`);

// eslint-disable-next-line no-console
console.log(
  `edge-redaction: compiled ${compiled.length}/${rules.length} gitleaks rules -> ${OUT_PATH}` +
    (dropped.length ? `; dropped ${dropped.length}: ${dropped.map((d) => d.id).join(', ')}` : ''),
);
