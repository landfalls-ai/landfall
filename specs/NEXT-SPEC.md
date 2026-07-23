# Next spec (seed for /speckit-specify) — 020 voice-collaboration (LAST roadmap feature)

019 org-dashboard-ux is COMPLETE. Next + final roadmap entry is **020 voice-collaboration** — full brief:
`specs/020-voice-collaboration/BRIEF.md`. The loop STOPS after 020 (completed.length reaches maxFeatures 20).

A **voice-conversation service** for the war room: members **join with voice** and talk live; the
conversation can be **recorded (consent-gated) and analyzed** during/after; **transcribed (Hebrew +
English to start)** with speaker diarization; transcript segments become event-sourced **`voice.*`
timeline events** (untrusted DATA) correlated by time into the shared incident timeline; the scribe
(feature 008) adds a **voice summary** section to the postmortem draft (propose-only).

Decompose: (020a) pure `libs/voice` transcript model + `voice.*` timeline event contracts + a
transcript→timeline correlation function (gate-testable); (020b) core-api voice module — room/token
orchestration against an adopted OSS WebRTC SFU (LiveKit candidate — app issues tokens, does NOT
hand-roll media), consent-gated recording lifecycle; (020c) a pluggable STT adapter (local Whisper /
mock in dev/tests; a provider via the 018 integrations wizard for prod) with diarization; (020d) scribe
voice-summary section + a web voice panel (join/mute/leave, live transcript).

Guardrails (critical): consent + privacy (voice/transcripts are PII — tenant isolation, retention limits,
access control, Constitution II); transcript text is DATA on the timeline and CANNOT trigger actions or
widen scope (prompt-injection defense); the postmortem voice summary is draft/propose-only (V); the
autopilot NEVER wires real STT/media-server credentials or a hosted media server — dev/tests use a LOCAL
Whisper model or a mock STT + a simulated media/token flow. Buy/adopt CNCF-first: record the buy-vs-build
evidence for the SFU + STT (§14.4). specs/020/{spec,tasks}.md (promote the BRIEF) before implementation.

Start 020a with the pure, gate-testable core: the transcript/segment model, the `voice.*` event
contracts, and the time-correlation of segments into the incident timeline — with unit tests — before any
media/STT wiring.

## Carried follow-up (still open, from 018) — fold in when convenient
**Durable VAULT-backed ConfigStore.** The shipped InMemoryConfigStore is dev/test only — integration
config + health history are lost on restart. Persist non-secrets to Postgres (tenant-scoped, RLS) and
secret VALUES to the External Secrets / Vault path (feature 010); never a plaintext DB column. Last
production-durability gap for the integrations surface.
