> # ⚠️ SUBSTANTIALLY STALE — read the follow-up list, ignore the framing
>
> **This file stops at feature 051.** Roughly seventy features have shipped since,
> and the numbered follow-ups below were written against a repo state from before
> most of them. Several are delivered and marked as such inline; others were
> overtaken without anybody coming back to strike them.
>
> **Its git framing is from a superseded workflow.** Everywhere this file says
> work is "merged to `main`", read `dev`. The 2026-08-05 git-flow migration made
> `dev` the branch this project deploys and treats as production; `main` became a
> manually-promoted release branch that is now months behind and that nothing
> deploys from.
>
> **What is still worth reading:** the individual follow-up entries, each of which
> states its own delivery status. What is not: the header claim that the backlog
> is complete at 020/031, and any inference about branch state.
>
> For what is being built right now, read `CLAUDE.md`'s **Active plan** block. For
> what is genuinely still open, read `OPEN-WORK.md` (itself dated 2026-07-31 —
> see `specs/README.md` for how stale each of these three files is).

---

# Next spec — autopilot backlog complete; 021–031 also shipped

The autopilot roadmap (001–020) is fully implemented and merged to `main`; the loop has stopped
(`completed.length == maxFeatures == 20`, `currentFeature` empty). Features **021–031** (there is no 023)
were subsequently built by hand through the same SDD workflow (owner-directed) and are also merged to
`main` — see `.specify/autopilot/roadmap.md` (Post-autopilot section) and CLAUDE.md for that summary.

This file records the recommended follow-ups below — none are blockers, all are deliberate next steps.
Some have since been partially addressed by 021–031 (e.g. an S3-compatible object store now exists for
shared artifacts in feature 025), but the items below are still open unless noted.

## Recommended follow-ups (priority order)

1. ~~**Durable VAULT-backed ConfigStore (carried from 018, "T014").**~~ **DELIVERED — feature 041**
   (`specs/041-durable-config-store/`). Non-secrets + health history now persist in the tenant-scoped,
   RLS-protected `integration_configs` table (migration `0017`); secret VALUES go through the new
   `SecretsBackend` port to AWS Secrets Manager (LocalStack in dev/CI), never a DB column.
   Still open, deliberately out of scope for 041:
   - **A Vault adapter.** The port is provider-agnostic and `INTEGRATION_SECRETS_BACKEND=vault` is
     accepted by the schema, but the factory throws — only the AWS adapter ships. Vault becomes worth
     writing when a deployment target actually runs Vault rather than a cloud secret manager.
   - **Read-through caching.** Every credential resolution is a live secret-manager call today. Correct,
     but it puts an external dependency on the hot path of any real egress; a short TTL cache with
     explicit invalidation on `save()` is the fix if it ever shows up in latency.
   - **Purging tenant secrets on org deletion.** The row goes away with the tenant (FK), but the
     secret-manager entries under `landfall/tenants/{tenantId}/*` are not swept. Needs a deletion hook.

2. **Real media (SFU) + STT adapters for voice (020 production wiring).** Behind the existing
   `MediaServerAdapter` / `SttAdapter` ports: a LiveKit(or similar) media adapter + a Whisper/provider STT
   adapter, credentials via the 018 integrations wizard + consent. Human-gated (real external creds) — the
   autopilot deliberately shipped only the simulated media + mock STT.

3. ~~**Audio recording egress + retention for voice.**~~ **DELIVERED — feature 051** (GitHub issue #124),
   `specs/051-voice-recording-retention/`: a tenant-scoped `voice_recordings` ledger row (migration `0027`,
   non-null `expires_at` from creation) exists BEFORE any byte is written; audio chunks go through the
   existing 025 `ObjectStore` port (now extracted to a shared `ObjectStoreModule`, which gained one method —
   idempotent `delete`); playback proxies bytes through the API (never a presigned URL); an hourly, idempotent
   sweep deletes expired bytes, marks the ledger, then appends the new `voice.recording_expired` timeline
   event; retention is resolved per-organization inside a platform ceiling and only ever moves earlier.
   Ships **default-OFF** (`VOICE_AUDIO_ENABLED=false`) — the audio routes are not registered when off.
   Still open, deliberately out of scope for 051:
   - **Browser microphone capture + a playback UI in `apps/web`.** The backend is independently
     demonstrable over the API; capture also cannot be meaningfully exercised without the real media
     adapter (follow-up #2 below), so `apps/web` is bounded out entirely.
   - **The real SFU/STT adapters (follow-up #2).** Unchanged — still human-gated, still needs external
     credentials. 051 works only against the simulated media adapter and audio pushed over the API.
   - **Transcribing stored audio.** Needs the real STT adapter and would put a second, differently-consented
     producer on the transcript. `VoiceProvenance.recordingKey` remains the unpopulated hook for it.
   - **HTTP byte-range requests / seeking within a chunk.** Chunks are individually addressable (coarse
     seeking); range support is additive behind the same route.
   - **Sweeping leftover object keys when an organization is deleted.** The ledger row goes away with the
     tenant (FK), but the objects under its key prefix are not swept — the same open item feature 041
     recorded for tenant secrets. Should be specced as one deletion hook covering both.
   - **Per-participant consent withdrawal mid-recording** (one person revoking while others continue). A
     genuine product + legal question, not an inferred default.

4. **Web test harness (Playwright / visual-regression).** The 019 dashboard + 020 voice UI are validated by
   typecheck only. Add component/E2E + visual-regression coverage before further UI investment.

5. **Live streaming transcription.** 020c implements batch (utterances → segments); add the incremental
   live-diarization path (partial results, streaming appends) behind the STT port.
   **BACKEND DELIVERED — feature 048** (GitHub issue #123), `specs/048-live-streaming-transcription/`: the
   pure streaming core (`libs/voice/src/stream.ts` — `StreamingSttAdapter`/`MockStreamingSttAdapter`/
   `StreamingTranscriptAssembler`), the ephemeral `voice.partial` realtime channel, and the
   `VoiceController`/`VoiceService` session lifecycle (`stream/open` · `stream/:sessionId/chunk` ·
   `stream/:sessionId/close`) are implemented and covered by unit + Testcontainers integration tests
   (`apps/core-api/test/integration/voice-streaming.integration-spec.ts`). The load-bearing decision:
   **partials are broadcast ephemerally and never persisted; only finals become `voice.segment` events** —
   so no migration, no new timeline event type, and every downstream consumer (scribe, postmortem, vetting,
   MCP brief) is unchanged. Durable at-most-once is checked against the incident's own timeline rather than
   in-process session state, so it survives a replica switch (verified in the integration spec by replaying
   an already-appended final against a second app replica with no memory of the session).
   **NOT YET IMPLEMENTED: the P3 web panel slice** (US3 — provisional lines in `VoicePanel`/`useVoice`/
   `useLiveRoom`) — the backend is independently demonstrable over the API/websocket and the panel is a
   `apps/web`-only, last-and-smallest addition (`tasks.md` Phase 6, T035–T038). What the spec deliberately
   leaves open regardless: (a) the batch endpoints still have **no** consent precondition, unlike the
   streaming ones — kept that way so "batch path unchanged" holds; (b) ephemeral revision-ordering is
   per-replica (a stale provisional line may flicker; nothing durable is affected); (c) live transcript is
   **not** wired to any agent — putting untrusted, revisable text on an agent's input path needs its own
   spec; (d) live appends make feature 047's open O(n)-refold follow-up more frequent during a call; (e) a
   real streaming STT/media adapter behind the same ports remains human-gated (folds into follow-up #2).

6. **Scale hardening.** ~~Org metrics (`getOrgMetrics`) and incident listing do full-tenant scans; add
   rolled-up projections + pagination (`?limit`/`?cursor`) before large tenants.~~ Done: feature 047
   (GitHub issue #122) — `specs/047-scale-hardening-projections/`. Two follow-ups it deliberately left
   open: (a) the append-side full refold is still O(n) per incident (every append reloads and refolds the
   whole timeline); (b) SQL-side aggregation of the projection, if any org exceeds 50,000 incidents.

7. **Tenant offboarding purge (surfaced by `specs/20261017-120818-jira-follow-ups/`, design review
   finding 20).** The follow-ups feature adds `incident_follow_ups` (migration 0077), a projection of
   `followup.*` timeline events that carries owner display names and 500-character descriptions, and the
   Jira connection holds an API token. There is still no tenant-offboarding purge that removes a tenant's
   rows across tables, secrets and integration connections, so these two additions are covered by nothing.
   The purge needs its own spec: it must enumerate every tenant-keyed table (the new projection included),
   delete the integration secrets from the secret store, revoke or at least list the outbound credentials
   (Jira token, PagerDuty and Opsgenie keys) for the customer to revoke on their side, and state what stays
   in Jira after offboarding (tickets created, with the owner's display name written into the description;
   Landfall cannot recall those).

8. **Business-process impact: follow-ups** (`specs/20261017-business-process-impact/`, shipped default-OFF behind
   `BUSINESS_IMPACT_ENABLED`). Built: the `business_process` element kind and process profile (migration `0078`),
   the bounded deterministic traversal, the Business impact section in the manager brief and the room panel,
   member reports (`process.impact_reported`), and catalog seeding from business documents and a fixed
   questionnaire. Still open, in priority order:
   - **Proposals from past incidents (spec FR-006).** Add an optional `processes[]` to the learning draft and let
     `observeFromIncident` create them `unconfirmed`. Needs a live check of the learning prompt against a model.
   - **Post-incident calibration (spec Phase 2).** Predicted but unharmed lowers a link's confidence; harmed but
     never predicted becomes an "unmapped impact" insight; a business section in the postmortem.
   - **Claim evidence for `observed`.** The traversal accepts it; nothing types a claim to a process yet.
   - **Recovery-time clock, executive MCP tool, external signals, catalog import** (spec Phase 3).
   - **Finding entities as incident inputs** (today only canvas-widget entities link an incident to the map).
   - **The MCP brief end to end** with the OAuth handshake.

## What's built (001–031)
Base platform; trigger/telemetry sim; dashboard engine; diagnosis agent; live canvas data; edge
consolidation; remediation execution; scribe/postmortem; comms; EKS deploy scaffold; multi-source triggers;
edge bridge; agnostic signal discovery; diagnosis-agent debt; integration tests; local egress mocks;
platform deploy validation; real integrations (10 providers); org dashboard + UX; voice collaboration
(001–020). Then (021–031): edge live investigation; CTF live demo; authenticated guest identity; shared
artifacts; chat-reactive agent; dual-track remediation; on-call paging + Slack mirror; confidence/context
vetting; mobile read-only MCP gateway; minimal UI reorg. Plus a Vercel + Fly.io deployment path
(`deploy/DEPLOY.md`).
