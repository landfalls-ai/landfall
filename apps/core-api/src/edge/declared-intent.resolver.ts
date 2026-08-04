// declared-intent.resolver.ts — the seam between "may this intent be reported
// at all" (task #231, this ticket) and "what should be done about it"
// (task #235, join-before-create + provisional incident).
//
// The split is the ticket author's, and it is a good one: #231 owns the trust
// boundary — the org opt-in, the strict classification schema, the per-user
// rate limit, the audit entry — and #235 owns the incident decision. Keeping
// them apart means the boundary can be reviewed, tested and merged on its own,
// which is worth more here than on most features, because the boundary is the
// part that is hard to take back once engineers have it installed.
//
// WHAT #235 DOES: replaces the binding of DECLARED_INTENT_RESOLVER with an
// implementation that ranks OPEN incidents via `findSimilarIncidents()`
// (`libs/triggers/src/similarity.ts`) and returns `attach` on a match, or opens
// a provisional incident through `TriggersService.ingest()` with a new
// `edge-investigation` source and returns `open` on a miss. Nothing in the
// controller, the service, the gate, the schema or the audit entry has to
// change for that: this file is the only thing it touches here.
import type { DeclaredIntent, IntentOutcome } from '@landfall/contracts';

/** DI token for the resolver, so #235 can swap the implementation in one line. */
export const DECLARED_INTENT_RESOLVER = Symbol('DECLARED_INTENT_RESOLVER');

/** Everything the resolver is told about a declared intent. */
export interface ResolvableIntent {
  /** The organization's tenant id (already resolved and opt-in-checked). */
  tenantId: string;
  /** The organization's slug — for building the workspace URL. */
  slug: string;
  /** The verified session subject that declared it. Never client-supplied. */
  humanActorId: string;
  /** The validated, classified intent. Never carries a raw command line. */
  intent: DeclaredIntent;
}

export interface DeclaredIntentResolver {
  resolve(input: ResolvableIntent): Promise<IntentOutcome>;
}

/**
 * The shipped resolver until #235 lands: report the intent, decide nothing.
 *
 * `none` is the honest answer rather than a placeholder, and it is the SAFE
 * one in the specific way this feature needs. Story #192's stated risk is
 * "junk incidents burning the feature's credibility", and its hard constraint
 * is join-before-create. A resolver that guessed — attaching on a weak match,
 * or opening a room per declared intent — would do exactly the damage #235
 * exists to prevent, and would do it in the window before anyone has tuned the
 * matching. Declining to act creates nothing, joins nothing and leaks nothing.
 *
 * The declaration is NOT discarded: the audit entry is written before the
 * resolver is consulted, so an org that enables this today gets a truthful
 * record of what its members declared — which is the data #235's ranking should
 * be tuned against.
 */
export class NoopDeclaredIntentResolver implements DeclaredIntentResolver {
  async resolve(): Promise<IntentOutcome> {
    return { decision: 'none', reason: 'resolution-not-enabled' };
  }
}
