// vendor-status-matcher.ts — specs/20260825-vendor-status-watch (research.md R8, FR-005/FR-006/FR-009).
//
// Deterministic, explainable matching — NOT LLM/embedding-based (R8's own reasoning): a per-
// provider alias/keyword table matched case-insensitively (substring/token) against each
// candidate `external_dependency` element's `elementKey`/`title`/`summary`, scoped to elements
// the org has actually confirmed exist (`status: 'active'`, S6 — `listExternalDependencies`
// already applies this filter). Confidence is carried through verbatim from the element (no
// finer-grained score exists, R1). Every match records a `MatchReasoning` string naming exactly
// which alias matched which element field (FR-009) — the mechanism will need tuning, and a match
// nobody can explain cannot be tuned.
import type { ArchitectureElement } from '@landfall/architecture-map';
import { VENDOR_STATUS_PROVIDER_CONFIG, type VendorStatusProvider } from '@landfall/contracts';
import type { VendorAdvisoryRow } from '@landfall/signals';

export interface VendorStatusMatchCandidate {
  element: ArchitectureElement;
  matchReasoning: string;
}

function normalize(value: string): string {
  return value.toLowerCase();
}

/** True when `haystack` contains `needle` as a case-insensitive substring (FR-005: scoped
 * matching, never on provider identity alone — this is always called with a SPECIFIC alias or
 * component name, never the bare provider id). */
function containsToken(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return normalize(haystack).includes(normalize(needle));
}

/**
 * Match one advisory against a tenant's mapped external dependencies (research.md R8).
 *
 * FR-005: matching accounts for the scope a provider states (the advisory's own
 * `affectedComponents[].name`) — a provider-name-only alias never matches on its own UNLESS the
 * advisory's impact is broad enough that the provider's own top-level aliases are themselves
 * listed as component names (the common Statuspage.io shape for an org-wide event).
 *
 * Returns one candidate per matching element (an advisory can affect several of an org's
 * mapped dependencies); an advisory with `impact: 'none'` (informational/maintenance) or no
 * affected components never matches (FR-004's "irrelevant advisories stay quiet" spirit,
 * User Story 2 scenario 3).
 */
export function matchAdvisory(
  advisory: VendorAdvisoryRow,
  candidates: readonly ArchitectureElement[],
): VendorStatusMatchCandidate[] {
  if (advisory.impact === 'none') return [];
  const providerConfig = VENDOR_STATUS_PROVIDER_CONFIG[advisory.provider as VendorStatusProvider];
  if (!providerConfig) return [];

  // FR-005: matching MUST take account of the scope a provider states, and MUST NOT match on
  // provider identity alone. An advisory that names no affected component has stated NO scope —
  // refusing here is what keeps a bare "cloudflare" org dependency from matching every
  // Cloudflare advisory regardless of which Cloudflare product it actually names.
  const componentNames = advisory.affectedComponents.map((c) => c.name).filter((n) => n.length > 0);
  if (componentNames.length === 0) return [];

  // The full alias set for THIS advisory: the provider's own registered aliases (so an org
  // dependency literally named "cloudflare"/"cdn" still matches a component the provider calls
  // something else) plus every affected component's own name verbatim.
  const aliases = [...providerConfig.aliases, ...componentNames];

  const results: VendorStatusMatchCandidate[] = [];
  for (const element of candidates) {
    // Defense in depth (S6): the caller (`ArchitectureMapService.listExternalDependencies`)
    // already filters to `elementType='external_dependency' AND status='active'`, but the
    // matcher states its own scope explicitly rather than trusting a caller invariant silently.
    if (element.elementType !== 'external_dependency') continue;
    if (element.status !== 'active') continue;
    const fields: Array<{ name: 'elementKey' | 'title' | 'summary'; value: string }> = [
      { name: 'elementKey', value: element.elementKey },
      { name: 'title', value: element.title },
      { name: 'summary', value: element.summary },
    ];
    let matched: { alias: string; field: string } | undefined;
    for (const alias of aliases) {
      for (const field of fields) {
        if (!field.value) continue;
        if (containsToken(field.value, alias)) {
          matched = { alias, field: field.name };
          break;
        }
      }
      if (matched) break;
    }
    if (!matched) continue;
    // The component-name half of the reasoning is present only when the alias that matched
    // came from the advisory's own component list, not the provider's static registry — FR-009
    // must name "which part of which advisory", not just "which provider".
    const fromComponent = componentNames.some((c) => normalize(c) === normalize(matched!.alias));
    const matchReasoning = fromComponent
      ? `advisory component '${matched.alias}' matched alias against element.${matched.field} '${elementFieldValue(element, matched.field)}'`
      : `advisory provider '${providerConfig.displayName}' alias '${matched.alias}' matched element.${matched.field} '${elementFieldValue(element, matched.field)}'`;
    results.push({ element, matchReasoning });
  }
  return results;
}

function elementFieldValue(element: ArchitectureElement, field: string): string {
  if (field === 'elementKey') return element.elementKey;
  if (field === 'title') return element.title;
  return element.summary;
}
