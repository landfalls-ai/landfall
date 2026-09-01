// Re-export shim — the implementation moved to `@landfall/warroom-ui`
// (Landfall Edge T015).
//
// The war-room React surface was extracted so the Electron panel can render the
// same code (plan.md's Structure Decision). These seven api modules went with
// it because the surface calls them directly, and leaving copies behind would
// be two clients for one wire contract.
//
// The shim exists so `apps/web` is BYTE-BEHAVIOURALLY UNCHANGED, which is what
// T017 measures: `api/index.ts` still re-exports `./assistants`, and every
// existing `from '../api/assistants'` import in this app still resolves to exactly
// the same symbols. An extraction that also churned forty unrelated import
// statements would make a regression ambiguous between "the move broke it" and
// "one of the rewrites was wrong".
export * from '@landfall/warroom-ui/src/api/assistants';
