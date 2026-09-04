// injection-tokens.ts — feature 20260904-095747. Dependency-free tokens for the
// two vetting services that OTHER modules resolve lazily through `ModuleRef`.
//
// WHY TOKENS AND NOT THE CLASSES. `ModuleRef.get(SomeService)` needs the class
// VALUE, and importing that value from `edge/` or `scribe/` re-creates the
// require cycle the lazy resolution exists to avoid (`admission.service` →
// `participant-actor.service` → `edge.service`; `app-module-graph.spec.ts`
// caught it as "ParticipantActorService (?, PrismaService)" — the `?` is the
// half-loaded `EdgeService`). A Symbol in a file that imports nothing breaks
// the ring; `VettingModule` aliases each token to the real provider.
export const ADMISSION_SERVICE = Symbol('ADMISSION_SERVICE');
export const GOVERNANCE_SERVICE = Symbol('GOVERNANCE_SERVICE');
