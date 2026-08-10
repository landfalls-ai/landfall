# Research: Widen the Structural Shared-Credential Guard

## R1: What pattern actually would have caught issue #290's defect?

**Finding, verified against the tree**: The existing SC-002 block in `no-env-credentials.spec.ts`
(lines 61-83) already scans all of `libs`+`apps` for `createPluginRegistry({ aws: config.aws })`
/`this.config.` call shapes — but that pattern **does not match** issue #290's defect. The
pre-fix code was `new AwsRemediationAdapter({ ...this.config.aws, allowProd:
this.config.remediationAllowProd })` (`remediation.service.ts:63-66`) — a direct class
construction from `this.config.aws`, never a call to `createPluginRegistry` at all.
`AwsRemediationAdapter` is a **write** adapter (`libs/remediation`), architecturally separate
from the **read**-side `PluginRegistry`/plugin family SC-002's pattern targets.

**Decision**: The widened check needs a **second, additive pattern** alongside SC-013's existing
`process.env.AWS_*` regex — one that catches `this.config.aws` / `this.config.awsClientConfig`
(a class reading `AppConfigService`'s AWS getters directly through an injected `this.config`)
outside a short, explicit allowlist. This is additive to SC-013's block, not a replacement of
SC-002's block (which stays exactly as it is — FR-008).

**Rationale**: The story's design constraint ("a rule that finds egress sites from the tree, e.g.
any source constructing an AWS/Datadog SDK client or reading `config.aws`") already named this
exact shape. Verifying it against the actual pre-fix code confirms `this.config.aws` access,
not `createPluginRegistry`, is the missing pattern — grounding the fix in what actually happened
rather than guessing.

**Alternatives considered**: Extending SC-002's `createPluginRegistry(...)` regex to also match
`new \w+Adapter\(` would be far too broad (matches every adapter constructor in the codebase,
credentialed or not) and wouldn't scope to AWS/Datadog specifically. Rejected.

## R2: `config.aws` vs `config.awsClientConfig` — does the field name distinguish "our infra" from "a tenant's"?

**Finding, verified against `libs/config/src/app-config.service.ts:324-359`**: **No.**
`awsClientConfig` is *derived from* `this.aws` (same four env vars: `AWS_ENDPOINT_URL`,
`AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) — reshaped for direct SDK-constructor
consumption (omits unset fields instead of passing `undefined`, which would defeat the SDK's
default credential chain). They are the **same underlying process-wide AWS identity**, just two
different call shapes. An earlier hypothesis (that `awsClientConfig` might mark "legitimately
process-wide" and `aws` might mark "should be per-tenant") is **rejected — verified false**, and
recording this here matters because the wrong assumption would have produced a check with a hole
exactly the shape of the original bug (any future defect that happened to call `.awsClientConfig`
instead of `.aws` would have silently passed).

**Decision**: Distinguish "Landfall's own infrastructure" from "a tenant's" by **which file** does
the reading, not by which getter it calls. Both getters read the platform's own AWS identity by
design (LocalStack in dev, the EC2 instance role or explicit deploy-time keys in a real
environment — see `aws-remediation-adapter.ts`'s own header comment on this exact point). Whether
that identity is the *correct* one to use is a property of *what the calling code does with it* —
serve Landfall's own secret store / object store (legitimate), or act on behalf of one specific
tenant's infrastructure (must instead resolve per-tenant) — not a property discoverable from the
getter name alone.

## R3: The full, verified set of every current consumer of `config.aws`/`config.awsClientConfig`/`process.env.AWS_*` in `libs`+`apps`

Ran the equivalent of the widened scan by hand against the current tree (post-issue-#290-fix) to
enumerate every site the new check must classify correctly:

| File | What it does | Classification |
|---|---|---|
| `apps/core-api/src/object-store/s3-object-store.ts` | Constructs an `S3Client` from `config.awsClientConfig` for Landfall's own artifact/recording storage bucket | **Exempt** — Landfall's own infrastructure |
| `apps/core-api/src/integrations/aws-secrets-manager-backend.ts` | Constructs a `SecretsManagerClient` from `config.awsClientConfig` — the secret store itself; a tenant credential cannot bootstrap the thing that stores tenant credentials | **Exempt** — Landfall's own infrastructure |
| `apps/core-api/src/remediation/*` (post-084) | Resolves credentials per-tenant via `TenantCredentialResolver`, never reads `config.aws` directly (issue #290's fix) | **Covered, and clean** — this is the proof the check works (R-tests below) |
| `apps/core-api/src/integrations/integrations.module.ts:57` | A **comment** documenting the pattern, not code | Not a real hit — the existing `grep()` helper already skips comment lines; confirmed no change needed |
| `libs/signals/src/proxy/proxy.ts:59` | `if (config.aws) registry.register(new CloudWatchPlugin(config.aws))` — `config` here is `SignalsProxyConfig`, a **plain parameter of `createPluginRegistry(config)`**, never `this.config` off an injected `AppConfigService`. The per-tenant-vs-global question is decided by *who calls* `createPluginRegistry` and *what they pass* (SC-002's existing block already covers exactly that call site) | **Not a match for the new `this.config.aws` pattern** — different type, no `this.` prefix; confirms the new pattern must specifically require `this.config.` (or an equivalent injected-config receiver), not a bare `config.aws` that could belong to any locally-scoped parameter |
| `apps/core-api/src/integrations/aws-onboarding-info.service.ts:82` | `process.env.AWS_REGION` — a **region hint** for an onboarding suggestion (feature 081), not a credential (no access key, no secret) | **Out of scope** — the guard's own regex already only matches `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_SESSION_TOKEN`, not `AWS_REGION`; no change needed, confirmed by re-reading the existing pattern |
| `libs/simulation/src/cli.ts`, `libs/simulation/src/ctf/cli.ts`, `libs/simulation/src/ctf/live-traffic.ts` | Read `process.env.AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` directly, with a `?? 'test'` LocalStack-dummy-credential fallback — these are **operator-run CLI scripts** for the local simulation/CTF harness, never invoked by the running product | **Exempt** — Landfall's own dev/test harness, explicitly named in the source issue |
| `libs/config/src/app-config.service.ts:324-359` | The `.aws`/`.awsClientConfig` getters themselves, containing `this.get('AWS_ACCESS_KEY_ID')` etc. — the **one legitimate place** these env vars are meant to be read, by design (the whole point of a typed config service) | **Exempt** — the definition site; not previously in scope only because `libs/config` was never in the old `TELEMETRY_DIRS`, and would become a **guaranteed false positive** on the string-literal sub-check the moment scope widens to all of `libs` without this exemption — caught here, before it could ship as a broken/noisy check |

**Decision**: The exemption set is exactly `{apps/core-api/src/object-store,
apps/core-api/src/integrations/aws-secrets-manager-backend.ts, libs/simulation, libs/config/src}`
— four items, each justified above, each to be recorded as an in-code comment (FR-007) at the
point the exemption is declared.

## R4: Allowlist-of-checked-directories (today) vs. allowlist-of-exempt-directories (proposed) — which one satisfies FR-003?

**Decision**: **Invert the list.** Today's `TELEMETRY_DIRS` is an *allowlist of what gets
checked* — a new directory is invisible to the guard until someone remembers to add it, which is
exactly how `apps/core-api/src/remediation` went unguarded. The widened check instead scans the
same broad footprint the other three blocks in this file already use (`['libs', 'apps']`) for the
credential-shaped patterns (R1's new `this.config.aws`/`this.config.awsClientConfig` pattern, plus
SC-013's existing `process.env.AWS_*`/string-literal patterns), and treats everything as **covered
by default** except the four items in R3's exemption set. A new directory added later — like
`apps/core-api/src/remediation` was — is automatically in scope with zero list maintenance,
satisfying FR-003 directly.

**Rationale**: This is the "prefer a rule that finds egress sites from the tree" option the source
issue names as preferred over "a literal list [that] must fail closed when a new app/lib directory
appears." An exempt-list still requires human judgment for the four legitimate cases, but the
failure mode is now inverted in the safe direction: an *unreviewed new exemption* is a visible,
deliberate addition to a short, commented list in a PR diff (someone has to argue for it) — the
old failure mode was an *unreviewed new integration* silently landing with no indication it needed
to be added anywhere. The four-item exempt list is short enough that its own drift risk is low and
inspectable at a glance; growing to dozens of entries would be a signal to revisit this decision,
recorded as a note rather than solved speculatively now.

**Alternatives considered**:
1. *A fully derived rule with zero maintained list at all* (e.g., "flag any `this.config.aws`
   access unless the file is also proven to call `TenantCredentialResolver`"). Rejected for this
   story as over-engineered: distinguishing "legitimately Landfall's own infra" from "should have
   gone through the resolver but didn't" by structural inference alone would require modeling
   which classes are DI-constructed as tenant-scoped services versus process-wide singletons —
   a much larger static-analysis undertaking than the four-line exemption list, for a benefit
   (avoiding four commented lines) that doesn't justify the complexity. The current design already
   satisfies FR-003's literal requirement (new directories are covered without list maintenance);
   only the four already-known exemptions are hand-maintained, and each is justified in-code.
2. *Leave `TELEMETRY_DIRS` as an allowlist and simply add `apps/core-api/src/remediation` to it.*
   Rejected — this is exactly the "extending the literal" option the source issue calls out as
   inferior, and does nothing for the *next* unlisted directory; it would satisfy this story's
   letter but not its purpose.

## R5: Demonstrating SC-001/SC-002 (the widened check catches the pre-084 defect, and reports clean post-084)

**Decision**: The PR for this story includes, in its description (not as a permanently-committed
fixture), the output of running the widened `no-env-credentials.spec.ts` against a scratch
checkout of the commit immediately before issue #290 (084)'s fix merged, showing it reports
`apps/core-api/src/remediation/remediation.service.ts:64`; and the output of running it against
the current tree (with 084's fix in place), showing zero findings for that file. Feature 084's own
`research.md`/`plan.md` already pin the exact pre-fix line (`remediation.service.ts:63-66`), so
this is a verification step against already-known ground truth, not new investigation.

**Rationale**: A permanently-checked-in "old broken code" fixture file would itself need to be
exempted from every other structural check in the repo (a maintenance burden and a confusing
precedent — "why is there deliberately-bad code in this tree?"). Git history already holds the
pre-fix commit; demonstrating against it and discarding the scratch checkout is lower-cost and
leaves no trace requiring its own justification.

**Sequencing note**: This story (085) is independent of story 1 (issue #290, `specs/084-*`) per
the source issue's explicit instruction, and this plan does not require 084 to have merged first.
If 085 merges before 084, the widened guard will fail CI on `main`/`dev` at exactly
`remediation.service.ts:64` — that failure **is** this story's proof of correctness, not a defect
to suppress. Per the source issue: "land it red-with-a-skip plus a linked follow-up, or sequence
it after story 1; either is fine, silently narrowing the rule to keep CI green is not." This plan
records the choice as an implementation-time call (tasks.md), not a spec-time one, since it depends
on which of 084/085 actually merges first in practice.
