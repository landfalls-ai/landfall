# Research: Audio Recording Egress + Retention for Voice (feature 051)

Decisions, the alternatives that were rejected, and the evidence Constitution Principle I requires
(what open-source / adopted component was evaluated for each infra-shaped concern, and why anything
built was built).

---

## 1. Principle I — buy/adopt over build, per capability area

| Capability | Adopted | Built | Rejected, with reason |
|---|---|---|---|
| Byte storage | The **existing S3-compatible object store** behind feature 025's `ObjectStore` port (LocalStack `s3` in dev/CI, S3 or MinIO in prod, via `AppConfigService.aws`) | nothing | **Postgres `bytea` / large objects** — puts tens of gigabytes of media in the transactional store, bloats backups and WAL, and makes streaming a chunk a database read. **A second S3 client** for voice — the issue's guardrail explicitly forbids "adding a second one". **A media-store SaaS** (Mux, Cloudflare Stream) — a new external credential and a new data processor for the most sensitive artifact the platform holds; forbidden by GR-003 and a poor trade for storing opaque blobs. |
| Scheduling the expiry sweep | **`@nestjs/schedule`** (`@Cron`), already a dependency and already used by `SloEvaluatorService`, `McpSweepService` and `DomainClaimService` | nothing | **Temporal** — the constitution's own candidate for workflow, and correct for multi-step business workflows; an hourly, single-step, idempotent delete loop is not one, and adopting Temporal for it would add a server, a worker and a deployment to every environment. **BullMQ / a queue** — same objection, plus it would add durable per-recording jobs whose state can disagree with the ledger. **A Kubernetes `CronJob`** — would not run on the Fly.io or AWS-EC2 deployment paths (035) and would need its own image and database credential. **S3 Object Lifecycle rules** — evaluated seriously; see §3. |
| Cross-replica single-flight | The **existing Redis** connection, `SET NX PX` + owner-checked release, copying `SloBurnRateCache.acquireTick`/`releaseTick` verbatim in shape | nothing | A **leader-election library** or a Postgres advisory lock — heavier than needed, because correctness here does **not** depend on the lock (the sweep is idempotent); the lock only avoids duplicated work. Following the SLO evaluator's precedent also means a Redis outage degrades to "run anyway", which is safe here for the same reason. |
| Tenant isolation of the ledger | **PostgreSQL row-level security**, `FORCE ROW LEVEL SECURITY` + the `app.tenant_id` GUC, identical in shape to `integration_configs` (0017), `slo_definitions` (0011) and `incidents` (0001) | nothing | Application-only filtering — every other tenant table in this repo is RLS-protected and a media index is not the place to start making exceptions. |
| Cross-tenant enumeration for the sweep | A **`SECURITY DEFINER` tenant-id-only routine**, copying `landfall_list_slo_tenant_ids` (migration 0012) | the routine itself (≈6 lines of SQL) | Nothing to adopt — this is a Postgres idiom, and the repo already has two instances of it (`landfall_resolve_tenant_by_slug` in 0006, `landfall_list_slo_tenant_ids` in 0012). See §5 for why skipping it is a **known, previously-shipped bug**. |
| Rate limiting the upload | **`@nestjs/throttler`**, already globally registered, with a per-route `@Throttle` override exactly as feature 048 did for `stream/:sessionId/chunk` | nothing | A bespoke token bucket. |
| Content-type policy | nothing to adopt | a small pure allow-list in `libs/voice` | **Reusing `checkUploadPolicy` from `libs/artifacts`** — considered and rejected: its allow-list is documents and images, its cap is 5 MiB, and widening it to admit audio would silently permit audio uploads through the *artifact* endpoint, which has no consent gate. Two policies for two trust contexts is the correct shape; the *port* is shared, the *policy* is not. |
| Magic-byte / codec sniffing of uploaded audio | nothing | nothing | **`file-type` / `music-metadata`** — evaluated. Rejected because the bytes are never executed, never rendered as active content, and are served back with the declared type and `no-store`; sniffing would add a dependency to defend against a threat (a member of the incident uploading a mislabelled blob to themselves) that the allow-list already bounds. Revisit if audio is ever rendered by anything other than an `<audio>` element. |

**What is actually built** is the Landfall-specific part and nothing else: the rule that a recording's
retention terms are fixed at consent time and can only ever descend, and the ledger-before-bytes ordering
that makes "we know what audio exists" true. Neither is available off the shelf, and both are exactly the
kind of core-domain logic Principle I says to build.

---

## 2. Decision: the object-store port is extracted and shared, and gains `delete`

**Chosen**: move `object-store.port.ts` + `s3-object-store.ts` from `apps/core-api/src/artifacts/` into a
new `apps/core-api/src/object-store/` module that exports the `ObjectStore` DI token; `ArtifactsModule` and
`VoiceModule` both import it. Add one method: `delete(key): Promise<void>`, idempotent (a missing key is
success).

**Why**: the issue's guardrail is literal — "Reuse the 025 object-store path rather than adding a second
one". Leaving the port inside `ArtifactsModule` and importing across module boundaries would work but would
leave the port's ownership implying artifacts-only, and its own doc comment currently says so ("no listing,
no delete — retention/lifecycle is a deploy-time concern per the spec's scope boundary"). This feature *is*
the change of that boundary, so the comment must change with it.

**Why `delete` and not `list`**: a prefix listing would let the sweep discover objects the ledger does not
know about — which sounds like a safety net and is actually the opposite: it would make the sweep's
behaviour depend on the bucket's contents rather than on a tenant-scoped, RLS-protected record, and a
listing under a tenant prefix is a cross-tenant capability the application does not otherwise have.
Deterministic keys plus a ledger chunk count make listing unnecessary: the sweep knows the keys are
`…/{recordingId}/0.webm` … `…/{recordingId}/{n-1}.webm`.

**Rejected**: a separate `VoiceObjectStore` port; a second `S3Client`; extending the port with a
`deletePrefix` (needs listing, same objection).

---

## 3. Decision: retention is enforced by the application, with S3 lifecycle as a documented backstop

**Chosen**: an hourly in-process sweep reading the ledger.

S3 Object Lifecycle rules are the textbook answer, were evaluated first, and lose on three independent
grounds:

1. **Per-tenant windows do not fit prefix rules.** A lifecycle rule expires objects under a prefix after N
   days. The prefix contains a tenant id, so honouring per-organization retention means one rule per
   organization, against a **1,000-rule limit per bucket**, mutated by application code holding
   `PutBucketLifecycleConfiguration` — i.e. the application would need write access to bucket
   configuration, which is a far worse privilege than `DeleteObject` on a prefix.
2. **It is untestable where everything else is tested.** LocalStack's lifecycle expiration is not
   dependable, so the single most important guarantee in this feature ("audio is actually gone") could not
   be asserted in the Testcontainers suite. Every other guarantee in this repo is asserted against real
   infrastructure; this one would be asserted against a comment.
3. **It cannot answer the product's question.** Playback needs to distinguish "expired" from "never
   existed" (FR-016). A lifecycle rule deletes silently and tells the application nothing, so the API would
   have to report a missing object as "not found" — which is both less useful and less honest.

**Retained as a backstop**, documented in `quickstart.md`: a bucket-level lifecycle rule at the platform
*maximum* window (90 days) under the `tenants/*/incidents/*/recordings/` prefix catches anything the
application ever fails to delete. It is defence in depth, never the mechanism, and it is safe precisely
because it is set at the ceiling — it can never delete audio earlier than the consented window.

---

## 4. Decision: a durable ledger table, not a timeline projection

**Chosen**: `voice_recordings`, tenant-scoped and RLS-protected (migration `0027`).

**Rejected — project the ledger from `voice.recording_started` / `_stopped` events.** It is the more
event-sourced-looking answer and it fails on two counts:

- **The sweep's question is cross-tenant.** "Which audio anywhere is past its expiry" would mean folding
  every incident timeline in every organization, every hour — precisely the O(n) full-tenant scan feature
  047 (issue #122) was written to remove. An indexed `expires_at` column answers it with one query.
- **Deletion is not an event the incident produced.** "The bytes are gone" is an observed outcome of a
  `DeleteObject` call. Recording it on the timeline afterwards (which this feature does, via
  `voice.recording_expired`) is right; using the timeline as the *index that drives* the deletion is not,
  because the timeline cannot represent the intermediate state "we tried and half of them are gone".

The relationship between the two is stated explicitly rather than fudged: the **timeline** is truth about
what happened and under what terms; the **ledger** is authoritative for exactly one question the timeline
cannot answer — do these bytes still exist. Principle IV is satisfied because nothing about the incident's
history is *only* in the ledger.

**Rejected — Redis as the index.** Not durable enough to be the only record of what must be deleted.

---

## 5. The cross-tenant enumeration footgun (this repo has shipped this bug before)

Migration `0012_slo_tenant_discovery` exists because `SloEvaluatorService.evaluateAll()` was **silently
no-oping in production**: `slo_definitions` is `FORCE ROW LEVEL SECURITY`, and a bare cross-tenant `SELECT`
under the least-privilege `landfall_app` role (production's `DATABASE_URL` role, 0006) returns **zero rows,
not all rows**. The scheduled job looked healthy and did nothing.

A retention sweep that silently does nothing is worse than a burn-rate evaluator that silently does
nothing: it means audio accumulates forever while the product reports a retention policy. This feature
therefore ships the same fix pre-emptively — `landfall_list_expiring_voice_recording_tenant_ids(cutoff)`,
`SECURITY DEFINER`, `SET search_path = public`, returning **only** tenant ids and never row data, granted to
`landfall_app` — and then re-enters RLS via `withTenant` for the actual per-tenant read.

This is also why SC-005 is asserted in the Testcontainers suite rather than by unit test: the dev
`DATABASE_URL` is a superuser (see the repo's known "RLS is inert on dev" caveat), so a unit or dev-database
test would pass regardless of whether the routine exists.

---

## 6. Decision: ledger before bytes, and bytes before ledger-deletion

Two orderings, chosen in opposite directions for the same reason — never let audio exist that the sweep
cannot see.

**Upload**: allocate the sequence number and add the byte count to the ledger **first** (one atomic
`UPDATE … RETURNING`, conditional on the recording being active and within its cap), then write the object.
If the write fails, the ledger over-counts, and the sweep later deletes a key that is not there — a no-op.
The reverse order would, on a ledger failure, leave a stored object that no row references.

**Expiry**: delete the objects **first**, then mark the row deleted, then append the timeline event. If the
process dies partway, the row is still not-deleted and the next tick retries; deletes of already-absent
keys are no-ops. The reverse order would mark audio deleted while it still exists — a false privacy claim,
which is the worst outcome available in this feature.

The atomic allocation also does double duty as the cap check: `UPDATE … SET chunk_count = chunk_count + 1,
total_bytes = total_bytes + $n WHERE id = $r AND state = 'active' AND total_bytes + $n <= $cap RETURNING
chunk_count` — zero rows returned means "not active" or "over cap", with no race between the check and the
increment.

---

## 7. Decision: expiry is stamped at consent time and only ever descends

`voice.recording_started` gains `recordingId`, `retentionDays`, `expiresAt`. The participant who clicks
"yes" has the terms written into the immutable log at that instant.

**Anchored to start, not stop**: a war-room recording is bounded by a call (hours), so the difference is
immaterial, while a start-anchored value is knowable at the moment of consent — a stop-anchored one is not,
and an abandoned recording would never acquire one.

**Monotone-descending on policy change**: shortening an organization's window moves not-yet-expired
recordings earlier (`UPDATE … SET expires_at = LEAST(expires_at, $new) WHERE deleted_at IS NULL`);
lengthening moves nothing. Retroactively extending retention on audio someone consented to under a shorter
window is a consent violation dressed as a configuration change. The consequence — the timeline's stamped
`expiresAt` and the ledger's effective one may differ — is intended and meaningful, and is why the two are
described separately in `data-model.md`.

**Rejected**: a per-recording override at start time (a client-supplied retention would let a caller
choose the longest window, which is the wrong direction for a defaulting rule); a "retain indefinitely"
option (there is deliberately no input that produces one, SC-008).

---

## 8. Decision: proxied playback, never a presigned URL

A presigned URL is a bearer credential. It outlives the session that minted it, is unaffected by session
revocation or by removing someone from the organization, bypasses `PoliciesGuard` and the global audit
interceptor on every subsequent fetch, and is forwardable in one paste. For documents that is a trade-off;
for a recording of people's voices it is not one worth making, and the ability to make it should not exist
in the codebase at all — which is why SC-007 asserts structurally that no signing API is called.

**Cost, recorded**: playback consumes API bandwidth and CPU. It is bounded by the same caps that bound
upload, and the mitigation if it ever matters (a CDN in front of the API route, or short-lived
capability-token-fronted access modelled on feature 046's widget token) sits behind the same URL and does
not change the contract.

---

## 9. Decision: default-OFF, with the routes absent rather than guarded

`VOICE_AUDIO_ENABLED=false` by default; when false the module registers no audio controller, so the routes
**do not exist** rather than returning 403.

Precedent: feature 040 (`SELFMON_ENABLED`) uses exactly this shape and documents it as the emergency stop.
The reasoning transfers with more force here: a flag that merely guards a handler still leaves a code path
one misconfiguration away from capturing speech in every environment, and "the route 404s because it was
never registered" is a much stronger statement than "the guard returned false".

It is also what makes SC-010 achievable — with the flag off, `recording/start` is byte-for-byte what it is
today, so `voice.integration-spec.ts` and `voice-streaming.integration-spec.ts` pass unmodified.

---

## 10. Caps, defaults and the sweep interval

| Setting | Value | Reasoning |
|---|---|---|
| Default retention | **30 days** | Long enough to cover a postmortem cycle and a follow-up review; short enough that the default is not de facto indefinite. |
| Platform maximum | **90 days** | A ceiling no tenant can raise, so "audio expires" is a platform property rather than a per-tenant promise. A quarter is the longest window with a plausible incident-review justification. |
| Minimum | **1 day** | Zero would mean "delete on the next tick", which is indistinguishable from disabling capture and is better expressed by the enablement flag. |
| Per-chunk cap | **8 MiB** | A browser `MediaRecorder` at a 5-second timeslice produces tens of kilobytes at speech bitrates; 8 MiB is three orders of magnitude of headroom and still refuses a mistaken whole-file POST. |
| Per-recording cap | **512 MiB** | ≈ 36 hours of Opus speech. Bounds a single incident's storage and a runaway client. |
| Sweep interval | **hourly** | Retention has day granularity, so hourly bounds the deletion lag at ~1/24 of the shortest window while costing one indexed query per hour. |

Playback is refused as soon as a recording is past its effective expiry, **independently of the sweep**, so
the interval bounds bytes-on-disk lag and never access lag (spec §Accepted limitations 2).
