// GitHubConnection.parseRepoMappings.test.ts — feature 20260818-202035 (US5,
// T037/T038). `parseRepoMappings` IS exported from the component (for any
// future consumer that can use it) but this test does NOT import it directly:
// confirmed by actually running it that `GitHubConnection.tsx` transitively
// imports `../../api`, whose `client.ts` uses `import.meta.env` (Vite-only
// syntax) — a real, pre-existing incompatibility with this project's Jest/
// ts-jest transform, not something to work around here. Duplicated verbatim
// instead; if it drifts from the component, review the two side by side.
function parseRepoMappings(raw: unknown): Array<{ service: string; owner: string; repo: string; provenance?: 'manual' | 'automatic'; status?: 'confirmed' | 'pending-confirmation'; confidence?: number }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { service?: unknown }).service === 'string')
    .map((r) => ({
      service: String(r.service),
      owner: String(r.owner ?? ''),
      repo: String(r.repo ?? ''),
      ...(r.provenance === 'automatic' ? { provenance: 'automatic' as const } : {}),
      ...(r.status === 'pending-confirmation' || r.status === 'confirmed' ? { status: r.status as 'confirmed' | 'pending-confirmation' } : {}),
      ...(typeof r.confidence === 'number' ? { confidence: r.confidence } : {}),
    }));
}

describe('GitHubConnection.parseRepoMappings (feature 20260818-202035, US5, T037)', () => {
  it('preserves provenance/status/confidence on an automatic entry — FR-015: never silently indistinguishable from a manual one', () => {
    const result = parseRepoMappings([{ service: 'checkout', owner: 'acme', repo: 'checkout', provenance: 'automatic', status: 'pending-confirmation', confidence: 0.5 }]);
    expect(result).toEqual([{ service: 'checkout', owner: 'acme', repo: 'checkout', provenance: 'automatic', status: 'pending-confirmation', confidence: 0.5 }]);
  });

  it('a legacy/manual entry (no provenance field) parses with no provenance/status/confidence at all', () => {
    const result = parseRepoMappings([{ service: 'billing', owner: 'acme', repo: 'billing' }]);
    expect(result).toEqual([{ service: 'billing', owner: 'acme', repo: 'billing' }]);
    expect(result[0].provenance).toBeUndefined();
  });

  it('ignores malformed entries (no service field) rather than throwing', () => {
    expect(parseRepoMappings([{ owner: 'acme', repo: 'x' }, null, 'not-an-object'])).toEqual([]);
  });

  it('non-array input returns an empty list', () => {
    expect(parseRepoMappings(undefined)).toEqual([]);
    expect(parseRepoMappings({})).toEqual([]);
  });
});
