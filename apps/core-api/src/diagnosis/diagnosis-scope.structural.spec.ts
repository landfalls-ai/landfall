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
const BOOTSTRAP_LITERALS = ['cloudwatch', 'getMetricStatistics', 'filterLogEvents'];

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
