// identifyDecision.ts — the pure "should identify() fire right now?" decision
// `useAnalytics.ts` wraps in a `useEffect`. Split into its own file (no React,
// no `useCurrentUser`) so it stays importable in isolation: `useCurrentUser`
// transitively reaches `apps/web/src/api/client.ts`, which uses
// `import.meta.env` and is therefore excluded from every test in this app
// (see that file's — and this app's jest.config.ts's — header comments).
// Keeping this decision here means `useAnalytics.test.ts` never has to touch
// that chain at all.

/** A UUID is never a valid analyticsId — defense in depth even though the
 * server only ever mints `lf_<16 hex>` (never a raw UUID). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IdentifyDecisionInput {
  available: boolean;
  analyticsId: string | null;
  alreadyIdentified: boolean;
}

/** Pure decision: should `identify()` fire right now? */
export function shouldIdentify(input: IdentifyDecisionInput): boolean {
  if (input.alreadyIdentified) return false;
  if (!input.available) return false;
  if (!input.analyticsId) return false;
  if (UUID_RE.test(input.analyticsId)) return false;
  return true;
}
