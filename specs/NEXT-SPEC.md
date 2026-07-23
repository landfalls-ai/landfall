# Next spec — BACKLOG COMPLETE (features 001–020 shipped)

The autopilot roadmap (001–020) is fully implemented and merged to `main`; the loop has stopped
(`completed.length == maxFeatures == 20`, `currentFeature` empty). This file now records the recommended
follow-ups for a human to pick up — none are blockers, all are deliberate next steps.

## Recommended follow-ups (priority order)

1. **Durable VAULT-backed ConfigStore (carried from 018, "T014").** The shipped `InMemoryConfigStore` is
   dev/test only — integration config + health history are lost on restart. Implement a durable `ConfigStore`
   (same port) persisting non-secrets to Postgres (tenant-scoped, RLS) and secret VALUES to the External
   Secrets / Vault path (feature 010); never a plaintext DB column. Last production-durability gap for the
   integrations surface.

2. **Real media (SFU) + STT adapters for voice (020 production wiring).** Behind the existing
   `MediaServerAdapter` / `SttAdapter` ports: a LiveKit(or similar) media adapter + a Whisper/provider STT
   adapter, credentials via the 018 integrations wizard + consent. Human-gated (real external creds) — the
   autopilot deliberately shipped only the simulated media + mock STT.

3. **Audio recording egress + retention for voice.** 020b emits `voice.recording_started/stopped` but does
   not yet store raw audio. Wire recording to object storage (S3/LocalStack in dev), tenant-scoped, with a
   retention policy + access control — the remaining voice privacy surface.

4. **Web test harness (Playwright / visual-regression).** The 019 dashboard + 020 voice UI are validated by
   typecheck only. Add component/E2E + visual-regression coverage before further UI investment.

5. **Live streaming transcription.** 020c implements batch (utterances → segments); add the incremental
   live-diarization path (partial results, streaming appends) behind the STT port.

6. **Scale hardening.** Org metrics (`getOrgMetrics`) and incident listing do full-tenant scans; add
   rolled-up projections + pagination (`?limit`/`?cursor`) before large tenants.

## What's built (001–020)
Base platform; trigger/telemetry sim; dashboard engine; diagnosis agent; live canvas data; edge
consolidation; remediation execution; scribe/postmortem; comms; EKS deploy scaffold; multi-source triggers;
edge bridge; agnostic signal discovery; diagnosis-agent debt; integration tests; local egress mocks;
platform deploy validation; real integrations (10 providers); org dashboard + UX; voice collaboration.
