// diagnosis-scope.structural.spec.ts — feature 051, T007 / SC-004.
//
// SC-004 is a claim about the SHAPE of the code, not about a behaviour:
//
//   "...verified by an automated check that the agent's reachable-source set is
//    DERIVED FROM, not RESTATED ALONGSIDE, the platform's existing
//    configured-source listing."
//
// A behavioural test cannot check that. `buildLiveScope` could satisfy every
// case in `live-data.spec.ts` while carrying a hand-maintained
// `['cloudwatch', 'datadog']` inside it — the tests would stay green and the
// next provider (Coralogix #277, Azure #278, GCP #279) would still be invisible
// to the diagnosis agent until somebody remembered to edit this second list.
// That silent-omission failure is exactly the bug feature 051 exists to fix, so
// the guard against reintroducing it has to read the source.
//
// Precedent: feature 046's `signals/sc010-no-bespoke-wiring.spec.ts`, which
// likewise asserts what the code does NOT contain.

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../../..');
const LIVE_DATA = 'apps/core-api/src/diagnosis/live-data.ts';

const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf8');

/**
 * The source names the platform actually ships, read from the signals plugin
 * directory itself.
 *
 * Derived, not restated — deliberately, since restating a source list is the
 * very thing this file exists to forbid. When Coralogix lands as
 * `libs/signals/src/plugins/coralogix/`, it joins this guard automatically and
 * `if (source === 'coralogix')` becomes a test failure on the day the plugin
 * appears, with no edit here.
 */
function shippedSourceNames(): string[] {
  return readdirSync(resolve(REPO_ROOT, 'libs/signals/src/plugins'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

/** Strip comments — prose describing the mechanism is not the mechanism. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');
}

/**
 * The body of a top-level function, by brace matching from its declaration.
 *
 * Scoped to ONE function on purpose: `live-data.ts` also holds
 * `buildLiveDataPorts`, whose `'cloudwatch'` literals are the canonical
 * CloudFront-5xx resource routing (`LIVE_RESOURCES`) and are neither in scope
 * for SC-004 nor removable by it.
 */
function functionBody(src: string, declaration: string): string {
  const start = src.indexOf(declaration);
  if (start === -1) {
    throw new Error(`structural test is stale: "${declaration}" not found in ${LIVE_DATA}`);
  }

  // Step past the parameter list.
  let i = src.indexOf('(', start);
  for (let depth = 0; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) break;
  }

  // Then past the return-type annotation. `buildLiveScope` returns
  // `Promise<{ sources: string[]; operations: string[] }>`, so the first `{`
  // after the parameters belongs to a TYPE, not the body — take the first one
  // that is not nested inside `<...>`.
  let angle = 0;
  let open = -1;
  for (i++; i < src.length; i++) {
    const c = src[i];
    if (c === '<') angle++;
    else if (c === '>' && src[i - 1] !== '=') angle--;
    else if (c === '{') {
      if (angle === 0) {
        open = i;
        break;
      }
      // A `{` inside a type: skip the whole object type.
      for (let depth = 0; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) break;
      }
    }
  }
  if (open === -1) throw new Error(`no body found for "${declaration}" in ${LIVE_DATA}`);

  for (let depth = 0, j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(open + 1, j);
  }
  throw new Error(`unbalanced braces after "${declaration}" in ${LIVE_DATA}`);
}

/** Every single/double/backtick string literal in a chunk of code. */
function stringLiterals(code: string): string[] {
  return [...code.matchAll(/'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/**
 * Module-level `const NAME = '...'` / `const NAME = ['...', '...']` bindings.
 *
 * Resolved so that hoisting a literal out of the function cannot launder it:
 * `const CORALOGIX = 'coralogix'` referenced from the body is, for SC-004's
 * purposes, the same restated list as writing the string inline.
 */
function moduleConstants(src: string): Map<string, string[]> {
  const consts = new Map<string, string[]>();
  for (const m of src.matchAll(/^const\s+([A-Za-z0-9_$]+)(?::[^=]+)?\s*=\s*([^;]+);/gm)) {
    const literals = stringLiterals(m[2]);
    if (literals.length > 0) consts.set(m[1], literals);
  }
  return consts;
}

/**
 * Every string literal REACHABLE from a function body: the ones written in it,
 * plus those of any module constant it names. This is the set SC-004 constrains.
 */
function reachableLiterals(src: string, declaration: string): string[] {
  const clean = stripComments(src);
  const body = functionBody(clean, declaration);
  const found = new Set(stringLiterals(body));
  for (const [name, literals] of moduleConstants(clean)) {
    if (new RegExp(`\\b${name}\\b`).test(body)) {
      for (const literal of literals) found.add(literal);
    }
  }
  return [...found];
}

/**
 * The ONLY literals `buildLiveScope` is allowed to reach: the CloudFront-5xx
 * bootstrap default named in T007 ("no literal per-source string other than the
 * `'cloudwatch'` bootstrap default"), and that bootstrap's own two operations.
 *
 * Not a source list — a one-source exception with a recorded reason. Every other
 * source must arrive from `SignalsService.listPlugins`.
 */
// 20260906-204144-data-source-sdk: `kind` became a required descriptor field, so the two
// bootstrap descriptors name their kinds ('metrics', 'logs'). Kind vocabulary, not a source
// list: the one-line, reviewed, intentional addition the comment above describes.
const BOOTSTRAP_LITERALS = ['cloudwatch', 'getMetricStatistics', 'filterLogEvents', 'metrics', 'logs'];

describe('SC-004 — the diagnosis agent’s reachable-source set is DERIVED, not restated', () => {
  const literals = reachableLiterals(read(LIVE_DATA), 'export async function buildLiveScope');

  it('names no shipped source other than the cloudwatch bootstrap default', () => {
    const others = shippedSourceNames().filter((s) => s !== 'cloudwatch');
    // Guard against the guard silently covering nothing: if this ever empties,
    // the plugin directory moved and the check below stopped meaning anything.
    expect(others.length).toBeGreaterThan(0);
    expect(others).toContain('datadog');

    for (const source of others) {
      // Datadog reachable WITHOUT its name appearing here is the whole feature.
      expect(literals).not.toContain(source);
    }
  });

  it('reaches no string literal at all beyond the bootstrap default (a second source list cannot hide here)', () => {
    // Deliberately strict: an allow-list of three, not a deny-list of known
    // provider names. A deny-list only catches providers somebody thought of,
    // which is the same maintenance burden SC-004 is removing. If a legitimate
    // non-source literal is ever needed in this function, adding it here is a
    // one-line, reviewed, intentional act — which is the point of the friction.
    expect(literals.sort()).toEqual([...BOOTSTRAP_LITERALS].sort());
  });

  it('asks the platform which sources are configured instead of deciding for itself', () => {
    const body = functionBody(stripComments(read(LIVE_DATA)), 'export async function buildLiveScope');
    // The derivation itself: the per-organization listing feature 046 already
    // uses (FR-009 — "the same one the rest of the platform already uses").
    expect(body).toMatch(/signals\.listPlugins\(/);
    expect(body).toMatch(/plugin\.source/);
    // Sources are collected from that listing, never compared against a name.
    expect(body).not.toMatch(/source\s*[=!]==?\s*['"`]/);
  });
});

describe('SC-004 — the check would actually FAIL on special-casing (negative control)', () => {
  // AC: "Test would fail if a future edit added `if (source === 'coralogix') ...`
  // -shaped special-casing." Asserted against the analyser itself rather than by
  // breaking the real file, so the guarantee is checked on every run instead of
  // being taken on trust.
  const analyse = (fixture: string) => reachableLiterals(fixture, 'export async function buildLiveScope');

  it('catches an inline per-source branch', () => {
    const fixture = `
export async function buildLiveScope(signals, tenant) {
  const sources = new Set();
  if (tenant.source === 'coralogix') sources.add('coralogix');
  return { sources: [...sources], operations: [] };
}`;
    const literals = analyse(fixture);
    expect(literals).toContain('coralogix');
    // i.e. the strict assertion above would not have held.
    expect(literals.sort()).not.toEqual([...BOOTSTRAP_LITERALS].sort());
  });

  it('catches a per-source name hoisted into a module constant', () => {
    const fixture = `
const CORALOGIX = 'coralogix';
export async function buildLiveScope(signals, tenant) {
  return { sources: [CORALOGIX], operations: [] };
}`;
    expect(analyse(fixture)).toContain('coralogix');
  });

  it('catches a second hand-maintained source list', () => {
    const fixture = `
const KNOWN_SOURCES = ['cloudwatch', 'datadog', 'coralogix'];
export async function buildLiveScope(signals, tenant) {
  return { sources: KNOWN_SOURCES, operations: [] };
}`;
    const literals = analyse(fixture);
    expect(literals).toEqual(expect.arrayContaining(['datadog', 'coralogix']));
  });

  it('does NOT fire on a constant the function never references', () => {
    // The analyser must be scoped to what the function actually reaches, or it
    // would flag `buildLiveDataPorts`'s legitimate CloudFront-5xx routing and
    // this whole file would become noise somebody switches off.
    const fixture = `
const UNRELATED = 'coralogix';
export async function buildLiveScope(signals, tenant) {
  const plugins = await signals.listPlugins(tenant.tenantId);
  return { sources: plugins.map((p) => p.source), operations: [] };
}`;
    expect(analyse(fixture)).not.toContain('coralogix');
  });
});

// ---------------------------------------------------------------------------
// T012 — the same guarantee for the ROUTING half.
// ---------------------------------------------------------------------------
//
// Everything above constrains `buildLiveScope`: which sources a run may
// ADDRESS. That is only half of "a plugin registered after this feature ships
// is reachable with no further diagnosis-agent code change". The other half is
// whether a read for such a source is actually ROUTED to it — and T007 scoped
// `buildLiveDataPorts` out deliberately, because its `'cloudwatch'` literals are
// the canonical CloudFront-5xx resource map (`LIVE_RESOURCES`) and are neither
// in scope for SC-004 nor removable by it.
//
// Scoping it out is right; leaving it unchecked is not. A future edit could
// gate the generic route on `if (i.source === 'datadog' || ...)` — every test in
// `live-data.spec.ts` would stay green, `buildLiveScope` would stay derived, and
// the next provider would still be unreachable. That is the same
// silent-omission failure feature 051 exists to fix, one layer down.
//
// So this block constrains the routing surface with the narrowest assertions
// that catch it: the source gate must be DERIVED (the platform's own
// per-organization listing), and no source name may be compared, tested or
// listed as a literal. `LIVE_RESOURCES`'s resource keys and CloudWatch API
// nouns are untouched by all of it.
//
// Read alongside T011's fake-plugin test in `live-data.spec.ts`, which registers
// a provider that does not ship (`'fake-provider'` — deliberately not a
// directory under `libs/signals/src/plugins/`) and asserts the query and
// discover routes reach the plugin object itself, the two demonstrate the claim
// from both ends: behaviourally, an unshipped provider IS reached; structurally,
// there is no per-source branch that a NEW provider would require an edit to.
//
// Note on the analyser: `stringLiterals` above does not tokenize template
// literals containing `${...}` — `buildLiveDataPorts` has several, so its
// output there is unreliable. That is harmless for `buildLiveScope` (which
// reaches none, and where a future one would break the strict allow-list
// LOUDLY rather than silently), but it is why the assertions below match
// against the routing body directly instead of reusing `reachableLiterals`.

describe('SC-004 — the routing surface has no per-source branch either (T012)', () => {
  const ROUTING = 'export function buildLiveDataPorts';
  const body = functionBody(stripComments(read(LIVE_DATA)), ROUTING);

  it('gates on the platform’s own per-organization listing, not on a name it knows', () => {
    // The same derivation `buildLiveScope` uses (FR-009). A source is reachable
    // because the ORGANIZATION configured it, never because this file heard of it.
    // In a room that is the room's catalog: the organization's listing narrowed by what
    // the room attached (2026-10-04).
    expect(body).toMatch(/signals\.incidentCatalog\(/);
    expect(body).toMatch(/\.source === source/);
  });

  it('never compares a caller-supplied source against a string literal', () => {
    // `if (i.source === 'datadog')` / `if (read.source !== 'cloudwatch')` and
    // friends. Comparisons against a VARIABLE (`p.source === source`, the gate
    // asserted above) are the derived form and stay allowed.
    expect(body).not.toMatch(/source\s*[=!]==?\s*['"`]/);
    expect(body).not.toMatch(/['"`][^'"`]*['"`]\s*[=!]==?\s*[A-Za-z0-9_$.]*source/);
  });

  it('never tests a source for membership of a hand-written list', () => {
    // The array form of the same mistake: `['cloudwatch','datadog'].includes(...)`
    // or a `switch (i.source)`. Catching only `===` would leave the obvious
    // rewrite open.
    expect(body).not.toMatch(/\]\s*\.\s*(includes|indexOf|has)\s*\(\s*[A-Za-z0-9_$.]*source/);
    expect(body).not.toMatch(/switch\s*\(\s*[A-Za-z0-9_$.]*source\s*\)/);
  });

  it('names no shipped source but the CloudFront-5xx bootstrap default', () => {
    // Matched as a quoted literal so `LIVE_RESOURCES`'s resource keys
    // (`'cloudfront/5xxErrorRate'`) and CloudWatch's API nouns are unaffected —
    // the constraint is on SOURCE names only.
    const others = shippedSourceNames().filter((s) => s !== 'cloudwatch');
    expect(others).toContain('datadog');

    for (const source of others) {
      // Datadog routable WITHOUT its name appearing here is the whole feature.
      expect(body).not.toMatch(new RegExp(`['"\`]${source}['"\`]`));
    }
  });
});

describe('SC-004 — the routing checks would actually FAIL on special-casing (negative control)', () => {
  // As above, asserted against the matchers rather than by breaking the real
  // file, so each guarantee is re-checked on every run instead of taken on trust.
  const literalCompare = /source\s*[=!]==?\s*['"`]/;
  const membership = /\]\s*\.\s*(includes|indexOf|has)\s*\(\s*[A-Za-z0-9_$.]*source/;
  const switchOnSource = /switch\s*\(\s*[A-Za-z0-9_$.]*source\s*\)/;

  it('catches an inline per-source branch in the generic route', () => {
    expect(`if (i.source === 'coralogix') return legacyCoralogixRead(i);`).toMatch(literalCompare);
  });

  it('catches a negated per-source branch', () => {
    expect(`if (read.source !== 'cloudwatch') return { error: 'unsupported' };`).toMatch(literalCompare);
  });

  it('catches an allow-list membership test', () => {
    expect(`if (!['cloudwatch', 'datadog'].includes(i.source)) return { error: 'x' };`).toMatch(membership);
  });

  it('catches a switch over the source', () => {
    expect(`switch (i.source) { case 'datadog': return dd(i); }`).toMatch(switchOnSource);
  });

  it('does NOT fire on the derived gate the real code uses', () => {
    // The check has to leave the correct implementation alone, or it is just a
    // tax on the next person to touch this file.
    const derived = `(await signals.listPlugins(tenant.tenantId)).some((p) => p.source === source)`;
    expect(derived).not.toMatch(literalCompare);
    expect(derived).not.toMatch(membership);
    expect(derived).not.toMatch(switchOnSource);
  });

  it('does NOT fire on the CloudFront-5xx resource keys the bootstrap legitimately names', () => {
    const canonical = `'cloudfront/5xxErrorRate': metric('AWS/CloudFront', '5xxErrorRate', CF_DIMS),`;
    expect(canonical).not.toMatch(literalCompare);
    expect(canonical).not.toMatch(new RegExp(`['"\`]datadog['"\`]`));
  });
});
